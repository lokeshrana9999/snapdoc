I have finished auditing the live app and the four existing docs (saved to [notes.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/plans/docs-neon/notes.md)), rewritten all four documents under `docs/product/`, and updated [product-shots.e2e-suite.ts](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/apps/server/test/e2e/product-shots.e2e-suite.ts). Waiting for the screenshot regeneration run (`docs:shots`) to finish before visually inspecting every image and regenerating the PDFs.
Regenerating the updated `new-guide.png` and `restore-guide.png` callout placements and compositing previews for visual verification.
Regenerating all four PDFs under `docs/pdf/` and refreshing the four in-app previews in `docs/pdf/in-app/`. Waiting for `test:product-docs` to finish.
Running `npm run typecheck` (passed) and `npm run build`. Waiting for the build to complete before running `npm test`, `npm run test:product-docs`, and `npm run verify`.
`npm run typecheck` and `npm run build` both exited 0. Now running `npm test` and `npm run test:product-docs`; waiting for them to finish before starting `npm run verify`.
`npm test` (2600 passed, 0 failed) and `npm run test:product-docs` (9 passed, 0 failed) both passed. Now running the full `npm run verify` gate (22 suites); waiting for it to finish.
`npm run verify` is progressing cleanly: 16 of 22 suites have passed so far (including `e2e`, `determinism`, `load`, `chaos`, `history`, `redact`, and `flow-editor`) and `motion` is currently running. Waiting for the remaining 6 suites to finish.
All four product docs, their screenshots/callouts, PDFs, and in-app previews have been rewritten, verified through all gates, and committed on `claude/docs-neon` (`11de7bb`). Audit notes are in [notes.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/plans/docs-neon/notes.md) and gate logs are recorded in [progress.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/plans/docs-neon/progress.md).

### Four product docs

| Doc | Opens with | Screenshots |
| --- | --- | ---: |
| [10-how-snapdoc-works/document.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/docs/product/10-how-snapdoc-works/document.md) | **What you will build** — a preview of the finished **Check an invoice** guide (steps, masked & annotated screenshot, and process map) | 9 (`finished-guide.png`, `new-guide.png`, `ai-review.png`, `annotator.png`, `redaction.png`, `process-map.png`, `history.png`, `export.png`, `restore-guide.png`; 8 with numbered callout layers) |
| [11-architecture/document.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/docs/product/11-architecture/document.md) | One-paragraph system boundary followed by two `snapdoc-flow` traces: **What happens when I click Generate?** and **What happens when I press Export?** | 0 (2 inline `snapdoc-flow` process maps) |
| [12-technical-decisions/document.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/docs/product/12-technical-decisions/document.md) | **Keep Markdown on disk, metadata in SQLite** (most foundational storage decision first, structured as Problem / Options / Choice / Why / Cost accepted) | 0 |
| [13-code-overview/document.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/docs/product/13-code-overview/document.md) | **Your first change in 10 minutes** — changing `DEFAULT_OWNER` in [config.ts](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/apps/server/src/config.ts), running `export-meta.test.ts`, and seeing the new owner stamped on a live exported PDF | 0 |

### 5 biggest problems found in the old docs and how the rewrite fixes them

