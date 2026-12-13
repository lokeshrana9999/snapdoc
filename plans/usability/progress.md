# Usability fixes

handed to Neon at a8cddbf

The e2e glob includes `apps/server/test/e2e/usability.e2e-suite.ts` (ad1a05a). The suite uses an injected fake, temporary guides and the built web client. B2 checks both the tour source and rendered guide against the demo badge. B6 and B8 call the shared validator directly. B4 exercises the resulting insertion seam. O1 and B11 use scripted provider replies.

| ID | Commit | Cause | Fix | Test |
| --- | --- | --- | --- | --- |
| O1 | 5ab1dff | The client canceled the reader immediately after a terminal frame. A separate 20 s first-output limit left little room for a cold CLI, and card placement ignored adjacent images. | Allow normal EOF for 250 ms, keep distinct interruption and timeout outcomes, allow 45 s startup and reserve measured space when the card cannot fit above. Retry starts a fresh request. | O1 allows cold startup and keeps timeout clear of the image |
| O2 | 5ab1dff | The selection predicate required one uniform mark set and counted a trailing paragraph break. | Trim the selected break. Encode marked spans with numbered pairs, restore only local marks and URLs, validate order and round trip the proposed block before one undoable transaction. | O2 preserves mixed marks through review and undo |
| B1 | a80c765, 4b4ab91 | Documents only rendered links. | Add blank creation, first-H1 editing through normal autosave, confirmation and persistent recoverable trash through the service and SQLite port. Wait for the refreshed list before navigation. | B1 manages blank guides with recoverable deletion |
| B2 | 810f98d, 3cd3433 | The tour assumed a recording server without explaining how to start one. | Explain AI_ADAPTER=fake and the provider badge. Provider configuration is shared by every session, so the guide uses server configuration. | B2 explains how to enable recorded demo |
| B3 | af496d5 | Table filtering removed AI and Flow before the empty state could explain why. | Suggest a paragraph outside the table for AI, map, process and flow queries. The map alias already works in ordinary paragraphs. | B3 explains table restrictions for both slash commands |
| B4 | 5ab1dff | Eligibility checked the entire paragraph for marks. | Check marks at the caret, project visible prefix and suffix without inline code or link targets, and preserve the rest of the paragraph. | B4 inserts at a plain caret next to linked prose |
| B5 | 5ab1dff | Stale cleanup destroyed submitted instructions along with the preview. | Retain the instruction and mode. Retry or Edit prompt captures fresh context at the surviving paragraph or a valid current caret. | B5 recovers the stale instruction after a heading edit |
| B6 | 5ab1dff | The prompt requested [confirm] and the word seam rule missed punctuation. | Forbid bracket placeholders, reject them on both sides, normalize word spacing and record the securely example. | B6 rejects bracket placeholders at the seam |
| B7 | af496d5 | The client requested a required layer even when the screenshot had never been edited. | Request an optional layer and return 204 for an existing image with no edits. Keep missing-image errors. | B7 opens unedited images without a missing resource |
| B8 | 5ab1dff | Heading ordinals looked like citations and excluded content looked empty. | Explain heading boundaries and exclusions, reject bracket references and unsupported gap language, and record a source-based summary. | B8 rejects invented gaps and ordinal citations |
| B9 | af496d5, 3cd3433 | The export job used a stable document ID as the download name. | Read the title from the frozen export version and encode a filesystem-safe Content-Disposition with Unicode support. | B9 downloads under the exported heading |
| B10 | af496d5, 4b4ab91 | Phone maps scrolled horizontally without an affordance. | Keep a sticky swipe cue visible above the editable map on narrow screens. | B10 shows a phone map scroll cue |
| B11 | 5ab1dff | Shorten shared the general transform validator with no length comparison. | Require fewer characters in prompt v4, check length in the service and editor, and show no shorter version when appropriate. | B11 refuses a longer heading |

## Evidence and limits

