# Phases 0-2: work breakdown

Phases 0, 1 and 2 of [phases.md](phases.md) (issues #1, #2, #3) split into eight units with disjoint file ownership. Units in one batch run in parallel (one Sonnet agent each); a separate Sonnet reviewer checks each unit against its done-check; Opus integrates and verifies.

```
batch 0 (Opus, by hand)      contracts, defineTool, defineBlock, scaffold, deps installed
          |
batch 1 (parallel)   U1 server   U2 codec   U3 annotate core   U4 PDF spikes   U5 OCR spike   U7 sync
          |               \          |            |
batch 2 (parallel)         \--- U6 editor ---+    U8 annotate UI
          |
batch 3 (Opus)       integrate, S6 cold install, DECISIONS.md, hand test on sample 03, PR
```

## Rules for every unit

- Write only the files you own. Read anything.
- Do not run `npm install` in the repo root or any workspace: every dependency below is already installed. If you truly need another one, stop and say so in your final message. Spike folders (`spikes/pdf`, `spikes/ocr`) are standalone npm projects outside the workspaces and may install their own deps.
- Do not edit `packages/contracts`, `packages/annotate/src/define.ts` or `packages/markdown/src/define.ts`. If an interface is wrong, say so in your final message; the owner (Opus) changes it.
- Append progress to `plans/phases-0-2-progress.md` after each step, with a single shell append so parallel units do not clobber each other: `echo "- [U2] <time> <what>" >> plans/phases-0-2-progress.md`.
- Commit nothing; Opus commits each unit after review.
- TypeScript strict; `npx tsc -p <your workspace>` must pass.
- Windows host: Git Bash or PowerShell 5.1; `python`, never `python3`; no heredocs over 20 lines (write a file instead).

## Fixed decisions (batch 0)

| Topic | Decision |
| --- | --- |
| Workspaces | `@snapdoc/{contracts,markdown,annotate,web,server}`; packages export TS source (`exports: ./src/index.ts`); Node runs it through `tsx`, the web through Vite |
| Ports | server `PORT` default 3000; Vite dev 5173 proxies `/api` |
| Data | `DATA_DIR` default `<repo>/data`; `data/docs/<docId>/document.md`, `data/docs/<docId>/images/<name>`, `data/app.db` |
| Doc id | sample folder name, eg `03-checkout-visual-audit` |
| Images in markdown | `![alt](./images/<name>)`, never rewritten; uploads get `<sha256[0:16]>.<ext>` |
| Save | `PUT /api/docs/:id` with `If-Match: "<rev>"`; equal bytes -> no write, no rev bump; stale rev -> rejected body stored as a `conflict` version, `409 SaveConflict` |
| Edits | one `EditLayer` (schema 1, native px) per image, stored as a blob keyed by sha256 in SQLite; originals never touched |
| Unknown edit items | kept in the array, skipped by compose and Konva, saved back unchanged |
| Codec exchange format | ProseMirror JSON (`PMNode`), not model instances, so it runs in Node |
| Images in PM | Tiptap `image` node configured `inline: true`, inside paragraphs, so mdast `paragraph > image` maps 1:1 |
| Mosaic blur | each cell filled with the average of the ORIGINAL pixels in that cell (from `env.source`), cells anchored at the box origin, `block` floored at `max(12, round(min(W,H)/100))` native px |
| Parity test env | Vitest browser mode (Playwright Chromium) so Konva and compose() use the same canvas engine; golden tests in Node with `@napi-rs/canvas` |

Contracts: [packages/contracts/src/index.ts](../packages/contracts/src/index.ts). Tool registry: [packages/annotate/src/define.ts](../packages/annotate/src/define.ts). Block registry: [packages/markdown/src/define.ts](../packages/markdown/src/define.ts). Web API client: [apps/web/src/api.ts](../apps/web/src/api.ts).

## Batch 1

### U1 server (`apps/server/**`)

Fastify 5 + better-sqlite3 (WAL) + files on disk.

- `src/index.ts` boots: open db, migrate, seed, listen on `PORT`. Serves `apps/web/dist` statically with SPA fallback when it exists.
- `src/app.ts` exports `buildApp({ dataDir, seedDir, webDist? })` returning a Fastify instance (tests use `inject`).
- `src/store/db.ts` schema: `docs(id, title, rev, md_sha, updated_at)`, `blobs(sha PK, kind, content)`, `image_edits(doc_id, image_name, layer_sha, updated_at, PK(doc_id,image_name))`, `versions(id, doc_id, parent_id, kind, label, manifest_sha, md_sha, edits_json, stats_json, created_at)` (only `conflict` rows written now; phase 5 uses the rest).
- `src/store/files.ts`: atomic write (temp + rename), sha256 helpers, image size via `image-size`.
- `src/seed.ts`: on boot, for every folder in `assignment/samples/` with no `data/docs/<id>`, copy it byte for byte and insert a docs row (rev 1). Also: a docs folder whose file sha differs from `md_sha` (hand edit) is picked up as rev+1, not overwritten.
- Routes per the contracts: health, list docs, get doc (ETag), put doc (If-Match required, 428 if missing), list images, upload image (raw body, mime allow-list, size cap, content-addressed name, 201/200), get image (immutable cache headers, correct content type), get/put/delete edit (validates with `EditLayerSchema`, 422 when `source.sha256` differs from the original's sha).
- Errors use `ApiError` shape; ids and names validated with `DocIdSchema` / `ImageNameSchema` (no path traversal).

Done-check: `npm run test -w @snapdoc/server` green with tests for seed idempotence (second boot changes nothing, sample bytes identical), save with equal bytes is a no-op, stale If-Match returns 409 and stores a conflict version, upload dedupe, path traversal rejected, edit layer round trip preserving an unknown item type and unknown fields, 422 on sha mismatch. `npx tsc -p apps/server` clean.

### U2 markdown codec (`packages/markdown/**` except `src/define.ts`; `spikes/s5-remark/**`)

- Spike S5 first: parse + stringify the 3 samples with tuned `remark-stringify` options, byte diff; record in `spikes/s5-remark/RESULT.md` (options used, any irreducible diffs, decision).
- `src/parse.ts` (`parseMarkdown`, `stringifyMarkdown`, the shared options), `src/codec.ts` (registry-driven `markdownToPM`, `pmToMarkdown`, mark nesting rebuild), `src/blocks/*.ts` one file per node, `src/marks/*.ts` one file per mark, `src/blocks/index.ts`, `src/marks/index.ts`, `src/index.ts` exports per the comment there plus `extensions`.
- Blocks: doc/paragraph/text, heading (1-6), blockquote, bulletList, orderedList (`start` attr), listItem, taskList/taskItem (`checked`), codeBlock (`language`), horizontalRule, hardBreak, image (inline: src, alt, title), table/tableRow/tableHeader/tableCell (column `align` kept), and a `rawMarkdown` fallback block that stores the exact source slice of any mdast node with no block (html, footnotes, definitions...) so nothing is lost. Marks: bold, italic, strike, code, link.
- Lists: keep `spread` (tight/loose) so stringify reproduces blank lines; keep the bullet/ordered markers needed for byte equality.
- `extensions` = Tiptap extensions from all blocks and marks (StarterKit parts configured to match, Table kit, TaskList/TaskItem, Image inline). Must import cleanly in Node.
- Tests (`test/`): the 3 samples `md -> PM -> md` byte-identical (or, if S5 proves impossible for a construct, a documented fixed point after one normalisation plus a test that untouched docs are never re-serialised by the editor contract); 40 fixtures in `test/fixtures/*.md` (nested lists, `start`, aligned tables, tasks, backticks in code, hard breaks, escapes, links with titles, images inline and alone, html, emphasis nesting); a schema test that every produced PM JSON is valid against `getSchema(extensions)` (`Node.fromJSON` + `check()`).

Done-check: `npm run test:roundtrip` green on 3 samples + 40 fixtures; `npx tsc -p packages/markdown` clean; S5 result written.

### U3 annotate core (`packages/annotate/**` except `src/define.ts`; `spikes/s3-konva/**`)

- `src/tools/{rect,ellipse,arrow,text,blur}.ts` each a `defineTool`; `src/tools/index.ts` the list; `src/registry.ts` (`tools`, `getTool(type)`, `isKnown`); `src/compose.ts`; `src/layer.ts` (helpers: `emptyLayer(source)`, `clampCrop`, `defaultsForImage(width)` with stroke = width/400, font = width/50); `src/index.ts`.
- `compose({ image, source, layer, scale = 1, applyCrop = true, createCanvas, fontFamily })` -> canvas. Transparent canvas, `drawImage(image)` at native size under `scale`, then every known item via its tool's `draw()`; unknown types skipped. Output size `round(crop.w*scale) x round(crop.h*scale)` (or full image). Also export `drawItems(ctx, layer, env)` used by both compose and Konva.
- Text: explicit line breaks only, no auto-wrap; optional `plate` background.
- Blur: modes `mosaic` and `solid`; see the mosaic rule in fixed decisions; never samples annotations.
- `src/konva.ts` (entry `@snapdoc/annotate/konva`): `createItemShape(item, env)` returning a `Konva.Shape` whose `sceneFunc` calls the tool's `draw()` on the native context and whose `hitFunc` fills the tool's `bounds()`; plus helpers to apply transformer results back through `resize`/`setPoints`/`translate`.
- Spike S3 (timebox 45 min) in `spikes/s3-konva/`: shared draw via sceneFunc + Transformer + text edit; result in `spikes/s3-konva/RESULT.md`. Fallback if it fights: plain canvas with own handles.
- Tests: `test/compositor.test.ts` (Node, `@napi-rs/canvas`): golden PNG per tool at scale 1 and 0.5 (`test/golden/*.png`, generated on first run with `UPDATE_GOLDEN=1`, compared with pixelmatch, 0 differing px); crop then reset returns the original pixels exactly; transparent source keeps corner alpha 0 after edits; unknown item types survive parse -> modify -> serialise and are skipped by compose; mosaic region has at most `ceil(w/block) * ceil(h/block)` distinct colours. `test/parity.browser.test.ts` (Vitest browser mode, Playwright Chromium, headless): for a layer with every tool on a real sample image, Konva stage export vs compose() at scales 1 and 0.37 differ by 0 px. `vitest.config.ts` with projects `compositor` (node) and `parity` (browser). Install Chromium for Playwright if missing (`npx playwright install chromium`).

Done-check: `npm run test:compositor` (both projects) green; `npx tsc -p packages/annotate` clean; S3 result written.

### U4 PDF spikes S1 + S2 (`spikes/pdf/**`)

Standalone npm project (own package.json; may install playwright, pdfjs-dist). Research only, throwaway.

- S1: render sample 02 (simple HTML from its markdown, any converter) to PDF twice 2 s apart with `tagged` and `outline` on; byte-diff and list differing ranges; patch `/CreationDate` and `/ModDate` in place to a fixed timestamp, reopen with pdfjs-dist; extract the 4K image and report its pixel size; time and memory to composite a 3840x2160 PNG in a page.
- S2: generate 40 torture HTML docs pushing a heading then a figure down the page one line at a time; print; a first checker reading the PDF (pdfjs text positions per page) for orphan headings (heading whose next block starts on a later page) and clipped tall figures; try `break-after: avoid` first, then the wrapper fallback.
- Write `spikes/pdf/RESULT-S1.md` and `spikes/pdf/RESULT-S2.md`: what ran, numbers, pass/fail, fallback taken.

Done-check: both RESULT files exist with measured numbers and a clear decision.

### U5 OCR spike S4 (`spikes/ocr/**`)

Standalone npm project. `tesseract.js` with English data from the `@tesseract.js-data/eng` package (no network at run time). On `assignment/samples/03-checkout-visual-audit/images/billing-redaction-screen.png`: find the IBAN (`DE89 3704...`), PAN (`AABCN4821K`) and ERP webhook key (`erp_secret_...`) with bounding boxes; time it (worker init separate from recognise). If < 3/3 or > 8 s, retry with 2x upscale. Write `spikes/ocr/RESULT.md`.

Done-check: RESULT.md with targets found, boxes, timings, decision (P1.2 ships or is cut).

### U7 sync (`apps/web/src/sync/**`)

Crash-safe save loop, independent of the editor. Uses `apps/web/src/api.ts` (read-only for you).

- `drafts.ts`: IndexedDB via `idb-keyval`: `Draft = { docId, baseRev, markdown, savedAt }`; `putDraft`, `getDraft`, `clearDraft`.
- `docSync.ts`: `createDocSync({ docId, initial: DocDetail, onConflict })` -> `{ change(markdown), flush({ keepalive }), dispose(), getState(), subscribe(fn) }`. `change()` writes the draft immediately and schedules a PUT (debounce 400 ms, max wait 2 s). One request in flight; later changes coalesce. Retries with backoff on network errors (state `offline`), keeps the draft until the server acknowledges the exact text. On 409 calls `onConflict(conflict, mine)` and pauses until `resolve('mine' | 'theirs')`.
- `loadDoc.ts`: `loadDocWithDraft(docId)` -> `{ doc, markdown, source: 'server' | 'draft', staleDraft?: Draft }`: a draft with `baseRev === doc.rev` and different text wins (and is saved next); a draft with an older `baseRev` is returned as `staleDraft` for the UI to offer, never silently applied.
- `lifecycle.ts`: `pagehide` and `visibilitychange=hidden` call `flush({ keepalive: true })` (falls back to non-keepalive above 60 KiB; the IDB draft is the safety net).
- `useSaveState.ts`: React hook returning `'saved' | 'saving' | 'unsaved' | 'offline' | 'conflict'` plus last-saved time; `SaveIndicator.tsx` small component.
- `index.ts` exports the above.
- Tests (`apps/web/src/sync/*.test.ts`, Vitest, `fake-indexeddb/auto`, mocked `fetch`): debounce coalescing, draft written before network, offline retry then success clears draft, 409 path, stale draft not applied, flush uses keepalive.

Done-check: `npm run test -w @snapdoc/web` green; `npx tsc -p apps/web` clean.

## Batch 2

### U6 editor surface (`apps/web/src/App.tsx`, `apps/web/src/editor/**`, `apps/web/src/shell/**`)

- Shell: doc list sidebar (from `listDocs`), route `#/doc/<id>`, title, save indicator from U7.
- `editor/Editor.tsx`: Tiptap v3 `useEditor` with `@snapdoc/markdown` `extensions`; content from `markdownToPM(markdown)`; on each transaction with `docChanged` that is not the initial load, `sync.change(pmToMarkdown(editor.getJSON()))`. Opening a doc never calls `change()` (untouched docs are never rewritten).
- Input rules for headings, lists, task lists, quotes, code fences, links; tables insertable (toolbar or `/table` minimal).
- Image node view (`editor/ImageView.tsx`): resolves `./images/<name>` via `imageUrl`; shows the composite from U8's `<AnnotatedImage>` when an edit layer exists; click opens U8's `<ImageEditor>`.
- Image insert at the cursor by upload button, drag-drop and clipboard paste: `uploadImage` then insert `image` node with `src: ImageInfo.src`.
- Stale-draft banner and conflict banner (keep mine / keep theirs) wired to U7.
- Code blocks: monospace, language label; shiki highlighting only if it is cheap.

Done-check: all 3 samples open; typing `## `, `- `, `1. `, `[ ] `, `> `, ``` ``` ``` works; paste/drop/upload insert an image saved under `./images/`; reload within 500 ms loses nothing; opening and closing a sample leaves `data/docs/<id>/document.md` byte-identical.

### U8 annotate UI (`apps/web/src/annotate/**`)

- `ImageEditor.tsx`: modal with a react-konva stage showing the original (checkerboard behind transparent images), shapes from `@snapdoc/annotate/konva`, Transformer for box tools, endpoint handles for arrows, drag to move; tools rect/ellipse/arrow/text/blur(mosaic|solid)/crop with hotkeys from the registry; inspector for color, stroke, text content, blur mode; delete; undo/redo (Ctrl+Z / Ctrl+Shift+Z, snapshot stack of layers); crop mode with reset; zoom to fit.
- Save: `putEdit` on close and debounced while open; an empty layer (no items, no crop) calls `deleteEdit`. Unknown items kept as is.
- `AnnotatedImage.tsx`: given `docId`, `name`, loads layer + image and renders `compose()` (browser canvas) at display scale, or the plain `<img>` when no layer.
- `store.ts`: Zustand store for the open editor (layer, selection, history).

Done-check: on sample 03 `billing-redaction-screen.png`: draw rect, arrow, text, mosaic blur, crop; close; reload; reopen: all present, move one, reset crop; undo/redo works; `payment-state-diagram.png` stays transparent.

## Batch 3 (Opus)

- Wire U6 + U7 + U8, run all done-checks, fix seams.
- S6: fresh clone into `%LOCALAPPDATA%\Temp\snapdoc-s6` with an empty npm cache, `npm install && npm start`; note npm 11 `allowScripts` behaviour; record.
- Merge spike results into `docs/DECISIONS.md`.
- Hand test on sample 03 in the browser per the task's done list; README update; push branch; PR referencing #1, #2, #3.