1. **Abrupt, confusing opening and missing guide lifecycle in Doc 10.** The old tour opened cold with two unexplained steps (`1. Open the invoice...`) and stuffed `New guide`, `Rename`, and `Delete`/`Trash` into a single paragraph. The rewrite opens with a screenshot of the finished guide (`finished-guide.png`), walks cleanly from `Documents -> New guide` (`new-guide.png`) to exported PDF, adds a dedicated **Fix it** section (AI unavailable / `AI_ADAPTER=fake`, draft closed after editing, `/ai` and `/map` outside tables/lists, restoring a trashed guide with `restore-guide.png`), and ends with a complete **Shortcuts** table.
2. **Broken screenshots in Doc 10 (`history.png` and `export.png`).** The old `history.png` reused sample 02, leaking `Imported as first opened · 1104 words · 0 of 4 images edited` and three unmentioned versions; `export.png` used one synthetic black box over the whole left column. [product-shots.e2e-suite.ts](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/apps/server/test/e2e/product-shots.e2e-suite.ts) now captures `history.png` on a clean temporary invoice guide matching the exact text diff, and `finished-guide.png`/`export.png` apply real per-field OCR masks aligned with a neat manual mask over the owner name.
3. **Unrewarding, contradictory "first change in 10 minutes" in Doc 13.** The old exercise edited `ai-prompts.ts`, rebuilt the web app, ran the fake adapter, and then told the contributor nothing visibly changed while asking them to edit three test files — and omitted `CLAUDE_BIN` from the configuration table. The new exercise edits one constant (`DEFAULT_OWNER`), runs a 2-second test (`npm test -w @snapdoc/server -- export-meta`), restarts only the server, and produces an immediately visible change in a downloaded PDF; the doc also quotes a real I/O port/adapter pair (`ExportFiles` / `FsExportFiles`) and includes `CLAUDE_BIN` in the configuration table.
4. **Under-explained ports and adapters + imprecise context claim in Doc 11.** The old architecture doc listed only 3 ports, didn't map trace steps to files, and inaccurately claimed writing context omits "marks" (when `writingContext.ts` keeps bold/italic/link text and excludes inline `code` and link URLs). The rewrite maps every node of the Generate and Export traces (with a non-crossing orthogonal Export `snapdoc-flow` diagram) to exact source files and explains ports and adapters across all 10 ports wired in [app.ts](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/apps/server/src/app.ts).
5. **Wrong decision order and flat wall-of-text formatting in Doc 12.** The old decisions doc opened with AI review before storage/editor fundamentals and flattened all 45 fields into indistinguishable paragraphs. The rewrite reorders all 9 decisions from foundational storage/codec/image-layer/PDF choices to AI/history/OCR/maps, uses a scannable 5-bullet `Problem / Options / Choice / Why / Cost accepted` structure, and replaces ambiguous "marks" wording with verified code and test references.

### PDF paths

- [docs/pdf/10-how-snapdoc-works.pdf](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/docs/pdf/10-how-snapdoc-works.pdf)
- [docs/pdf/11-architecture.pdf](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/docs/pdf/11-architecture.pdf)
- [docs/pdf/12-technical-decisions.pdf](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/docs/pdf/12-technical-decisions.pdf)
- [docs/pdf/13-code-overview.pdf](file:///C:/Users/lokes/AppData/Local/Temp/sd-docs/docs/pdf/13-code-overview.pdf)

In-app previews refreshed under `docs/pdf/in-app/`.

### Gate table

| Command | Exit | Passed | Failed | Commit | Log |
| --- | ---: | ---: | ---: | --- | --- |
| `npm run typecheck` | 0 | 0 | 0 | `ce6067c73dab2b280ea819db782c9522d610ebf9` | `C:/Users/lokes/AppData/Local/Temp/sd-docs-neon-typecheck.log` |
| `npm run build` | 0 | 0 | 0 | `ce6067c73dab2b280ea819db782c9522d610ebf9` | `C:/Users/lokes/AppData/Local/Temp/sd-docs-neon-build.log` |
| `npm test` | 0 | 2600 | 0 | `ce6067c73dab2b280ea819db782c9522d610ebf9` | `C:/Users/lokes/AppData/Local/Temp/sd-docs-neon-test.log` |
| `npm run test:product-docs` | 0 | 9 | 0 | `ce6067c73dab2b280ea819db782c9522d610ebf9` | `C:/Users/lokes/AppData/Local/Temp/sd-docs-neon-product-docs.log` |
| `npm run verify` | 0 | 22 | 0 | `ce6067c73dab2b280ea819db782c9522d610ebf9` | `C:/Users/lokes/AppData/Local/Temp/sd-docs-neon-verify.log` |
