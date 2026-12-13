# Writing with AI progress

## Phase 1

Commit `b14077ed24eabddf3984809cd3b1915c5ca0de81`

| Gate command | Exit code | Tests run | Tests failed | Log |
| --- | ---: | ---: | ---: | --- |
| `npm run typecheck` | 0 | 0 | 0 | `phase1-rerun-typecheck.log` |
| `npm test` | 0 | 2,551 | 0 | `phase1-rerun-test.log` |
| `npm run test:roundtrip` | 0 | 405 | 0 | `phase1-rerun-test-roundtrip.log` |
| `npm run test:server` | 0 | 676 | 0 | `phase1-rerun-test-server.log` |
| `npm run build` | 0 | 0 | 0 | `phase1-rerun-build.log` |
| `npm run test:e2e` | 0 | 27 | 0 | `phase1-rerun-test-e2e.log` |
| `npm run verify` | 0 | 3,993 | 0 | `phase1-rerun-verify.log` and `phase1-verify/` (22 suites) |

Logs are under `apps/server/test/out/ai-writing-gates/`. The counts include repeated test executions across commands. All gates used `AI_ADAPTER=none` with explicit fake adapters in AI tests.

Earlier attempts

- `npm run typecheck` exited 1 twice with zero tests run or failed. The code and tests initially used APIs that the workspaces' TypeScript libraries do not declare. The first failure was printed to the console and the second is in `phase1-typecheck.log`.
- `npm test` exited 1 with 2,550 tests run and one failed. The contract test caught Zod counting astral characters differently from the required UTF-16 units. Explicit UTF-16 length checks fixed it. The log is `phase1-attempt3-test.log`.

### Deviations

- Updated the existing flow prompt version assertion outside the Phase 1 file inventory because the plan requires the shared prompt version to advance to v3. Flow prompt behavior and wire format keep their existing coverage.
- Updated the existing service EOF assertion to expect `interrupted` because section 5 explicitly defines that error for a stream without a terminal event.

### Deferred

None.

## Phase 2

Commit `72e05481d78a4b625e9c537789052b69c143e86f`

| Gate command | Exit code | Tests run | Tests failed | Log |
| --- | ---: | ---: | ---: | --- |
| `npm run typecheck` | 0 | 0 | 0 | `phase2-typecheck.log` |
| `npm test` | 0 | 2,572 | 0 | `phase2-test.log` |
| `npm run test:roundtrip` | 0 | 405 | 0 | `phase2-test-roundtrip.log` |
| `npm run build` | 0 | 0 | 0 | `phase2-build.log` |
| `npm run test:e2e` | 0 | 27 | 0 | `phase2-test-e2e.log` |
| `npm run test:flow-editor` | 0 | 49 | 0 | `phase2-test-flow-editor.log` |
| `npm run verify` | 0 | 4,014 | 0 | `phase2-verify.log` and `phase2-verify/` (22 suites) |

Logs are under `apps/server/test/out/ai-writing-gates/`. No deviations or deferred items in this phase. Summary prose references outline headings with bracketed, one-based ordinals on separate lines.

resumed on a new account at 72e05481d78a4b625e9c537789052b69c143e86f

## Phase 3

Commit `2ab376eb1303e3d45e4f9adf5f1d2de115c6344c`

| Gate command | Exit code | Tests run | Tests failed | Log |
| --- | ---: | ---: | ---: | --- |
| `npm run typecheck` | 0 | 0 | 0 | `phase3-final-typecheck.log` |
| `npm test` | 0 | 2,582 | 0 | `phase3-final-test.log` |
| `npm run build` | 0 | 0 | 0 | `phase3-final-build.log` |
| `npm run test:e2e` | 0 | 103 | 0 | `phase3-final-test-e2e.log` |
| `npm run test:motion` | 0 | 22 | 0 | `phase3-final-test-motion.log` (1 skipped) |
| `npm run test:perf:budgets` | 0 | 8 | 0 | `phase3-final-test-perf-budgets.log` |
| `npm run verify` | 0 | 4,100 | 0 | `phase3-final-verify.log` and `phase3-verify/` (22 suites) |

