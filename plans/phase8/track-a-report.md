Verified the current code, environment variables, ports/adapters, and the live `AI_ADAPTER=fake` check on port 3020 (`GET /api/health` returned `ok: true, docs: 7`, `GET /api/ai/status` returned `provider: "fake", reason: "demo"`). Now waiting for the fresh `npm run verify` run to complete so the docs use measured numbers from the current tree.
Written 5 of the 7 documentation files:
- [AGENTS.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/AGENTS.md)
- [CLAUDE.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/CLAUDE.md)
- [docs/ARCHITECTURE.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/docs/ARCHITECTURE.md)
- [docs/EXTENDING.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/docs/EXTENDING.md)
- [docs/SUBMISSION.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/docs/SUBMISSION.md)

The remaining two files (`README.md` and `docs/NOTE.md`) depend on fresh numbers from `npm run verify`, which is still running (`unit` passed with 2,600 tests across 124 files; `load` hit a save p95 spike under machine load and will be re-checked once `verify` finishes). Waiting for the current `npm run verify` run to complete.
The initial `npm run verify` run completed with 21 of 22 suites passing (`unit`: 2,600 tests / 124 files; `product-docs`: 9 tests + 4 docs checked; `determinism`: 10/10). Only `load` failed (`save p95 284 ms` vs 100 ms budget, likely from concurrent machine load). Waiting on the isolated `npm run test:load` rerun now.
All 7 documentation files are written and verified for relative links and placeholders (only `[CP3]` remains in `README.md` and `docs/SUBMISSION.md`). Running the gate suite now (`npm run typecheck` passed; waiting for `npm test`, `npm run build`, and `npm run test:product-docs` to finish before starting `npm run verify`).
First four gate commands passed:
- `npm run typecheck` — exit 0 (6 workspaces)
- `npm test` — exit 0 (2,600 passed, 0 failed across 124 files)
- `npm run build` — exit 0 (2.38 s)
- `npm run test:product-docs` — exit 0 (4 docs checked, 9 passed, 0 failed)

Now waiting for the final gate command (`npm run verify`, 22 suites) to complete.
`npm run verify` is at suite 17 of 22 (`motion`), with all 16 preceding suites passing—including `load` (27 s), `chaos`, `determinism`, and `e2e`. Waiting for the remaining suites to complete.
Track A is complete on branch `claude/p8-docs`, committed as `38adc0d` (`Phase 8: Track A submission docs`). No files under `docs/product/`, `assignment/samples/`, or `data/` were modified, and only the demo video URL remains `[CP3]` (in `README.md` and `docs/SUBMISSION.md`).

### Files written

- [README.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/README.md) — rewritten with hero screenshot, start commands (PowerShell/POSIX), local AI setup (`fake`/`claude`/`none`), fresh 22-suite verify & load results, requirement map, ASCII architecture diagram, doc links, and known limits.
- [AGENTS.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/AGENTS.md) — local setup for coding agents and humans, verified `AI_ADAPTER` / `OCR_ADAPTER` commands, route guard rules, full server env var table, verification commands, and repo boundaries.
- [CLAUDE.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/CLAUDE.md) — short pointer to `AGENTS.md`.
- [docs/ARCHITECTURE.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/docs/ARCHITECTURE.md) — package boundaries, ports/adapters table, storage layout, AI and async PDF export ASCII flows, HTTP API surface, and security/privacy boundaries.
- [docs/EXTENDING.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/docs/EXTENDING.md) — pairing-round recipes for adding an annotation tool (1 file + 1 export line), Markdown block, `AiPort` adapter, and verify suite.
- [docs/NOTE.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/docs/NOTE.md) — one-page architectural note leading with local AI, 6 decisions (choice/alternative/tradeoff), measured numbers, limits, prioritized next steps, and Section 6 AI agent attribution (`plans/` trail).
- [docs/SUBMISSION.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/docs/SUBMISSION.md) — all repository, doc, and self-documented PDF links, one-command start, local AI setup, `[CP3]` video placeholder, and no-hosted-demo note.
- [plans/phase8/progress-a.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/plans/phase8/progress-a.md) — Track A gate and verification log.

### Numbers used and sources

- **Live `AI_ADAPTER=fake` smoke check (`PORT=3020`, throwaway `%TEMP%` `DATA_DIR`, server stopped and cleaned up):**
  - `GET /api/health` -> HTTP 200 (`ok: true`, `docs: 7`, `queue.concurrency: 3`, `browser.state: "idle"`).
  - `GET /api/ai/status` -> HTTP 200 (`available: true`, `reason: "demo"`, `provider: "fake"`, `label: "AI demo (recorded examples)"`, `example: "Open Settings and select Security..."`).
