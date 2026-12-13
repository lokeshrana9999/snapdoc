# Snapdoc: Architectural Note

## 1. What was built

Snapdoc is a local-first Markdown and screenshot editor built around safe local AI and deterministic PDF export. Writers draft prose at the cursor, transform selections (`Rewrite`, `Shorten`, `Fix grammar`, `Turn into steps`), and generate editable `snapdoc-flow` process maps behind a staging review card—without stored API keys. Screenshot editing adds non-destructive callouts, crops, and local OCR redaction suggestions that flatten into opaque masks on export. Documents live as plain Markdown with untouched originals on disk, backed by SQLite version manifests and an async Playwright PDF worker.

## 2. Six decisions

| Decision | Choice | Alternative | Tradeoff |
| --- | --- | --- | --- |
| **AI boundary** | `AiPort` + isolated local Claude CLI (`claude -p`, `--tools ""`, stripped keys) + `fake` adapter | Hosted API keys in config | Zero stored keys; fails closed unless `init` confirms `apiKeySource === "none"` and empty tools. Live AI needs a signed-in CLI. |
| **Review card** | Staging `AiCard` with provisional streaming + dual server (`writing.ts`) and client (`insertion.ts`) checks | Inline ghost text or direct streaming | Unaccepted drafts never hit autosave, history, or PDF; unsafe Markdown/images are rejected; Accept is 1-step undo. Extra Accept click; edits close stale cards. |
| **Local redaction** | `tesseract.js` behind `OcrPort` returning only `{ kind, box }` + flattened `#263638` masks | Cloud OCR or PDF SVG overlays | Pixels and recognized text stay local; masked pixels cannot be extracted from PDF. ~2.7 s per 1440p scan; originals stay unredacted on disk. |
| **Tool registry** | One `draw(ctx, item, env)` registry (`packages/annotate`) + non-destructive `EditLayer` JSON | Dual renderers or burning into PNG | 0-pixel editor-vs-PDF parity; 1 new tool = 1 file + 1 export line; crops reset and swaps keep marks. Annotation text prints as raster. |
| **Shared manifests** | Content-addressed manifest (Markdown + image/layer SHAs) for History and SQLite export queue | Exporting mutable live files | Edit-while-exporting is safe; exact SHA cache hits; undoable restore. Future blob GC must trace live manifests. |
| **Codec & PDF** | Own `mdast <-> ProseMirror` codec + worker Chromium with in-place date/tag/bookmark fixes | `@tiptap/markdown` Beta + `pdf-lib` | Byte-identical sample round-trip, sharp 4K/tall figures, vector SVG maps, deterministic SHA-256 PDFs. Carries Chromium footprint and postprocess upkeep. |

## 3. Numbers

- **Verify (`npm run verify`):** 22/22 suites pass (27/27 brief lines). `npm test`: **2,600 tests** / 124 files; `test:product-docs`: 4 docs checked, 9 tests.
- **Load (`npm run test:load`, 20 forced exports while saving every 200 ms):** **20/20 done** (0 failed) in **12.5 s** (3 workers); render **p50 1648 ms / p95 2018 ms**; 61 saves **p50 28.1 ms / p95 52.7 ms** (< 100 ms budget); lag p99 **42.43 ms** raw (**31.13 ms** over 11.3 ms idle, < 50 ms budget); peak RSS **502 MB**.
- **Determinism (`npm run test:determinism`):** 10/10 passed — 3 forced + 1 post-restart export per sample (and edited sample 03) match SHA-256.
- **OCR (`spikes/ocr/RESULT.md`, `test:redact`):** 3/3 targets on sample 03 (`2560x1440`) in **2.6–2.8 s** `recognize()` (+ ~0.5 s worker init), cached by SHA-256.

## 4. Not working yet

- Annotation text prints as raster in PDF (not selectable text).
- Ultra-tall captures (>1:3.5 aspect ratio) shrink narrow on A4 under the 230 mm cap.
- Single-process SQLite (`data/app.db`); no multi-server sync.
- English-only OCR (`@tesseract.js-data/eng`); low-contrast fields still need human review.
- `FakeAiAdapter` tests verify plumbing, budgets, and safety—not live LLM prose quality.
- `snapdoc-flow` maps cap at 12 nodes and 18 edges on a 4x3 grid.

## 5. Next (priority)

1. Explicit "split into panels" for tall captures.
2. Extra `AiPort` adapters (Codex CLI, Ollama).
3. Selectable PDF text layer for annotations.
4. Playwright Docker image.
5. Blob GC tracing live manifests.

## 6. How AI agents were used

Briefs, plans, reviews, and run records live in `plans/`:

- **Claude Opus (main session):** orchestrated worktrees, merged PRs, and checked gate results.
- **Astra (`gpt-6.3-astra` via codex):** planned and implemented AI writing, reviewed it, ran the blind browser test, and fixed what it found.
- **Sol (`gpt-6.2-sol`):** implemented AI writing phases 1–3.
- **Neon (`gemini-4-neon-high`):** ran performance reviews, rewrote docs, wrote the Phase 8 plan, and ran gate audits.
- **Owner:** set direction and approved at checkpoints.
