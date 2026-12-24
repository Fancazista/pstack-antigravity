# Benny (Deferred to `experimental/`)

`automations/benny/` from upstream `cursor/plugins` (`pstack`, SHA `3f7f415a493a0d5d42c8a178469f0146e8e7f6a1`) is archived here untouched because it depends on Cursor Automations (Slack triggers, webhook endpoints, and `.cursor/automations/benny/` discovery).

Keeping it outside `skills/` and `automations/` prevents it from polluting Antigravity's customization budget or advertising Cursor-only setup steps.

## Lightweight Antigravity Sidecar Rewrite Sketch

If you want to run Benny natively in Google Antigravity:

1. **Event Receiver (Sidecar):** Register a lightweight Antigravity Sidecar (HTTP server / Slack Socket Mode listener) that validates incoming Slack or tracker webhook events and fails closed when secrets, channel coordinates, or routing maps are missing.
2. **Agent Dispatch (`agentapi` / Python SDK):** On a valid event, invoke an agent run via `agentapi` or `antigravity-sdk-python` in an isolated workspace/branch. Do not pass Slack posting credentials to worker subagents.
3. **Configuration Layout:** Keep user-owned configuration outside this pack under `.agents/benny/` (`configuration.yaml`, `feature-map.md`, `routing.md`).
4. **Verification Gate:** Reuse the project's `.agents/skills/verify-<app>/` skill (or Antigravity `browser` subagent + Chrome DevTools MCP) for reproduction and evidence capture.
5. **Scheduled Sweeps:** Use Antigravity's built-in `/schedule` / `schedule` tool for periodic maintenance instead of external cron runners.
