# VeriL Design System

> Status: **v1, implemented in the dashboard (2026-11-30)**. Source of truth for tokens: `frontend/src/styles.css` (`:root`). Changes are logged in `design.md`.

## 1. Concept: the proofreader's desk

VeriL checks AI answers the way a copy-editor checks a manuscript. The interface borrows that world: the answer is set like a printed page, every checked claim is **marked inline** (underline, dotted underline, strike-through), and the evidence lives in **numbered margin notes**. Everything around the page stays quiet.

The one bold element is the marked-up answer. Nothing else competes with it: no gradients, glows, glass, or decorative cards.

### Principles
1. **Verdict first.** Every result opens with one plain sentence ("2 of 3 claims contradicted") and one number (reliability /100).
2. **Evidence is the hero.** Claims and the quotes that support or refute them get the best typography (serif, generous leading).
3. **Colour means a verdict.** Green, amber and red are only used for supported, unverified and contradicted (and the matching risk levels). The single non-verdict colour is cobalt, for actions and links.
4. **Honest UI.** Only sources that were actually used are named; progress steps are the pipeline's real steps; partial checks are labelled as partial.
5. **Plain words.** Sentence case, no all-caps labels, no jargon in the UI ("Personal data", not "PII"; "Answers the question", not "relevance").

## 2. Colour tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--ground` | `#EEF1F0` mineral grey | `#101417` | Page background |
| `--sheet` | `#FBFCFB` | `#171C20` | The manuscript sheet, tables, forms |
| `--ink` | `#161B20` blue-black | `#E4E8E9` | Primary text |
| `--ink-2` | `#4C5660` | `#A7B0B6` | Secondary text |
| `--ink-3` | `#7D8790` | `#7A848B` | Captions, meta |
| `--rule` / `--rule-strong` | `#D5DBDC` / `#B9C2C4` | `#2A3237` / `#3B454B` | Hairlines, input borders |
| `--field` | `#F4F6F5` | `#1D2328` | Hover, table header |
| `--supported` (+`-wash`) | `#18795A` | `#4CC493` | Supported claim, low risk |
| `--unclear` (+`-wash`) | `#9A6A06` | `#E2AD44` | Unverified claim, medium risk |
| `--contradicted` (+`-wash`) | `#C2311F` | `#FF7A66` | Contradicted claim, high risk, destructive actions |
| `--action` | `#2645C4` cobalt | `#8EA2FF` | Primary button, links, focus ring |

Dark mode follows `prefers-color-scheme`, and the nav toggle stores an override in `localStorage` (`veril.theme`) applied as `html[data-theme]` before first paint.

## 3. Typography

| Role | Face | Size / line-height |
|---|---|---|
| Interface (nav, labels, tables, headings) | **Schibsted Grotesk** 400/500/600 | 15/1.55 body, 13 small, 28 page title, 24 verdict |
| The answer being checked, quotes, wordmark | **Newsreader** (optical size axis) 400/600, italic for quotes | 19/1.75 manuscript, 15/1.55 quotes |
| Score | Schibsted Grotesk 500, -0.04em tracking | 64 (48 on mobile) |

Tabular figures are applied only to numeric elements (`.score`, `.signal .val`, `.figure b`, table numbers); applying them globally widened punctuation.

## 4. Layout

- Shell: 216px left nav + content column (max 1120px), left aligned. Below 760px the nav becomes a top bar.
- Result: verdict header → **desk** (manuscript sheet 1.25fr, sticky | margin notes 1fr) → signals (3×2 definition grid) → meta line.
- Spacing scale: 4, 8, 12, 16, 24, 32, 48. Radius: 4px controls, 8px sheet/tables. Shadows: none.

## 5. Components

| Component | Spec |
|---|---|
| **Verdict header** | Score `NN/100` in risk colour + headline + "<Risk> because of <reasons>". Hairline below. |
| **Manuscript mark** | `.mark.supported` 2px solid underline (green) · `.mark.unclear` dotted underline (amber) · `.mark.contradicted` 2px red strike-through on a red wash. Superscript reference numbers point to margin notes. Hovering a mark highlights its note and vice versa; clicking scrolls to the note. |
| **Margin note** | 2px left rule in verdict colour · number · claim · verdict word + basis ("From cited evidence" / "From the model's general knowledge") + certainty · explanation · italic serif quote · cited source links · "N other sources looked at" disclosure. Contradicted notes are listed first. |
| **Signal** | Label, large value, one-line explanation. Value turns amber/red only when there is a problem. |
| **Tally** | One small square per claim in verdict colour (history rows). |
| **Risk tag** | Dot + word in risk colour. |
| **Figures strip** | Insights KPIs in a ruled strip (2px ink top rule), not cards. |
| **Ledger table** | Sheet background, hairline rows, whole row clickable. |
| **Buttons** | Primary (cobalt), default (sheet + border), ghost, danger text. 36px / 30px heights. |
| **Notice** | 3px left rule (red error, amber warning) on sheet. Errors say what failed and how to fix it. |

## 6. Motion

Only in response to actions: the pulsing dot on the active progress step, mark/note highlight on hover, smooth scroll to a note. `prefers-reduced-motion` disables all of it.

## 7. Voice

- Verdict words are fixed: **Supported, Unverified, Contradicted**; risk words **Low, Medium, High risk**.
- Buttons say what happens: "Check answer", "Check another answer", "Save policy", "Save and test".
- Empty states are one sentence and one action ("No checks yet. Check an answer and it will appear here.").
