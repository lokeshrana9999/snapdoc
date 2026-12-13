Updated [README.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/README.md) for all five stranger-test items; running `npm run test:product-docs` now.
Updated [README.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/README.md) from [stranger-test.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/plans/phase8/stranger-test.md) and left `[CP3]` untouched.

### Changes per item

- **L17 (install):** Separated `npm install` from `npm start` into numbered steps ([README.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/README.md#L14-L18)), noting ~75 s install time (76.5 s measured) and that npm 11 warnings about unreviewed install scripts for `better-sqlite3`, `esbuild`, and `tesseract.js` are harmless and need no approval.
- **L26 (Chromium & readiness):** Moved `npx playwright install chromium` before `npm start` ([README.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/README.md#L20-L32)) and instructed users to wait for the `"Server listening"` log line (~20 s on first start) before opening the printed URL.
- **L32 (`PORT`, `DATA_DIR`, PDF download):** Documented setting `PORT` and `DATA_DIR` before `npm start` in PowerShell and POSIX (using that port in browser/status URLs), and added the **First PDF export** steps (**Export PDF** → wait for **Ready** in **PDF exports** → click **Download**; no auto-download) ([README.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/README.md#L34-L39)).
- **L79 (sample checklist & AI):** Clarified moving to an empty plain paragraph (on sample 01: `Ctrl+End` then `Enter` twice to leave the checklist), confirming the writing prompt opens before pasting, and waiting for **Ready to review** before pressing **Accept** ([README.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/README.md#L86)).
- **L104 (quick-check commands):** Added a copy-paste **Quick checks (standalone commands)** block with all 11 commands verified against [package.json](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/package.json#L12-L42) and their measured runtimes from the log (`~4 s` to `~87 s`), linked to [AGENTS.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/AGENTS.md#L179), and distinguished standalone commands from `npm run verify` suite IDs and example timings ([README.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/README.md#L113-L147)).

### Test result & commit

- **`npm run test:product-docs`:** exit code **`0`** — **4 docs checked (0 problems)** and **9/9 tests passed** across 2 test files (`product-docs.pdf-suite.ts`: 5/5 passed in 33.67 s; `vitest.product-docs.config.ts`: 4/4 passed in 14.78 s). Recorded in [progress-readme.md](file:///C:/Users/lokes/AppData/Local/Temp/sd-p8-docs/plans/phase8/progress-readme.md).
- **Commit:** `f2d83a2` (`Phase 8: README fixes from stranger test`) on `claude/p8-readme-fixes` (not pushed; `plans/phase8/stranger-test.md` was already committed in parent `4bb8be6` on this branch).
