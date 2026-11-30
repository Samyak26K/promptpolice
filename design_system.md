# VeriL Design System

> Status: **v0 proposal (2026-11-30)** — to be confirmed by the team before implementation. Changes are logged in `design.md`.

## 1. Principles

1. **Verdict first.** Every screen answers "can I trust this?" in one sentence before any number.
2. **Evidence is the hero.** Claims and the sources behind them get the most space and the best typography.
3. **One number, explained.** A single reliability score; every other metric is shown as a contributing factor, never a competing headline.
4. **Quiet by default, loud only when wrong.** Neutral surfaces; colour is reserved for verdicts (supported / unclear / contradicted) and risk.
5. **Honest UI.** Only show sources that were actually queried; show "not checked" rather than a fake green.
6. **Same language everywhere.** Dashboard, side panel and popup share tokens, verdict chips and wording.

## 2. Colour tokens

Light-first, with a true dark mode. Defined as CSS custom properties; Tailwind config maps to them.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F7F6F2` (paper) | `#0E0F0C` | Page background |
| `--surface` | `#FFFFFF` | `#16181A` | Cards, panels |
| `--surface-2` | `#EFEDE6` | `#1E2124` | Insets, inputs, hover |
| `--border` | `#E2DFD6` | `#2A2E32` | Hairlines (1px) |
| `--text` | `#17181A` | `#EDEBE5` | Primary text |
| `--text-2` | `#5C5E62` | `#A3A6A9` | Secondary text |
| `--text-3` | `#8E9094` | `#6E7276` | Meta, captions |
| `--accent` | `#2B4BEE` | `#7D93FF` | Links, focus ring, primary button |
| `--supported` | `#1F7A4D` | `#4CC38A` | Supported claim / low risk |
| `--unclear` | `#A86A00` | `#E8B04B` | Unclear / medium risk |
| `--contradicted` | `#C2361F` | `#FF6F5B` | Contradicted / high risk / block |
| `--*-soft` | verdict colour @ 10% | @ 16% | Chip & row backgrounds |

Rules: no gradients, no glow, no glassmorphism. Shadows only for floating layers (`0 8px 24px rgb(0 0 0 / .08)`).

## 3. Typography

| Role | Font | Size / line | Weight |
|---|---|---|---|
| Display (score, page title) | **Instrument Serif** | 40/44, 28/32 | 400 |
| UI text | **Geist** (fallback Inter, system-ui) | 14/20 body, 13/18 small | 400 / 500 / 600 |
| Numbers, IDs, latency | **Geist Mono** | 13/18 | 500, `tabular-nums` |
| Eyebrow / label | Geist | 11/14, +0.06em tracking, uppercase | 600 |

Claim text uses 15/24 for readability.

## 4. Spacing, radius, layout

- 4px base scale: 4, 8, 12, 16, 24, 32, 48, 64.
- Radius: `6px` controls/chips, `10px` cards, `14px` panels. No pill-shaped cards.
- Dashboard: left nav 220px + content max 1120px; result view = 2 columns (claims 2/3, signals 1/3) ≥1024px, single column below.
- Side panel (extension): fixed 360–400px width, single column, sticky verdict header.

## 5. Core components

| Component | Spec |
|---|---|
| **Verdict banner** | Serif score (e.g. `82`) + one-line plain-English verdict ("2 of 3 claims supported; 1 contradicted"). Left border 3px in risk colour. |
| **Claim row** | Claim text · verdict chip · confidence (mono) · expandable evidence list. Contradicted rows sorted first. |
| **Verdict chip** | 6px radius, soft background, solid dot + label: Supported / Unclear / Contradicted / Not checked. |
| **Evidence item** | Source favicon + domain (mono, `--text-3`) · title · 1–2 line snippet with matched span highlighted · stance tag. |
| **Signal tile** | Small card: label, value (mono), one-line reason. Used for Toxicity, PII, Policy, Relevance, Latency. |
| **Score meter** | Thin 4px bar, segmented by contribution (faithfulness, coverage, safety). |
| **Trace row** | Time · model · prompt excerpt · score · latency · status. Click → trace detail. |
| **Button** | Primary (accent fill), Secondary (surface + border), Ghost. Height 32 (sm) / 36 (md). |
| **Input / textarea** | `--surface-2` fill, 1px border, accent focus ring 2px. |
| **Empty state** | One sentence + one action. No illustrations. |

## 6. Iconography & motion

- Icons: **Lucide**, 16px, 1.5px stroke.
- Motion: 150ms ease-out for hovers/expands; skeleton shimmer while analysing; claim rows stream in as they are verified. Respect `prefers-reduced-motion`.

## 7. Voice

- Plain, specific, calm: "This claim conflicts with Wikipedia: Earth has one natural satellite." not "⚠️ Hallucination detected!".
- Verdict words are fixed: **Supported, Unclear, Contradicted, Not checked**; risk words: **Low, Medium, High**.
