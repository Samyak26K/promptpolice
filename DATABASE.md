# VeriL database — what we store, for whom, and how data flows

**Where it lives**
- **Live:** PostgreSQL on Neon (project `shy-butterfly-31491230`, Singapore).
- **On your own computer:** a SQLite file, `veril.db`. You get it when `DATABASE_URL` is empty.
- **Shared code:** both use the same tables. They're created and upgraded by Alembic (`migrations/`) every time the API starts.
- **Code to read:** `app/db/models.py` (tables), `app/db/repository.py` (checks and policies), `app/auth/service.py` (accounts and tokens), `app/admin/` (admin, settings, audit).

## 1. The tables

```mermaid
erDiagram
    users ||--o{ tokens : "signs in with"
    users ||--o{ link_codes : "creates"
    users ||--o{ traces : "owns"
    users ||--o{ policies : "owns"
    traces ||--o{ trace_claims : "has"
    users {
        string id PK
        string kind "guest | registered"
        string email UK "null for guests"
        string name
        string google_sub UK "Google account id"
        string password_hash "scrypt, null for guests/Google-only"
        string role "user | admin | superadmin"
        bool suspended
        int daily_limit "null = default"
    }
    tokens {
        int id PK
        string user_id FK
        string token_hash UK "SHA-256 of the token"
        string label "dashboard, extension, ..."
        datetime last_used_at
        bool revoked
    }
    link_codes {
        string code_hash PK "SHA-256"
        string user_id FK
        datetime expires_at "2 minutes"
        bool used "single use"
    }
    traces {
        string id PK
        string user_id FK
        string source "dashboard | extension | api"
        string platform "chatgpt, gemini, ..."
        text prompt "personal data masked"
        text response "personal data masked"
        string risk_level
        float score
        int supported_contradicted_unclear
        json result "the full check result"
    }
    trace_claims {
        int id PK
        string trace_id FK
        text text "the claim"
        string verdict "supported | contradicted | unclear"
        float confidence
        string basis "evidence | model_knowledge | none"
        text quote "evidence sentence"
        json cited_sources
    }
    policies {
        string id PK
        string user_id FK "null when global"
        string name
        json rules "words or patterns"
        string action "flag | warn | block"
        bool enabled
        bool is_global "set by an admin for everyone"
    }
```

Two more tables stand on their own:
- **`audit_log`:** one row per admin action, such as suspending a user, changing a role or a setting. It keeps the actor's email even if that account is later deleted.
- **`app_settings`:** key/value settings for the whole app: sign-ups on or off, the default daily limit, how many days to keep checks, and whether to save checks at all.

`alembic_version` is Alembic's own bookkeeping table: it records which migration the database is on.

**Deleting is cascading.** Deleting a user deletes their tokens, link codes, checks, claims and policies. Deleting a check deletes its claims.

## 2. Guests and signed-in users

Nobody has to sign up. Every browser that opens the dashboard, and every extension install, quietly gets a **guest account**.

| | Guest | Signed-in user |
|---|---|---|
| Row in `users` | `kind = guest`, no email, no password | `kind = registered`, email; password hash and/or Google id |
| Created | automatically on first visit (`POST /auth/guest`) | sign up (email + password) or "Continue with Google" |
| Checks and policies | saved under the guest's id, visible only in that browser | saved under the user's id, visible on every device they sign in on |
| Token expiry | never | a device unused for 30 days must sign in again |
| Limits | 200 checks a day; at most 30 new guests per hour per network | 200 checks a day, or a per-user limit set by an admin |

### Tokens: how the API knows who you are
- After sign-in the browser keeps a random **token**:
  - the dashboard keeps it in `localStorage` under `veril.token`;
  - the extension keeps it in `chrome.storage.local` under `veril.token`.
