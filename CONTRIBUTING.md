# Contributing

All changes go through pull requests to `main`. Direct commits are blocked.

## Before you open a PR

1. Fork or branch off `main`.
2. Make focused changes. Keep `docs/harness/claude-code.md` untouched (it mirrors upstream `cursor/plugins`).
3. Preserve `disable-model-invocation: true` on the 59 upstream skills listed in `UPSTREAM.json`.
4. Run the checks locally:

```sh
bun run scripts/validate.ts
agy plugin validate . --strict   # if agy CLI is installed
```

If you changed `watch-pr`:

```sh
cd skills/poteto-mode/scripts/watch-pr && bun install && bun test
```

If you changed `statechart`:

```sh
cd skills/statechart/scripts && npm install --no-audit --no-fund && node --expose-gc --test "test/*.test.ts"
```

Do not commit `node_modules/`.

## Upstream sync

Do not hand-edit `UPSTREAM.json` unless you are porting an upstream commit from `cursor/plugins` (`pstack/`). The weekly workflow opens a `sync/upstream-<short-sha>` PR with the diff report.
