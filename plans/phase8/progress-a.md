# Phase 8 Track A progress

Branch: `claude/p8-docs` (base `0a12e2b`)  
Owner: Neon (`gemini-4-neon-high`)  
Date: 2026-12-13 / 2026-12-14 (IST)

## Files written

- `README.md` (rewritten: hero screenshot, quick start, local AI setup, fresh `verify` + load numbers, requirement map, ASCII architecture diagram, links, known limits; `[CP3]` for demo video URL)
- `AGENTS.md` (local AI and OCR setup, exact env vars, route guard, verification commands, agent rules)
- `CLAUDE.md` (short pointer to `AGENTS.md`)
- `docs/ARCHITECTURE.md` (package boundaries, ports/adapters table, storage layout, AI and export ASCII flows, API surface, security/privacy boundaries)
- `docs/EXTENDING.md` (pairing-round recipes: annotation tool, Markdown block, `AiPort` adapter, verify suite)
- `docs/NOTE.md` (one-page architectural note: AI lead, 6 decisions, measured numbers, limits, next priorities, honest Section 6 AI agent breakdown)
- `docs/SUBMISSION.md` (all links, one-command start, local AI setup, `[CP3]` demo video placeholder, 4 self-documented PDFs, no-hosted-demo note)

`docs/product/` and `assignment/samples/` were left untouched.

## Live AI setup verification

Started a built server on `PORT=3020` with `AI_ADAPTER=fake`, `SNAPDOC_WARM_RENDERER=0`, and a throwaway `DATA_DIR` under `%TEMP%`, then stopped the server and deleted the temp folder:

- `GET http://127.0.0.1:3020/api/health` -> HTTP 200 (`ok: true`, `docs: 7`, `queue.concurrency: 3`, `browser.state: "idle"`)
- `GET http://127.0.0.1:3020/api/ai/status` -> HTTP 200 (`available: true`, `reason: "demo"`, `provider: "fake"`, `label: "AI demo (recorded examples)"`, `example: "Open Settings and select Security..."`)

## Gate runs

All five gate commands ran on the updated working tree (`0a12e2b` + Track A docs). Logs live in gitignored `verify-logs/`.

| Command | Exit code | Passed | Failed | Commit | Log path |
| --- | --- | --- | --- | --- | --- |
| `npm run verify` (baseline before doc edits) | 1 | 21 suites (26 brief lines) | 1 (`load`: save p95 284 ms under concurrent machine load) | `0a12e2b` | `verify-logs/load.log` (overwritten by final gate run) |
| `npm run test:load` (isolated rerun check) | 0 | 1 test (20/20 exports, 11.7 s, save p95 26.2 ms, lag p99 7.9 ms over idle) | 0 | `0a12e2b` | `apps/server/test/out/load-summary.json` (overwritten by final gate run) |
| `npm run typecheck` | 0 | 6 workspaces (`annotate`, `contracts`, `flow`, `markdown`, `server`, `web`) | 0 | `0a12e2b` (+ Track A docs) | `verify-logs/gate-typecheck.log` |
| `npm test` | 0 | 2,600 tests (124 files) | 0 | `0a12e2b` (+ Track A docs) | `verify-logs/gate-test.log` |
| `npm run build` | 0 | 1 web build (2.38 s) | 0 | `0a12e2b` (+ Track A docs) | `verify-logs/gate-build.log` |
| `npm run test:product-docs` | 0 | 4 docs checked + 9 tests | 0 | `0a12e2b` (+ Track A docs) | `verify-logs/gate-product-docs.log` |
| `npm run verify` | 0 | 22 suites (27/27 brief lines; 20.7 min) | 0 | `0a12e2b` (+ Track A docs) | `verify-logs/gate-verify.log`, `verify-logs/verify-table.md`, `verify-logs/*.log` |

### Key measured numbers from final `npm run verify`

- `verify-logs/unit.log`: 2,600 passed, 0 failed across 124 files (`@snapdoc/annotate` 231, `@snapdoc/flow` 509, `@snapdoc/markdown` 408, `@snapdoc/server` 677, `@snapdoc/web` 775).
- `verify-logs/load.log` / `apps/server/test/out/load-summary.json`: 20/20 forced exports done (0 failed) in 12.5 s; render p50 1648 ms / p95 2018 ms; 61 concurrent saves p50 28.1 ms / p95 52.7 ms / max 100.5 ms; event-loop lag p99 42.43 ms raw (31.13 ms over 11.3 ms idle baseline, budget < 50 ms; 3/46 windows over budget); peak RSS 502 MB; 1 browser launch; 0 leftover processes.
- `verify-logs/determinism.log`: 3 files, 10 tests passed (0 failed).
- `verify-logs/redact.log`: 1 file, 2 tests passed (0 failed).
- `spikes/ocr/RESULT.md`: 2.6–2.8 s `recognize()` + ~0.5 s worker init on sample 03 (`2560x1440`), 3/3 targets.
