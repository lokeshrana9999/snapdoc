# Major technical decisions

This document covers the eleven decisions that shape snapdoc most: what was chosen, what else was on the table, why, and what it costs. It is written for a reader who did not see the plan. Numbers come from the spikes (S1 to S6, under `spikes/`), `docs/DECISIONS.md` and `docs/ARCHITECTURE-REVIEW.md`, or from a code path named beside them.

## Summary

| # | Decision | In one line |
| --- | --- | --- |
| 1 | Tiptap with our own markdown codec | The editor and the PDF parse markdown the same way, and the samples round-trip byte for byte (S5). |
| 2 | Image edits as a JSON layer | Originals are never changed; one draw function per tool serves the editor and the PDF (S3). |
| 3 | Playwright PDF in a worker, behind a queue | Chromium renders off the event loop; identical requests share one job and one cached file. |
| 4 | Deterministic PDF bytes | Dates pinned and tag-tree ids ranked in document order, so equal input gives equal bytes (S1). |
| 5 | Content-addressed versions | One hash names a document state; history, export and cache all use it. |
| 6 | `AiPort` with the local `claude` CLI | No API keys, isolation checked on every run, and text is applied only on Accept. |
| 7 | Local OCR for redaction | Boxes and kinds leave the server, never the recognised text (S4). |
| 8 | Fenced-JSON `snapdoc-flow` | A process map is one validated JSON object inside a markdown fence. |
| 9 | SQLite plus markdown files on disk | A document stays a plain folder; metadata, versions and jobs live in SQLite. |
| 10 | Frozen export metadata | The title block and footer of a PDF are fixed when the export is accepted. |
| 11 | Ports and adapters on the server | Services depend on interfaces, so the renderer, AI and OCR can be swapped or faked. |

## 1. Tiptap with a byte-identical markdown round trip

**Decision.** The editor is Tiptap (ProseMirror). Markdown is converted by our own codec in `packages/markdown`, built on `unified` and `remark-gfm`: markdown to mdast to ProseMirror JSON and back. Spike S5 showed that all 3 samples and 44 fixtures survive that trip byte for byte (`docs/DECISIONS.md`).

**Alternatives considered.** The official `@tiptap/markdown` package, which `docs/DECISIONS.md` and the plan record as Beta and as using a different parser from the PDF path. Plain `remark-stringify` with default options, which changed 13, 17 and 11 lines of the three samples (`spikes/s5-remark/RESULT.md`).

**Why.** The markdown is the source of truth and may be edited by hand, so opening a document must not rewrite it. One codec for the editor and the print renderer means they cannot disagree about cases such as a split ordered list. Custom `table`, `list`, `break`, `link` and `text` handlers removed the last differences.

**Tradeoff.** More code to own. Constructs the codec spells differently (setext headings, `_em_`, `***` rules, indented code) are normalised once, on the first real edit, then stay stable. An untouched document is never rewritten. Parsing is slow on very large input (about 7 s for 950 KiB), so the codec is never called per keystroke.

## 2. Non-destructive image edits as a JSON layer

**Decision.** Each edited image has an edit layer: a JSON object with the original's sha256 and size, an optional crop, and a list of items (rectangle, arrow, text, blur, step, spotlight). The original file is never modified. Every tool has exactly one `draw()` function. Konva (the interaction library) calls it from `sceneFunc`, and the compositor `compose()` calls it directly, in the editor and in the PDF export.

**Alternatives considered.** Baking edits into the pixels, which is destructive. A second renderer for export that has to be checked against the editor. Vector annotations in the PDF, which the plan rejected because the original pixels would stay under a blur.

**Why.** There is no second renderer to drift. Spike S3 measured 0 differing pixels between the Konva stage and `compose()`, at scales 1 and 0.37, cropped and full, and at devicePixelRatio 2 (`spikes/s3-konva/RESULT.md`). Layers are small JSON, stored by hash, and unknown item types are kept on save, so an older build cannot destroy a newer layer.

**Tradeoff.** The PDF is flattened on purpose: it embeds one composited raster per edited image, so a blurred IBAN is not in the file. Annotation text is therefore raster in the PDF. Blur is a coarse mosaic built from original pixels, and a malformed blur item draws as a solid box (fail closed). Export refuses a layer whose source sha256 no longer matches the original.

## 3. Playwright PDF in a worker, with an export queue, dedupe and cache

**Decision.** Chromium prints the PDF through Playwright inside a worker thread (`apps/server/src/adapters/worker-renderer.ts`), so print HTML, large protocol messages and hashing never block the server's event loop. Exports go through a persisted job queue (`apps/server/src/services/export-queue.ts`): 3 render slots, a 60 s deadline per attempt, 3 attempts with backoff, a 429 beyond 200 queued jobs, and jobs left rendering by a dead process are requeued on boot. One SSE stream per tab reports job changes.

**Alternatives considered.** `pdf-lib` (last release 2021, rewrites the whole file, tag-tree handling unproven). Compositing images in Node: S1 timed about 620 ms for a 3840x2160 image against a median of 183 ms in the page (`spikes/pdf/RESULT-S1.md`). A fresh browser per export, which costs about 480 ms to launch and close.

