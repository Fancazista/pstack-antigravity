# Antigravity Harness Mapping

How upstream `pstack` (written for Cursor) maps natively to Google Antigravity (`agy` CLI, App, IDE, and Python SDK).

Upstream `docs/harness/claude-code.md` is intentionally kept byte-for-byte untouched for reference.

## 1. Tool & Primitive Mapping

| Upstream (`pstack` / Cursor) | Antigravity Native Equivalent | Notes |
| --- | --- | --- |
| `Task` tool | `invoke_subagent` | Always runs asynchronously in the background. Do not pass `run_in_background` or `environment`. |
| `subagent_type: "generalPurpose"` | `TypeName: "self"` | Inherits full toolset, rules, and MCP access. |
| `readonly: true` | `TypeName: "research"` | Read-only sandbox for codebase/file exploration. |
| `poteto-agent`, `comment-sicko` | `TypeName: "poteto-agent"`, `TypeName: "comment-sicko"` | Shipped in `agents/*.md` with native frontmatter (`subagent`, `mainAgent`, `tools`, `model`, `commandExecutionPolicy`, `skills`). |
| Worktree / isolated worker | `Workspace: "share"` or `"branch"` | `"inherit"` (default) shares the parent workspace. |
| `AskQuestion` | `ask_question` | Structured multiple-choice prompts. |
| `TodoWrite` / todolist tool | `update_steps` | Live checklist shown to the user. |
| `StrReplace` / file edits | `edit_file`, `write_file`, `read_file` | Exact text edits with full-path links. |
| `Shell` | `run_command` | Shell execution (PowerShell 5.1 on Windows, POSIX shell on Unix). |
| `Grep`, `Glob` | `git grep` (in git repos) or shell search | Prefer bounded `git grep -l` / `-c` in repos. |
| `/loop` | `schedule` tool / `/schedule` | One-shot timers or recurring cron jobs. |
| `disable-model-invocation: true` | `disable-model-invocation: true` | Supported in Antigravity plugin skills. Preserved on all 59 upstream skills that declare it. |
| `paths: ["**/*.ts", "**/*.tsx"]` | Directory/always-on rules (`AGENTS.md` / `GEMINI.md`) | Antigravity skill frontmatter does not restrict activation by glob; note the scoping gap on `typescript-best-practices`. |

## 2. Config, Rule, Plugin & Transcript Paths

| Concept | Cursor Path | Antigravity Path |
| --- | --- | --- |
| Project skills | `.cursor/skills/<name>/SKILL.md` | `.agents/skills/<name>/SKILL.md` |
| Global skills | `~/.cursor/skills/<name>/SKILL.md` | `~/.gemini/config/skills/<name>/SKILL.md` |
| Global plugins | `~/.cursor/plugins/` | `~/.gemini/config/plugins/` |
| Project plugin config | `.cursor/settings.json` | `.agents/plugins.json` |
| Plugin manifest | `.cursor-plugin/plugin.json` | `plugin.json` (root) |
| Lifecycle hooks | `.cursor/hooks.json` | `hooks.json` (at plugin root, **not** `hooks/hooks.json`) |
| Model routing rule | `~/.cursor/rules/pstack-models.mdc` (`alwaysApply: true`) | `~/.gemini/config/rules/pstack-models.md` (plain Markdown, always-on by default) |
| App transcripts | `~/.cursor/projects/<slug>/agent-transcripts/` | `~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/transcript.jsonl` |
| CLI transcripts | — | `~/.gemini/antigravity-cli/brain/<conversation-id>/.system_generated/logs/transcript.jsonl` |
| IDE transcripts | — | `~/.gemini/antigravity-ide/brain/<conversation-id>/.system_generated/logs/transcript.jsonl` |

## 3. Model Routing (`invoke_subagent`)

Verified against live `https://antigravity.google/docs/models.md` (`2026-12-24`). Always check live availability for your plan via `antigravity-guide`.

### Universal Tier Aliases (Safe Out-of-the-Box Defaults)

Use these in shared skills/agents so the plugin works on every plan without failing on plan-gated models:

- `inherit` — runs on the parent conversation model (default)
- `flash_lite` — lightest/fastest for trivial high-volume scans
- `flash` — lighter/faster for routine tasks and `browser` subagent default
- `pro` — larger model for complex reasoning, coding, and review

### Live Antigravity Models & Thinking Levels

