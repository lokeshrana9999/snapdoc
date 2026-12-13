# Docs rewrite progress

Branch: `claude/docs-neon`
Base commit: `ce6067c73dab2b280ea819db782c9522d610ebf9`

## Summary of changes

- Audited the running app (`AI_ADAPTER=fake`, throwaway `DATA_DIR`) and all four existing product docs in `plans/docs-neon/notes.md`.
- Rewrote all four docs under `docs/product/`:
  - `docs/product/10-how-snapdoc-works/document.md`
  - `docs/product/11-architecture/document.md`
  - `docs/product/12-technical-decisions/document.md`
  - `docs/product/13-code-overview/document.md`
- Updated `apps/server/test/e2e/product-shots.e2e-suite.ts` and regenerated all 9 screenshots and 8 callout layers under `docs/product/10-how-snapdoc-works/`, visually verifying every raw and composited image.
- Regenerated all 4 PDFs under `docs/pdf/` with `SNAPDOC_WRITE_DOC_PDFS=1 npm run test:product-docs` and copied the 4 in-app previews to `docs/pdf/in-app/`.
- Checked `README.md` docs table: all four titles (`How snapdoc works`, `Architecture`, `Major technical decisions`, `Code overview`) remain unchanged.

## Gate runs

Each row records `HEAD` at launch (runs executed on the rewritten docs, screenshots, and PDFs before commit). `typecheck` and `build` run zero tests; `verify` counts proof suites (22/22 passed; per-suite logs in `verify-logs/`).

| Command | Exit | Passed | Failed | Commit | Log |
| --- | ---: | ---: | ---: | --- | --- |
| `npm run typecheck` | 0 | 0 | 0 | `ce6067c73dab2b280ea819db782c9522d610ebf9` | `C:/Users/lokes/AppData/Local/Temp/sd-docs-neon-typecheck.log` |
| `npm run build` | 0 | 0 | 0 | `ce6067c73dab2b280ea819db782c9522d610ebf9` | `C:/Users/lokes/AppData/Local/Temp/sd-docs-neon-build.log` |
| `npm test` | 0 | 2600 | 0 | `ce6067c73dab2b280ea819db782c9522d610ebf9` | `C:/Users/lokes/AppData/Local/Temp/sd-docs-neon-test.log` |
| `npm run test:product-docs` | 0 | 9 | 0 | `ce6067c73dab2b280ea819db782c9522d610ebf9` | `C:/Users/lokes/AppData/Local/Temp/sd-docs-neon-product-docs.log` |
| `npm run verify` | 0 | 22 | 0 | `ce6067c73dab2b280ea819db782c9522d610ebf9` | `C:/Users/lokes/AppData/Local/Temp/sd-docs-neon-verify.log` |
