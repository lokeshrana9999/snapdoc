# Phase 8 README fixes progress

Branch: `claude/p8-readme-fixes` (parent `4bb8be6`)  
Date: 2026-12-14 (IST)  
Source log: `plans/phase8/stranger-test.md`

## README changes

- **L17 (install):** Separated `npm install` from `npm start`, noted the ~75 s install time (76.5 s measured in the stranger test), and documented that npm 11 warnings about unreviewed install scripts for `better-sqlite3`, `esbuild`, and `tesseract.js` are harmless and require no approval.
- **L26 (Chromium & readiness):** Moved `npx playwright install chromium` ahead of `npm start`, and instructed users to wait for the `"Server listening"` log line (~20 s on first boot) before opening the printed URL.
- **L32 (`PORT`, `DATA_DIR`, PDF download):** Documented setting `PORT` and `DATA_DIR` before `npm start` in both PowerShell (`$env:PORT = '3300'; $env:DATA_DIR = '.tmp-data'; npm start`) and POSIX (`PORT=3300 DATA_DIR=.tmp-data npm start`), using that port in browser/status URLs, and added the **First PDF export** steps (**Export PDF** -> wait for **Ready** in **PDF exports** -> click **Download**; no auto-download).
- **L79 (leaving sample checklist for AI):** Added explicit instructions for sample 01 (`Ctrl+End` then `Enter` twice to leave the final checklist onto an empty plain paragraph), confirming the writing prompt opens on `Ctrl+J` / `/ai` before pasting, and waiting for **Ready to review** before pressing **Accept**.
- **L104 (quick-check commands):** Added a copy-paste **Quick checks (standalone commands)** block with all 11 verified commands from `package.json` and their measured runtimes from `plans/phase8/stranger-test.md`, linked to `AGENTS.md#verification-and-test-commands`, and distinguished standalone commands from `npm run verify` suite IDs and example timings.
- **`[CP3]` placeholder:** Left untouched as requested.

## Verification

| Command | Exit code | Counts |
| --- | --- | --- |
| `npm run test:product-docs` | `0` | 4 docs checked (0 problems); 2 test files passed (`product-docs.pdf-suite.ts`: 5/5 tests passed in 33.67 s; `vitest.product-docs.config.ts`: 4/4 tests passed in 14.78 s) — 9/9 tests passed, 0 failed |

## Notes

- `plans/phase8/stranger-test.md` is already tracked in parent commit `4bb8be6` (`Phase 8: stranger test log and README fix brief`) on this branch.
