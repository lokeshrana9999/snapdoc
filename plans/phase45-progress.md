# Phase 4.5 progress (issue #13)

Branch `claude/ai-inline-plan-0f7c64`, base `dcaadfa` (`p0-complete`). One line per finished part.

Split: contract + port written by the orchestrating session; then four parallel parts (A Claude CLI adapter + process runner, B AI service + fake/none adapters + routes + wiring, C web status client + chip, D editor review flow), each reviewed by a separate reviewer, then e2e + README + live smoke.

- [x] Contract (`packages/contracts/src/ai.ts`, `api.ai.*`) and `AiPort` in `apps/server/src/ports.ts`.
- [x] Item 1: cancellation probe P7 + restricted-env probe P8 (`plans/ai-inline/cli-probes.md`, script `plans/ai-inline/probes/cancel-probe.mjs`): tree killed, nothing survives, `apiKeySource: "none"`.
- [x] Part C: web AI client (`runAi` SSE decoder, status/refresh), shared status store, AI chip in the top bar (all plan states, copy command, demo example). Reviewed (`plans/ai-inline/review-part-c.md`); fixed: state in accessible name, Escape scoped to the chip, 20 s status timeout, `refreshAiStatusInStore` export, abort during error body. 56 tests.
- [x] Part A: process runner (bounded NDJSON lines, taskkill /T /F tree kill, killAll) + ClaudeCliAdapter (fixed argv, stdin-only prompt, init/apiKeySource check, parser, timeouts, status cache) with a fake-claude fixture. 77 tests. Review pending.
- [x] Part B: AI use case (two-phase run: cap/availability/limiter before headers, then events), prompts + output validation, limiter (2 running / 2 queued / 20 s), FakeAiAdapter (recorded demo, scripted for tests), NoneAiAdapter, guard, `/api/ai/status`, `/refresh`, `/run` SSE, AI_ADAPTER wiring, verify forces none. 86 AI tests, server suite 478 green. Review pending.
- [x] Part D: selection eligibility, validated inline + ordered-list replacement (codec round-trip checked), closeHistory undo isolation, suggestion decoration with stale detection, review hook, AI menu (Ctrl+J), review card. 94 editor tests, build green, manual browser check of steps + double undo. 3.75 h checkpoint met: Turn into steps kept. Review pending.