- Every request sends it as `Authorization: Bearer <token>`.
- **The database only stores the token's SHA-256 hash.** Even someone who read the database couldn't use the tokens in it.
- Each device or browser has its own row in `tokens`. That's why one device can be signed out without touching the others:
  - Sign out: `revoked = true` on that one row.
  - Sign out everywhere: `revoked = true` on all of the user's rows.
- **Passwords** are stored only as scrypt hashes, never in plain text.

### What happens to a guest's data on sign-up or sign-in

```
Guest makes checks ──► rows in traces / policies with user_id = guest's id
        │
        ├── "Create account"  ──► the SAME users row is upgraded: kind = registered, email, password hash, name.
        │                          Nothing moves: the checks already belong to this id.
        │
        └── "Sign in" (email or Google) to an existing account
                 ──► every trace and policy of the guest gets user_id = the account's id (moved in)
                 ──► the guest's token is revoked; a new token for the account is issued
                 ──► the empty guest row is left behind (an admin can clean old guests up)
```

### Linking devices without sending passwords
- **"View in dashboard" and the dashboard ↔ extension sign-in sync** use a **link code**.
- The signed-in side asks for a code (`POST /auth/link-code`). The database stores only the code's hash, with a 2-minute expiry.
- The other side swaps it once for its own token (`POST /auth/link-code/redeem`). The code is then marked `used`.

## 3. What happens when an answer is checked

```
Dashboard / extension ──POST /api/v1/evaluate (Bearer token)──► API
   1. who is it?            tokens (hash lookup) → users (suspended? limit reached?)
   2. which policies?       policies of this user + global policies (is_global) that are enabled
   3. run the check         split into claims → Wikipedia / Google Fact Check → AI verdicts → score
                            (nothing is written to the database during these steps)
   4. mask personal data    emails, phones, card numbers, SSNs → j***@gmail.com, **** **** **** 1111
   5. save                  one row in traces (scores + full result JSON) + one row per claim in trace_claims
                            skipped if the user turned off "Save my checks" (store=false) or an admin turned saving off
   6. answer                the result goes back to the dashboard / extension, with meta.trace_id
```

- **Saving never breaks a check.** If the database is down, you still get the result, with a warning.
- **The prompt and answer are masked before they're written.** The database never holds raw card numbers or emails.
- **The typing guard in the extension runs entirely in the browser.** Nothing you type is sent to VeriL until you choose to check an answer.

## 4. Reading data back

| Screen | Query |
|---|---|
| History | `traces` where `user_id` = me, newest first, with filters (risk, source, search, only wrong) and pages |
| Check detail | one `traces` row (must be mine, otherwise "not found") + its `trace_claims` |
| Insights | totals, per-day counts, risk mix, per-model averages over my `traces` for the last N days |
| Policies | my `policies` + `is_global` ones (read-only for users) |
| Admin → Users / All checks | every user's rows; **admins can't see other admins' or the super admin's checks** |

**Every query is filtered by the signed-in user's id.** Asking for someone else's check returns "not found", not "forbidden", so the API never even reveals that the check exists.

## 5. Cleaning up

| What | How |
|---|---|
| One check / all my checks | History → delete / Clear history |
| Everything I own | Settings → Delete all my data (checks + policies; the account stays) |
| Old checks for everyone | admin setting "keep checks for N days": purged at startup and when the setting changes |
| Old guest accounts | Admin → Users → clean up guests (with their data) |
| A whole user | super admin → delete user (cascades to all their data) |

## 6. Changing the schema

1. Edit `app/db/models.py`.
2. Create a migration and review the file it writes in `migrations/versions/`:
   ```powershell
   .venv\Scripts\python.exe -m alembic revision --autogenerate -m "what changed"
   ```
3. Restart the API. It runs `alembic upgrade head` by itself, both locally and on Render, so Neon is upgraded on the next deploy.
4. CI runs `alembic check` to make sure the migrations match the models.

Never edit tables by hand on Neon. Always go through a migration, so every copy of the database stays the same.