The final gate ran before the account switch. Both e2e gate runs covered 19 writing scenarios at each combination of 1440 px or 390 px and normal or reduced motion (76 passes), plus 27 existing tests. The e2e glob already includes the new suite under verify's forced none environment, and the suite uses explicit fake injection. The additional fake-environment run after the switch, logged as `phase3-resumed-fake-matrix.log`, exited 1 with 56 passes, one failure and 19 skipped tests after the harness detected Phase 4 source changes during the run.

### Screenshots

- apps/server/test/out/ai-writing-composer.png
- apps/server/test/out/ai-writing-streaming.png
- apps/server/test/out/ai-writing-ready.png
- apps/server/test/out/ai-writing-transform-review.png
- apps/server/test/out/ai-writing-error.png

### Deviations

- Replaced tests of the four slash actions and their aliases with coverage of the single Write with AI row, per section 3. Updated the collapsed-caret assertion to expect the composer. Explicit-selection transform coverage remains in the browser suite.
- Replaced the running Cancel assertions with Stop, Retry and Escape assertions under the new review contract. A stopped run retains its inputs.

### Deferred

None.

handed to Astra at a6065b4520048bb05aea5f59818e8d39b47181cb

## Phase 4

Commit `6db5975efa37dad5bf745c739c993ea65f79c334`. Gate HEAD was `a6065b4520048bb05aea5f59818e8d39b47181cb` with the staged implementation. Sol's verification stopped during flow-editor. Astra reran the complete gate from the root with AI_ADAPTER=none and npm offline. Browser AI tests inject fakes.

| Gate command | Exit code | Tests run | Tests failed | Log |
| --- | ---: | ---: | ---: | --- |
| `npm run typecheck` | 0 | 0 | 0 | astra-typecheck.log |
| `npm test` | 0 | 2,583 | 0 | astra-test.log |
| `npm run test:roundtrip` | 0 | 405 | 0 | astra-test-roundtrip.log |
| `npm run build` | 0 | 0 | 0 | astra-build.log |
| `npm run test:e2e` | 0 | 103 | 0 | astra-test-e2e.log |
| `npm run test:flow-editor` | 0 | 49 | 0 | astra-test-flow-editor.log |
| `npm run test:motion` | 0 | 22 | 0 | astra-test-motion.log |
| `npm run test:perf:budgets` | 0 | 10 | 0 | astra-test-perf-budgets.log |
| `npm run test:product-docs` | 0 | 9 | 0 | astra-test-product-docs.log |
| `npm run verify` | 0 | 4,103 | 0 | astra-verify.log and astra-verify/ (22 suites) |

Logs and astra-exits.log are in `apps/server/test/out/ai-writing-gates/`. Motion skipped one History drawer case, also skipped inside verify. Counts exclude skips and include repeated executions. The separate fake rerun (phase4-resumed-fake-matrix.log) passed 76/76, resolving the interrupted phase 3 rerun. Both gate browser runs passed all 19 scenarios in each of four configurations plus 27 existing cases. Confirmed all five phase 3 screenshot paths.

The standalone performance gate recorded 200 deltas in each mode, 10 intermediate commits on separate frames with normal motion and zero with reduced motion. Both produced one final preview and one document change on Accept. Main-thread preparation took 15.1 and 13.2 ms respectively, with 318.2 and 308.8 ms in the codec worker.

### Deviations

- Section 7's worker fallback required insertion.ts, insertion.worker.ts and a Vite resolver for the DOM-free character decoder. The controller checks document identity again after the worker returns. Updated streaming assertions to require terminal publication on the next frame after streaming, with no late preview. No budgets relaxed.
- Earlier diagnostics included two failed performance cases and a failed ready screenshot capture. The focused perf rerun and both refreshed product shots passed before the full gate.

### Deferred

No implementation items. The broader documentation rewrite remains a separate task as planned.

## Astra review, 13 December 2026

Fix commit `f5c6641ecc3faf25d579d56b92a1135557c482f2`. Gate HEAD was `cf8ee5e9629881db0f8e24c7de56b055d727087d` with local edits. See [review.md](review.md) for 5 P0, 5 P1 and 1 P2 findings, all fixed. One P1 was a pre-existing test setup gap found during verification.