- **Verify & unit counts (`verify-logs/verify-table.md`, `verify-logs/unit.log`):** 22/22 suites pass (27/27 brief lines, 20.7 min total); `npm test` = 2,600 tests across 124 files (`@snapdoc/annotate` 231, `@snapdoc/flow` 509, `@snapdoc/markdown` 408, `@snapdoc/server` 677, `@snapdoc/web` 775).
- **Load test (`verify-logs/load.log`, `apps/server/test/out/load-summary.json`):** 20/20 forced exports done (0 failed) in 12.5 s (concurrency cap 3, peak running 3, peak queued 17); render p50 1648 ms / p95 2018 ms; 61 concurrent saves p50 28.1 ms / p95 52.7 ms / max 100.5 ms (< 100 ms p95 budget); event-loop lag p99 42.43 ms raw (31.13 ms over 11.3 ms idle baseline, < 50 ms budget; 3/46 windows over budget); peak RSS 502 MB; 1 Chromium launch; 0 leftover processes.
- **Determinism (`verify-logs/determinism.log`):** 3 files, 10/10 tests passed (3 forced + 1 post-restart export per sample and edited sample 03 match SHA-256).
- **Product docs (`verify-logs/gate-product-docs.log`, `verify-logs/product-docs.log`):** 4 docs checked (0 problems) + 9 tests passed.
- **Local OCR (`verify-logs/redact.log`, [spikes/ocr/RESULT.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/spikes/ocr/RESULT.md)):** 2/2 browser tests passed on sample 03 (`2560x1440`); spike measurements: 3/3 targets in 2.6–2.8 s `recognize()` + ~0.5 s worker init.
- **Recorded demo summary fix caught by reading code:** updated the documented fake summary reply in `README.md` to `Open Settings and select Sign in.` (matching `DEMO_WRITING_ANSWERS.summary` in [ai-fake.ts](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/apps/server/src/adapters/ai-fake.ts#L210)).

### Gate table

Recorded in [plans/phase8/progress-a.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/plans/phase8/progress-a.md):

| Command | Exit code | Passed | Failed | Commit | Log path |
| --- | --- | --- | --- | --- | --- |
| `npm run verify` (baseline before doc edits) | 1 | 21 suites (26 brief lines) | 1 (`load`: save p95 284 ms under concurrent load) | `0a12e2b` | `verify-logs/load.log` (overwritten by final run) |
| `npm run test:load` (isolated check) | 0 | 1 test (20/20 exports, 11.7 s, save p95 26.2 ms) | 0 | `0a12e2b` | `apps/server/test/out/load-summary.json` (overwritten by final run) |
| `npm run typecheck` | 0 | 6 workspaces | 0 | `0a12e2b` (+ Track A docs) | `verify-logs/gate-typecheck.log` |
| `npm test` | 0 | 2,600 tests (124 files) | 0 | `0a12e2b` (+ Track A docs) | `verify-logs/gate-test.log` |
| `npm run build` | 0 | 1 web build (2.38 s) | 0 | `0a12e2b` (+ Track A docs) | `verify-logs/gate-build.log` |
| `npm run test:product-docs` | 0 | 4 docs checked + 9 tests | 0 | `0a12e2b` (+ Track A docs) | `verify-logs/gate-product-docs.log` |
| `npm run verify` | 0 | 22 suites (27/27 brief lines; 20.7 min) | 0 | `0a12e2b` (+ Track A docs) | `verify-logs/gate-verify.log`, `verify-logs/verify-table.md` |

### Could not verify

- **Live `AI_ADAPTER=claude` invocation:** not executed here (verified `ClaudeCliAdapter` flags, env vars, and `isolation_failed` checks from [ai-claude-cli.ts](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/apps/server/src/adapters/ai-claude-cli.ts) and unit tests; live smoke record is in [plans/ai-inline/live-smoke.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/plans/ai-inline/live-smoke.md)).
- **POSIX shell snippets (`AI_ADAPTER=fake npm start`, `curl -s`):** verified against Windows PowerShell (`Invoke-RestMethod`), not executed in a POSIX shell on this Windows host.
- **External URLs / `[CP3]` video link:** `https://github.com/lokeshrana9999/snapdoc` visibility flip happens at CP1 and the demo video URL is filled in at CP3.
