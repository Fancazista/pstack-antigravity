---
name: setup-pstack
description: Configure which models pstack uses per role and at what reasoning budget. Detects your available models and writes an always-on rule that overrides the skill defaults. Use for /setup-pstack, "configure pstack models", "pstack budget", or changing pstack's model choices.
---

# Setup pstack

Write `~/.gemini/config/rules/pstack-models.md`, an always-on Antigravity rule (plain Markdown; no frontmatter required) that sets pstack's `invoke_subagent` `Model` value per role.

See `docs/harness/antigravity.md` (Section 3) for the live model table verified against `https://antigravity.google/docs/models.md`.

## Steps

### 1. Detect available models

Read the exact `Model` enum values accepted by `invoke_subagent` in the current session (never invent slugs or copy models unavailable on the user's plan).

Typical available sets:
- **Universal tier aliases (always valid):** `inherit`, `flash_lite`, `flash`, `pro`.
- **All plans (Free, AI Plus, Pro, Ultra, Enterprise):** `Gemini Helium` (`Low`/`Medium`/`High`/`XHigh`) and `Gemini Hydrogen` (`Low`/`Medium`/`High`/`XHigh`).
- **Paid Google AI Pro† / Ultra / Enterprise:** adds `Gemini Neon` (`Low`/`Medium`/`High`/`XHigh`), `Gemini Carbon` (`Low`/`Medium`/`High`), `Orchestrator (Neon)`, and `Orchestrator (Carbon)`.
- **Non-trial Google AI Pro / Ultra / Enterprise (when enabled, unavailable on BYOK):** may add `Claude Opus 5.5 (thinking)` and `Claude Sonnet 5.5 (thinking)` for true cross-vendor judging.

If unsure about current plan availability or thinking levels, fetch `https://antigravity.google/docs/models.md` via `antigravity-guide`.

### 2. Read the current rule (if any)

If `~/.gemini/config/rules/pstack-models.md` already exists, read it and preserve any explicit user overrides. Drop retired role lines (`hardest tasks`, `architect runners`, `reflect tooling`, `why investigators`).

### 3. Pick budget & map roles to detected models

**(a) Ask for a budget** via `ask_question`:
- `large` (maximum reasoning depth; uses `XHigh`/`High` on top available models)
- `medium` (balanced depth and speed; uses `High`/`Medium`)
- `small` (fast and low-quota; uses `Medium`/`Low` or `flash`/`flash_lite`)

**(b) Map roles using ONLY values detected in Step 1:**

| Plan Tier Detected | `large` default (code / judgment) | `large` `swarm workers` | `large` panel (`arena runners`, `interrogate reviewers`) | `arena cross-judge pool` |
| --- | --- | --- | --- | --- |
| **Paid Pro/Ultra/Enterprise + Claude** | `Gemini Neon (XHigh)` | `Gemini Hydrogen (High)` | `Claude Opus 5.5 (thinking), Gemini Neon (High), Gemini Carbon (High)` | `Claude Opus 5.5 (thinking), Gemini Carbon (High)` |
| **Paid Pro/Ultra/Enterprise (Gemini-only / BYOK)** | `Gemini Neon (XHigh)` | `Gemini Hydrogen (High)` | `Gemini Helium (High), Gemini Neon (High), Gemini Carbon (High)` | `Gemini Carbon (High), Gemini Neon (XHigh)` |
| **Free / AI Plus / Trial (Helium + Hydrogen)** | `Gemini Helium (XHigh)` | `Gemini Hydrogen (High)` | `Gemini Hydrogen (High), Gemini Helium (High)` | `Gemini Helium (XHigh), Gemini Hydrogen (XHigh)` |
| **Fallback (tier aliases only)** | `pro` | `inherit` | `flash, inherit, pro` | `pro, inherit` |

Budget step-downs:
- `medium`: lower each thinking level one step (`XHigh` → `High`, `High` → `Medium`) or alias `pro` → `inherit`, `inherit` → `flash`.
- `small`: lower two steps (`XHigh` → `Medium`, `High` → `Low`) or alias `pro` → `flash`, `inherit` → `flash_lite`.
- Keep `inherit-parent` or `auto` unchanged (callers omit `Model`).
- For `arena cross-judge pool`, prefer a model from a different vendor than the parent when available (e.g., `Claude Opus 5.5 (thinking)` when parent is Gemini). Otherwise state explicitly that judging ran within the Gemini family.

**(c) Confirm roles** via `ask_question` before writing.

### 4. Write the rule

Overwrite `~/.gemini/config/rules/pstack-models.md` cleanly so re-runs stay idempotent.

### 5. Rule shape (universal fallback example)

```markdown
# pstack model configuration. One line per role. Delete a line to fall back to the skill default.
# defaults: 3
# budget: large
feature, refactoring: pro
bug-fix: pro
perf-issue: pro
hillclimb: pro
judgment and prose: pro
arena runners: flash, inherit, pro
arena cross-judge pool: pro, inherit
swarm workers: inherit
interrogate reviewers: flash, inherit, pro
```