Ran from the root with npm offline and AI_ADAPTER=none. Browser AI suites inject fakes. Logs are under `apps/server/test/out/ai-writing-gates/review/` with per-suite logs in `verify-1/` and `verify-2/`. Counts exclude skips and include repeated executions.

| Command | Exit | Run | Failed | Log |
| --- | ---: | ---: | ---: | --- |
| `npm run typecheck` | 0 | 0 | 0 | typecheck-1.log |
| `npm test` | 0 | 2,595 | 0 | test-1.log |
| `npm run build` | 0 | 0 | 0 | build-1.log |
| `npm run test:e2e` | 0 | 103 | 0 | test-e2e-1.log |
| `npm run test:motion` | 0 | 22 | 0 | test-motion-1.log |
| `npm run test:perf:budgets` | 0 | 10 | 0 | test-perf-budgets-1.log |
| `npm run test:product-docs` | 0 | 9 | 0 | test-product-docs-1.log |
| `npm run verify` | 1 | 4,118 | 1 | verify-1.log |
| `npm run typecheck` | 0 | 0 | 0 | typecheck-2.log |
| `npm run verify` | 0 | 4,118 | 0 | verify-2.log |

All 22 suites passed on the final run. Motion skipped the existing History drawer warning case in each invocation. Each e2e run passed 19 writing scenarios at 1440 and 390 px with normal and reduced motion (76/76) plus 27 existing cases. Standalone performance measured 200 deltas per mode, 10 separate intermediate frames and zero reduced-motion previews, no Shell or Editor renders, one final preview and one document change on Accept. Main-thread preparation took 8.9 and 8.5 ms. Worker time was 201.2 and 218.8 ms. A separate Chromium check of the built styles at 390 px with a fine pointer passed (fine-pointer.log).

Regenerated and visually inspected all five screenshots. Both subsequent verify runs matched their hashes in screenshots.json.

- `apps/server/test/out/ai-writing-composer.png`
- `apps/server/test/out/ai-writing-streaming.png`
- `apps/server/test/out/ai-writing-ready.png`
- `apps/server/test/out/ai-writing-transform-review.png`
- `apps/server/test/out/ai-writing-error.png`

### Deviations

First verify failed the reduced-motion flow keyboard case at line 871. The editor can show Saved before the lazy map has tab stops. Added the existing insertedMapReady precondition and retained the 80-Tab bound, expected join node and all follow-up assertions. Reran typecheck and all of verify, including 49/49 flow-editor tests. No tests or budgets weakened.

### Deferred

None.

## Product docs rewrite, 2026-12-13

Commit subject `Docs rewrite: guide writers through an invoice check and trace the code behind it`. The four seeded guides retain their titles. Inspected all seven walkthrough images and four editor previews. The recorded sign-in checklist is adapted to the invoice example after acceptance.

| Command | AI_ADAPTER | Exit | Tests run | Failed |
| --- | --- | --- | --- | --- |
| `npm run docs:shots -w @snapdoc/server` (first capture) | fake | 0 | 7 | 0 |
| `npm run docs:shots -w @snapdoc/server` (adjusted callouts and masked export) | fake | 0 | 7 | 0 |
| `npm run typecheck` | fake | 0 | 0 | 0 |
| `npm test` | fake | 1 | 2595 | 3 |
| `npm test` | none | 0 | 2595 | 0 |
| `npm run build` | none | 0 | 0 | 0 |
| `npm run test:product-docs` with `SNAPDOC_WRITE_DOC_PDFS=1` | none | 0 | 9 | 0 |
| `npm run verify` | none | 0 | 4118 | 0 |

The first unit run set fake globally. Three tests in ai-flow and ai-routes expect disabled AI. Reran with none, leaving injected fakes and all assertions intact. Four documents passed the codec and asset check, five tests checked seeding and print, and four checked the editor. Copied the previews from `apps/server/test/out/docs-in-app-*.png` to `docs/pdf/in-app/`. Verify passed 22 suites, including 103 e2e tests. Counts include repeated tests across suites. No deferred work.