- O1 had two independent failure paths. The CLI adapter waits for stdout lines and the service waits for the first yielded chunk. The service clock can expire before the CLI produces user-visible text. The startup allowance is now 45 s with 25 s idle and 60 s total. A dropped HTTP body before a terminal frame remains interrupted. A completed result used to trigger reader cancellation in finally. A delayed EOF test covers that race. The fake cannot establish which timer expired during the owner's original session.
- A browser layout probe found a zero-height ProseMirror separator at y=239.9, unrelated to the screenshot. The new test measures the actual screenshot wrapper. After reserving space the card ended at y=402 and the screenshot began at y=460.
- Summary validation rejects the observed fabricated gap and reference patterns. A language filter cannot prove factual accuracy. Review is still required.
- Trash hides the guide from the live list and preserves its folder, images, ID and history. Direct links remain possible. Rename updates the first root H1 through the existing save and conflict path.
- Regenerated seven screenshot and annotation pairs under docs/product/10-how-snapdoc-works. Only history and export produced changed bytes. Regenerated the four PDFs with SNAPDOC_WRITE_DOC_PDFS=1 and copied the four in-app screenshots to docs/pdf/in-app (a0641e8).

## Deviations and test maintenance

- The first red run exposed selector problems alongside genuine failures. Subsequent baseline runs isolated the optional edit request, disabled marked selection and longer Shorten result. DOM selection plus two animation frames avoids dispatching before the editor observes the selection. The initial B7 hover failed on an invisible separator and its pending response wait timed out. The corrected test uses the accessible edit button.
- Replaced obsolete restrictions in selection, slash, writingContext and AI browser tests with positive checks for links and mixed text. Kept rejection of images, marked carets, tables, multiple blocks and formatted steps. Added malformed-marker, code privacy and trailing-break checks.
- Updated the exact queued download header assertion, first-byte expectation, recorded summary and prompt version pins for the requested behavior. Kept all budgets. The legacy synchronous PDF endpoint retains its separate existing contract.
- The first full browser run passed the 13 new cases. The existing animated 390 px menu test measured 43.99998474121094 px during translation. Increased the actual minimum row height by 2 px and kept the 44 px assertion (3cd3433). B2 and B9 now also check the rendered guide and a live title edit.
- The first History plus OCR motion trace missed p95 (33.3 ms against 18.04 ms). The identical rerun measured 16.7 ms with zero long tasks. The suite skips its conditional unsaved-warning check when that warning is absent. No assertions or budgets changed.
- The AI browser matrix ran at 1440 and 390 px with both motion preferences. It saved `apps/server/test/out/ai-writing-composer.png`, `apps/server/test/out/ai-writing-streaming.png`, `apps/server/test/out/ai-writing-ready.png`, `apps/server/test/out/ai-writing-transform-review.png` and `apps/server/test/out/ai-writing-error.png`.
- Tests used AI_ADAPTER=none with explicit fakes where needed. No live provider was called.

## Runs

Each row records HEAD at launch, including runs on uncommitted edits. Paths are local to the Windows test host. Counts exclude skipped tests. Build and typecheck run zero tests. Verify counts proof suites (22/22 passed; per-suite logs in `verify-logs/`).