| Model Family | Thinking Levels (`invoke_subagent` `Model` values) | Plan Availability | Notes |
| --- | --- | --- | --- |
| **Gemini Neon** | `Low`, `Medium`, `High` (default), `XHigh` (`Extra`) | Paid Google AI Pro†, Ultra, Enterprise | Flagship balanced reasoning (`Gemini Neon (XHigh)`) |
| **Gemini Carbon** | `Low`, `Medium` (default), `High` | Paid Google AI Pro†, Ultra, Enterprise | Deep frontier architecture/research (`Gemini Carbon (High)`) |
| **Gemini Helium** | `Low`, `Medium`, `High` (default), `XHigh` (`Extra`) | **All plans** (Free, AI Plus, Pro, Ultra, Enterprise) | High-frequency, low-latency reasoning (`Gemini Helium (XHigh)`) |
| **Gemini Hydrogen** | `Low`, `Medium` (default), `High`, `XHigh` (`Extra`) | **All plans** (Free, AI Plus, Pro, Ultra, Enterprise) | Speed-optimized everyday coding (`Gemini Hydrogen (High)`) |
| **Orchestrator** | `Orchestrator (Neon)`, `Orchestrator (Carbon)` | Paid Google AI Pro†, Ultra, Enterprise‡ | Planner + faster executor pair in one session |
| **Gemini Argon / 3.8–3.6 Flash / 3.1 Pro** | Plan-scoped | Enterprise only | Resolved from admin catalog |
| **Claude Sonnet 5.5 (thinking)** | Fixed thinking | Non-trial Google AI Pro, Ultra, Enterprise | True cross-vendor partner model (unavailable on BYOK) |
| **Claude Opus 5.5 (thinking)** | Fixed thinking | Non-trial Google AI Pro, Ultra, Enterprise | True cross-vendor partner model (unavailable on BYOK) |

- Non-customizable built-in: **Nano Banana 2** (generative image tool).
- Never pass Cursor hyphenated slugs (`claude-opus-*`, `claude-fable-*`, `grok-*`) or prose strings as `invoke_subagent` `Model`.
- `†` Paid Google AI Pro or eligible premium-device trial. `‡` Dynamic resolution on Enterprise/Team/PAYG.

### Architecture: Two-Layer Model Resolution

1. **Plugin defaults** stay on universal tier aliases (`pro`, `inherit`, `flash`, `flash_lite`).
2. **`/setup-pstack`** inspects the live `invoke_subagent` `Model` enum available in *your* session and writes `~/.gemini/config/rules/pstack-models.md` with exact display names for your plan and budget (`large`, `medium`, `small`).

## 4. Google-Native Companion Tools (Use Only Where Needed)

| Need | Google-Native Option | When to Prefer Simpler Built-In |
| --- | --- | --- |
| UI verification & visual parity | `browser` subagent + Chrome DevTools MCP | Backend/CLI tasks use `run_command` |
| UI design systems & tokens | Stitch (`stitch-skills`, `stitch-sdk`) + `design.md` | Existing repos already using their own component system |
| Media, slides, TTS (`ketchup-video`) | Nano Banana (`image-generator`) + `gemini-api` CLI (`python-genai`) | Text/Mermaid summaries |
| Eval/prototype scripts calling Gemini directly | `gemini-api` / `gemini` CLI / `gemini-skills` (`demolab`) | In-session subagent runs via `invoke_subagent` |
| Remote GPU/TPU benchmarks | Google Colab CLI (`google-colab-cli`) | Local CPU benchmarks |
| Event-driven external bots/webhooks | Antigravity Sidecars + `agentapi` / `antigravity-sdk-python` | Periodic checks use `/schedule` |
| PR checks & review triage | `gh` CLI / GitHub MCP + Gemini Code Assist | — |

## 5. Fix `poteto-agent` eviction under the context budget

When `invoke_subagent` rejects `TypeName: "poteto-agent"`, it returns this error.

```text
subagent "poteto-agent" not found or not allowed to be invoked
```

Antigravity enforces a shared 20,000-token customization budget across active skills, subagents, workflows, and MCP tools. When global plugins and workspace skills in `.agents/skills/` exceed that limit, Antigravity removes `poteto-agent` from the active `<subagents>` list and rejects calls to it.

Follow these steps to restore `poteto-agent`.

1. Check the excluded subagents list in the session context before you change `pstack-models.md`, `Model`, or `Workspace`.
2. Disable unused plugins with `agy plugin disable <plugin>` or in the **Plugins Manager** UI. Antigravity saves that choice in `~/.gemini/config/config.json`, so plugin updates keep it.
3. Start a new session in the affected workspace and run one `invoke_subagent` call with `TypeName: "poteto-agent"` to confirm it loads.

While `poteto-agent` stays excluded, run delegates with `TypeName: "self"`. Put `Read <path>/worker.md before anything else.` and the absolute path to `skills/poteto-mode/SKILL.md` in the prompt.
