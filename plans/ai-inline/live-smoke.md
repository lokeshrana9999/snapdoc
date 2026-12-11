# Live smoke: real Claude CLI through snapdoc (2026-12-12)

Manual, one run, not part of `npm run verify` (verify forces `AI_ADAPTER=none`). Code at `f848a52` (phase 4.5 branch). Script: `plans/ai-inline/probes/live-smoke.mjs`.

Server: `AI_ADAPTER=claude PORT=3917 SNAPDOC_WARM_RENDERER=0 DATA_DIR=<scratch> npm run start -w @snapdoc/server`, Windows 11, Claude Code 2.1.336, signed in with a claude.ai subscription (`authMethod: "claude.ai"`), no `ANTHROPIC_*` variables passed to the child.

| Check | Result |
| --- | --- |
| `GET /api/ai/status` | `{available: true, reason: "ready", provider: "claude-cli", label: "Claude CLI", version: "2.1.336"}` in 494 ms (cold probe) |
| Guard: POST `/api/ai/run` without `x-snapdoc-ai` | 403 |
| Rewrite, 85 chars | 200; meta, 3 deltas, result; first delta 2.3 s, wall 5.3 s; answer "Open Settings, then select the Security tab." |
| Turn into steps, demo paragraph (160 chars) | 200; meta, 7 deltas, result; first delta 2.4 s, wall 4.8 s; 5 lines, no numbering, passes the steps validator |
| Cancel: client aborts after 2 deltas (4,029-char rewrite) | aborted at 3.4 s; server log records the run as `canceled`; 6 s later the `claude.exe` count was unchanged from before the smoke (19, all the user's own sessions), so the run's process tree was gone |
| Isolation | The adapter refuses text before `init.tools == []` and `init.apiKeySource == "none"`; both runs passed that check (see probes P7/P8 for the raw init lines) |
| Logging | One record per run: `feature, provider, model, promptVersion v1, status ok/ok/canceled, ms, inChars, outChars`. No selection or answer text in the server log (grep for the input phrases: 0 hits) |
| Status after the runs | still `ready` |