| Command | Exit | Run | Failed | HEAD | Log |
| --- | ---: | ---: | ---: | --- | --- |
| `npm run build` | 0 | 0 | 0 | d652f7027ae54921720afe452b1199e9765793ed | C:/Users/lokes/AppData/Local/Temp/sd-baseline.log |
| `npm run test:e2e -w @snapdoc/server -- test/e2e/usability.e2e-suite.ts` | 1 | 13 | 13 | d652f7027ae54921720afe452b1199e9765793ed | C:/Users/lokes/AppData/Local/Temp/sd-red.log |
| `npm run test:e2e -w @snapdoc/server -- test/e2e/usability.e2e-suite.ts -t "B7\|B11\|O2"` | 1 | 3 | 3 | d652f7027ae54921720afe452b1199e9765793ed | C:/Users/lokes/AppData/Local/Temp/sd-red2.log |
| `npm run test:e2e -w @snapdoc/server -- test/e2e/usability.e2e-suite.ts -t "B11\|O2"` | 1 | 2 | 2 | d652f7027ae54921720afe452b1199e9765793ed | C:/Users/lokes/AppData/Local/Temp/sd-red3.log |
| `npm run build` | 0 | 0 | 0 | d652f7027ae54921720afe452b1199e9765793ed | C:/Users/lokes/AppData/Local/Temp/sd-build1.log |
| `npm run test:e2e -w @snapdoc/server -- test/e2e/usability.e2e-suite.ts -t "B11\|O2\|B3\|B7\|B9\|B10"` | 1 | 6 | 2 | d652f7027ae54921720afe452b1199e9765793ed | C:/Users/lokes/AppData/Local/Temp/sd-red4.log |
| `npm run typecheck` | 0 | 0 | 0 | af496d5f64b583ed6c39f8423a7a4f18bbff4b85 | C:/Users/lokes/AppData/Local/Temp/sd-tc1.log |
| `npm run typecheck` | 0 | 0 | 0 | a80c765e59c66baf3440ac2958959f2844e1a315 | C:/Users/lokes/AppData/Local/Temp/sd-tc2.log |
| `npm run build` | 0 | 0 | 0 | a80c765e59c66baf3440ac2958959f2844e1a315 | C:/Users/lokes/AppData/Local/Temp/sd-build2.log |
| `npm run test:e2e -w @snapdoc/server -- test/e2e/usability.e2e-suite.ts` | 1 | 13 | 1 | a80c765e59c66baf3440ac2958959f2844e1a315 | C:/Users/lokes/AppData/Local/Temp/sd-ux1.log |
| `npm test` | 0 | 2598 | 0 | a80c765e59c66baf3440ac2958959f2844e1a315 | C:/Users/lokes/AppData/Local/Temp/sd-unit1.log |
| `npm run build` | 0 | 0 | 0 | a80c765e59c66baf3440ac2958959f2844e1a315 | C:/Users/lokes/AppData/Local/Temp/sd-build3.log |
| `npm run test:e2e -w @snapdoc/server -- test/e2e/usability.e2e-suite.ts` | 1 | 13 | 1 | a80c765e59c66baf3440ac2958959f2844e1a315 | C:/Users/lokes/AppData/Local/Temp/sd-ux2.log |
| `npm run docs:shots -w @snapdoc/server` | 0 | 7 | 0 | a80c765e59c66baf3440ac2958959f2844e1a315 | C:/Users/lokes/AppData/Local/Temp/sd-shots.log |
| `npm run typecheck` | 0 | 0 | 0 | 810f98d1582538d839cb8b8870500d954ea8e606 | C:/Users/lokes/AppData/Local/Temp/sd-gtypecheck.log |
| `npm test` | 0 | 2600 | 0 | 810f98d1582538d839cb8b8870500d954ea8e606 | C:/Users/lokes/AppData/Local/Temp/sd-gtest.log |
| `npm run build` | 0 | 0 | 0 | 810f98d1582538d839cb8b8870500d954ea8e606 | C:/Users/lokes/AppData/Local/Temp/sd-gbuild.log |
| `$env:SNAPDOC_WRITE_DOC_PDFS="1"; npm run test:product-docs` | 0 | 9 | 0 | 810f98d1582538d839cb8b8870500d954ea8e606 | C:/Users/lokes/AppData/Local/Temp/sd-regen.log |
| `npm run test:e2e` | 1 | 116 | 1 | 810f98d1582538d839cb8b8870500d954ea8e606 | C:/Users/lokes/AppData/Local/Temp/sd-gtest-e2e.log |
| `npm run typecheck` | 0 | 0 | 0 | 3cd3433a3913bd5398179056c9ff5af98441c2c4 | C:/Users/lokes/AppData/Local/Temp/sd-ftypecheck.log |
| `npm test` | 0 | 2600 | 0 | 3cd3433a3913bd5398179056c9ff5af98441c2c4 | C:/Users/lokes/AppData/Local/Temp/sd-ftest.log |
| `npm run build` | 0 | 0 | 0 | 3cd3433a3913bd5398179056c9ff5af98441c2c4 | C:/Users/lokes/AppData/Local/Temp/sd-fbuild.log |
| `npm run test:e2e` | 0 | 116 | 0 | 3cd3433a3913bd5398179056c9ff5af98441c2c4 | C:/Users/lokes/AppData/Local/Temp/sd-ftest-e2e.log |
| `npm run test:flow-editor` | 0 | 49 | 0 | 3cd3433a3913bd5398179056c9ff5af98441c2c4 | C:/Users/lokes/AppData/Local/Temp/sd-ftest-flow-editor.log |
| `npm run test:motion` | 1 | 22 | 1 | 3cd3433a3913bd5398179056c9ff5af98441c2c4 | C:/Users/lokes/AppData/Local/Temp/sd-ftest-motion.log |
| `npm run test:motion` | 0 | 22 | 0 | 3cd3433a3913bd5398179056c9ff5af98441c2c4 | C:/Users/lokes/AppData/Local/Temp/sd-rtest-motion.log |
| `npm run test:perf:budgets` | 0 | 10 | 0 | 3cd3433a3913bd5398179056c9ff5af98441c2c4 | C:/Users/lokes/AppData/Local/Temp/sd-rtest-perf-budgets.log |
| `npm run test:product-docs` | 0 | 9 | 0 | 3cd3433a3913bd5398179056c9ff5af98441c2c4 | C:/Users/lokes/AppData/Local/Temp/sd-rtest-product-docs.log |
| `npm run typecheck` | 0 | 0 | 0 | a8cddbfac48834c39da46a6f6cbe315d78f2f808 | C:/Users/lokes/AppData/Local/Temp/sd-neon-typecheck.log |
| `npm test` | 0 | 2600 | 0 | a8cddbfac48834c39da46a6f6cbe315d78f2f808 | C:/Users/lokes/AppData/Local/Temp/sd-neon-test.log |
| `npm run build` | 0 | 0 | 0 | a8cddbfac48834c39da46a6f6cbe315d78f2f808 | C:/Users/lokes/AppData/Local/Temp/sd-neon-build.log |
| `npm run test:e2e` | 0 | 116 | 0 | a8cddbfac48834c39da46a6f6cbe315d78f2f808 | C:/Users/lokes/AppData/Local/Temp/sd-neon-test-e2e.log |
| `npm run test:flow-editor` | 0 | 49 | 0 | a8cddbfac48834c39da46a6f6cbe315d78f2f808 | C:/Users/lokes/AppData/Local/Temp/sd-neon-test-flow-editor.log |
| `npm run test:motion` | 0 | 22 | 0 | a8cddbfac48834c39da46a6f6cbe315d78f2f808 | C:/Users/lokes/AppData/Local/Temp/sd-neon-test-motion.log |
| `npm run test:perf:budgets` | 0 | 10 | 0 | a8cddbfac48834c39da46a6f6cbe315d78f2f808 | C:/Users/lokes/AppData/Local/Temp/sd-neon-test-perf-budgets.log |
| `npm run test:product-docs` | 0 | 9 | 0 | a8cddbfac48834c39da46a6f6cbe315d78f2f808 | C:/Users/lokes/AppData/Local/Temp/sd-neon-test-product-docs.log |
| `npm run verify` | 0 | 22 | 0 | a8cddbfac48834c39da46a6f6cbe315d78f2f808 | C:/Users/lokes/AppData/Local/Temp/sd-neon-verify.log |
