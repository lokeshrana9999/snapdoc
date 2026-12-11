# Decisions

Spike results and the decisions they lock, from phase 0 (2026-12-11). Each spike's code and full write-up live under `spikes/`; this file is the summary a reviewer reads. Plan references point to [plans/ambitious-plan.md](../plans/ambitious-plan.md).

## Spike results

| # | Question | Result | Decision | Full result |
| --- | --- | --- | --- | --- |
| S1 | Are Chromium PDF bytes stable, is the 4K image resampled, does an in-place date patch corrupt the file? | Two exports differ only in `/CreationDate` + `/ModDate` and, when the browser process already printed once, in 47 single-byte tag-tree ids `(nodeNNNNNNNN)`. After patching both in place (same width), three exports from two browser states are byte-identical, reopen in pdfjs with identical text. `delivery-logs-4k.png` is embedded at 3840x2160, pixel-exact; an unedited JPEG is embedded byte-identical. Compositing 3840x2160 in a page: median 183 ms, +170 MB peak. | **Pass, with one addition to plan decision 4**: the post-step renumbers tag-tree ids by rank as well as pinning dates. Compositing stays in the page; no Node fallback. | [spikes/pdf/RESULT-S1.md](../spikes/pdf/RESULT-S1.md) |
| S2 | Does `break-after: avoid` prevent orphan headings; does the tall figure fit unclipped? | `h2 { break-after: avoid }`: 0 orphans in 40 torture docs (control without it: 2). The 1920x3740 figure prints once, unclipped, native pixels. But a heading directly above a 250 mm figure cannot fit (9.6 + 250 > 259 mm box): 40/40 orphans with every variant. | **Pass, with a fix to plan section 5**: figure cap **230 mm**, not 250 mm (tall image prints 118 mm wide, ~413 dpi). An image followed by an italic caption renders as `<figure><figcaption>` so the caption is inside the unbreakable unit. Wrapper-div fallback verified but not needed. | [spikes/pdf/RESULT-S2.md](../spikes/pdf/RESULT-S2.md) |
| S3 | Does Konva `sceneFunc` with shared draw functions fight the Transformer, hit-testing or text edit? | Works: `sceneFunc` calls the tool's `draw()`, `hitFunc` fills its bounds, Transformer via `selfRectFunc`, inline text via a textarea overlay. Konva stage vs `compose()`: **0 differing pixels** at scales 1 and 0.37, cropped and full, and at devicePixelRatio 2. | **Pass**: Konva for interaction only, one `draw()` per tool. Base image and items share one Konva layer. No own-handles fallback. | [spikes/s3-konva/RESULT.md](../spikes/s3-konva/RESULT.md) |
| S4 | Does `tesseract.js` find the IBAN, PAN and key in `billing-redaction-screen.png` under 8 s? | 3/3 at native resolution, recognize 2.6-2.8 s (Node, worker init 0.5 s), boxes land on the fields. 2x upscale is worse (2/3, 5.2 s). | **Pass: P1.2 smart redaction ships** (phase 6). Pad suggested boxes; use patterns only to place boxes, OCR misreads single characters. | [spikes/ocr/RESULT.md](../spikes/ocr/RESULT.md) |
| S5 | Can `remark-stringify` reproduce the samples byte for byte? | Tuned options leave one diff per table (delimiter row); own `table`, `list`, `break`, `link`, `text` handlers remove it. All 3 samples and 44 fixtures round-trip md -> ProseMirror JSON -> md byte-identically. | **Pass: byte identity** for the samples. Constructs the codec spells differently (setext headings, `_em_`, `***` rules, indented code...) normalise once on the first real edit, then are a fixed point. Untouched documents are never rewritten. | [spikes/s5-remark/RESULT.md](../spikes/s5-remark/RESULT.md) |
| S6 | Does a cold install work (`better-sqlite3` native build, Chromium download)? | Fresh clone + empty npm cache on Windows 11, Node 24.19, npm 11.17: `npm install` 78 s, web build 4 s, server boots, `/api/health` ok with 3 docs, sample bytes unchanged. `better-sqlite3` 13 loads from its prebuilt binary; npm 11's `allowScripts` gate (it skips unlisted install scripts, eg esbuild's) does not affect anything. `npm start` needs no Chromium in phases 0-2. | **Pass**: keep `better-sqlite3`. Not covered: a separate clean Windows user and the Docker image (repeat in phase 8, when Chromium becomes a start-time dependency). | below |

### S6: cold install

Script: clone the branch into `%LOCALAPPDATA%\Temp\snapdoc-s6`, `npm install --cache <empty dir>`, `npm run build`, start the server on a spare port, hit `/api/health` and `/`, compare a seeded `document.md` hash with the sample. Run on commit `63ddb48`.

## Stack decisions taken during phases 0-2

| Decision | Why |
| --- | --- |
| `better-sqlite3` 13 (not `node:sqlite`) | Ships a prebuilt binary for Node 24 on Windows; loads with no build step and no install script. `node:sqlite` also works (SQLite 3.53) and stays the fallback. |
| TypeScript 7 (native compiler), `moduleResolution: bundler`, packages export TS source | No build step between workspaces; Node runs TS through `tsx`, the web through Vite. Phase 3 imports `@snapdoc/markdown` and `@snapdoc/annotate` from the server unchanged. |
| ProseMirror JSON as the codec's exchange format | The codec runs in Node without an editor or DOM; the print renderer (phase 3) reuses it. |
| Tiptap `image` node is inline | mdast `paragraph > image` maps 1:1, so images round-trip without wrapper rules. |
| Own `code` mark | Tiptap's Code mark excludes all other marks, which would destroy `**bold `code`**` on the first edit. |
| Vitest browser mode (Playwright Chromium) for parity | Konva and `compose()` must run on the same canvas engine for a 0-pixel comparison; Node goldens use `@napi-rs/canvas` with Inter registered from `@fontsource/inter` so text is host-independent. |
| Mosaic averages original pixels per cell, block floor `max(12, round(min(W,H)/100))` | Coarse enough not to be reversible; never samples annotations, so it cannot be undone by removing a shape. Malformed blur items draw as solid boxes (redaction fails closed). |
| Save protocol: `If-Match` revisions, rejected text stored as a `conflict` version | Two tabs never lose text; a lost response followed by a retry of the same text is accepted, not reported as a conflict. |