**Why.** Chromium is the only engine with real table, code and font fidelity. It embeds the 4K sample at 3840x2160, pixel-exact, and an unedited JPEG as the original bytes (S1). The cache key is `sha256(manifest + renderer version + options + metadata)`: re-exporting an unchanged document is a cache hit, and a request for a key already queued or rendering returns the existing job.

**Tradeoff.** A Chromium download of about 250 MB (plan, section 3) and one Chromium shared by all jobs. Output is deterministic per pinned Playwright version and operating system, so the renderer version is in the key. Tall figures are capped at 230 mm: S2 showed 250 mm cannot sit under a heading, and 230 mm gave 0 orphan headings in 40 test documents (`spikes/pdf/RESULT-S2.md`).

## 4. Deterministic PDF bytes

**Decision.** After Chromium writes the PDF, `apps/server/src/pdf/postprocess.ts` patches fixed-width fields in place, so no xref offset moves. It pins `/CreationDate` and `/ModDate` to the export version's timestamp, and renumbers the tag-tree ids `(nodeNNNNNNNN)`. Since the latest fix those ids are ranked in the document order of the structure tree, not by their original numbers.

**Alternatives considered.** Comparing rasters and text only. A new browser process per export. A warm-up page in each process (S1's second belt). Re-serialising the PDF with a library.

**Why.** S1 found that two exports differed in the two dates and, when the browser had printed before, in 47 single-byte ids. After patching, three exports from two browser states were byte-identical and reopened in pdfjs (`spikes/pdf/RESULT-S1.md`). Later, holding asset responses showed that Skia numbers ids by accessibility-node creation order, which follows load timing: 8 of 18 renders differed because two table headers could swap ids. Ranking by structure-tree order fixed it (`plans/phase75/progress-determinism.md`, commit 6b7d0a6), and `PRINT_PIPELINE_VERSION` 5 retired old cached PDFs.

**Tradeoff.** The patch reads a subset of PDF. If a future Chromium adds a field (an XMP stream, a document `/ID`) it can be missed, and the test that three exports have one hash is the tripwire. With no classic xref table the post-step throws rather than guess.

## 5. Content-addressed versions

**Decision.** A document state is named by a manifest hash: the sha256 of the text's sha plus, for every image the print path draws, the original's sha256 and the edit layer's sha (`apps/server/src/services/manifest.ts`). History versions (`auto`, `manual`, `restore`, `import`, `conflict`) and `export` versions all use it. Identical content reuses the existing version.

**Alternatives considered.** Rendering the live document at export time, as the baseline plan did. A separate identity for history and for export.

**Why.** An export renders a committed version, so typing while it renders is safe by construction and the export shows in history. Reusing the version keeps its timestamp, which is pinned into the PDF, so re-exports stay byte-identical. Restore is one SQLite transaction with the file write last, and Undo restores the "before restore" version (`docs/DECISIONS.md`).

**Tradeoff.** Known gaps (`docs/DECISIONS.md`): a labelled manual version that dedupes onto an unlabelled one keeps no label, and two lossy byte sequences that decode alike share a manifest.

## 6. AiPort with the local claude CLI

**Decision.** Write here, Summarise document, Rewrite, Shorten, Fix grammar, Turn into steps, and process-map Generate and Change map use an `AiPort`. The default adapter runs the user's signed-in `claude -p` with `--tools ''`, `--strict-mcp-config`, `--setting-sources ''` and `--no-session-persistence`. The server owns the system prompt and sends the request text on stdin. A run requires the CLI's `init` event to show an empty tool list and `apiKeySource` of `none` (`apps/server/src/adapters/ai-claude-cli.ts`). The editor applies a checked proposal as ordinary Markdown only after Accept.

**Alternatives considered.** A hosted API with keys, which the original plan rejected (keys, non-deterministic output). A shim for other agents, cut for time. The adapters `fake` (used by every AI test) and `none` (no AI UI, forced by `npm run verify`) sit beside the real one.

**Why.** No keys to store, and a stray key cannot move the user to API billing. AI stays outside the determinism boundary because a suggestion changes the document only after Accept. The port cannot reach documents, versions or exports: it only turns text into text.

**Tradeoff.** Inference sends text to Claude through the user's signed-in CLI and depends on its event shapes. View text exposes the bounded nearby context for Write here or the full eligible prose and outline for a deliberately chosen summary. Images, OCR, annotations, maps, code, tables and link destinations are excluded from those projections. Selection edits send strictly the selected text. The shared writing validator permits only plain paragraphs, H2/H3 and flat lists for block drafts, with plain text for inline insertions and summaries. An invalid proposal stays outside the document.

## 7. Local OCR for redaction, returning boxes and kinds, never text

**Decision.** Smart redaction runs `tesseract.js` on the server in a worker thread, behind an `OcrPort`, using English data from `@tesseract.js-data/eng` with no network access. Pattern matching (email, IBAN, card, tax id, secret, phone) only places boxes. The response schema holds an id, a kind and a box, never the matched text (`packages/contracts/src/index.ts`, `RedactionSuggestionSchema`).

**Alternatives considered.** A browser worker, which would need wasm and language data served through Vite. A 2x upscale before recognition, which S4 found worse. A hosted OCR service, which would send screenshots off the machine.

**Why.** S4 found 3 of 3 targets (IBAN, tax id, key) at native resolution in 2.6 to 2.8 s, with boxes on the right fields. At 2x it found 2 of 3 and took 5.2 s (`spikes/ocr/RESULT.md`). OCR misreads single characters, so the text is only used to find where to draw; accepting a suggestion builds the blur through the blur tool's own `create()`.

**Tradeoff.** English only, and about 2.7 s per 2560x1440 screenshot. Matching leans towards false positives: one costs a click, a miss leaks data. Boxes are padded, and results are cached by the original's sha256.

## 8. The fenced-JSON snapdoc-flow format

**Decision.** A process map is a fenced block with the language `snapdoc-flow`, holding one JSON object: `v`, `nodes` and `edges`. The contract in `packages/flow/src/model.ts` is strict and closed: at most 8 KiB, 12 nodes, 18 edges, labels of 32 and 12 characters, on a grid of 4 columns by 3 rows.

**Alternatives considered.** Mermaid, a line-based grammar, and companion files or a database table (`plans/phase75/neon_prompt.md`).

**Why.** Mermaid places nodes itself, so it cannot keep exact manual coordinates without extra state. A line grammar would need its own escaping, diagnostics and parser. One JSON value is inspectable by a person, by Claude, by the visual editor, by history and on disk, and one `parse`/`validate`/`serialize` module is shared by the editor, the PDF printer and the AI service.

**Tradeoff.** JSON is verbose, other markdown readers show it as code, and the grid limits layout on purpose so every map stays readable on paper. Invalid or future-version blocks stay editable as raw source and print as escaped code, never silently dropped.

## 9. SQLite with markdown files on disk

**Decision.** Each document is a folder: `document.md` plus `images/` with the originals. SQLite (`better-sqlite3`, WAL) holds document rows, content blobs, edit layers, versions and export jobs. Plan section 4 describes the layout.

**Alternatives considered.** Everything in the database. Everything in files. Rewriting image paths to asset ids on import. Node's built-in `node:sqlite` is kept as a fallback.

**Why.** A folder has the same shape as the samples, so import is a copy and any markdown tool can open it. A file edited on disk is noticed when the document is next loaded and recorded as an `import` version (`apps/server/src/services/docs.ts`). Saves use `If-Match` revisions, and a rejected text is stored as a `conflict` version, so two tabs never lose text. S6 measured a cold install on Windows 11 at 78 s, with `better-sqlite3` 13 loading from a prebuilt binary (`docs/DECISIONS.md`).

**Tradeoff.** One process, not horizontally scalable (a stated non-goal). Two stores must agree, so the file write comes last and a failed write rolls the transaction back. S6 did not cover the Docker path.

## 10. Frozen export metadata

**Decision.** The brand line, title, owner, revision and date printed on a PDF (`ExportMeta`) are built by a pure function, `buildExportMeta` in `apps/server/src/services/export.ts`, from the committed version, the configured owner and the document's revision. They are stored with the job when it is accepted and never rewritten. They are also part of the cache key.

**Alternatives considered.** Reading the live document and the wall clock when the job runs. Playwright's `footerTemplate`: the page footer is instead a CSS `@page` margin box using the page's own bundled Inter (`docs/DECISIONS.md`).

**Why.** A job can wait, retry, or run after the user kept typing. Frozen metadata makes the paper match the exported version, and equal inputs print equal paper. No clock is read: the date is the UTC day of the version's timestamp.

**Tradeoff.** Changing the owner or the revision gives a new cache key and a new render. The metadata stays server-side and is not part of the job's HTTP contract. Jobs created before phase 7.5d have none.

## 11. Ports and adapters on the server

**Decision.** The server follows a hexagonal layout: routes parse and map results to HTTP, services hold the use cases, `apps/server/src/ports.ts` declares what they need (`DocFiles`, `MetaRepo`, `ImageFiles`, `Clock`, `Ids`, `Renderer`, `JobStore`, `JobQueue`, `AiPort`, `OcrPort`), adapters implement them, and `app.ts` wires them once.

**Alternatives considered.** Leaving the save rules, edit-layer checks, file access and clock calls inside Fastify handlers, as the code stood at the review (`docs/ARCHITECTURE-REVIEW.md`, findings 1 to 9).

**Why.** The renderer and the queue needed somewhere to plug in that was not a route. Ports give tests a fake renderer, fake AI and fake OCR, and a controllable clock, and domain code stops throwing HTTP errors.

**Tradeoff.** More files and indirection. The review left some work for later: block serialisation still lives in the codec core, and the tool registry is a compile-time list, not a runtime plugin point.
