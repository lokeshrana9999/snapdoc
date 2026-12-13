# Architecture

Snapdoc is a local web app backed by a Fastify server, plain Markdown files on disk, and SQLite. It also ships an editable version of this guide inside the app at [docs/product/11-architecture/document.md](product/11-architecture/document.md) ([PDF](pdf/11-architecture.pdf)).

## Package boundaries

| Package | Responsibility | Key entry points |
| --- | --- | --- |
| `apps/web` | React SPA: Tiptap editor, AI review card, Konva screenshot editor, process-map canvas, History drawer, Exports tray | `apps/web/src/editor/Editor.tsx`, `annotate/ImageEditor.tsx`, `sync/docSync.ts` |
| `apps/server` | Fastify HTTP routes, domain services, SQLite/FS/Playwright/Claude/Tesseract adapters, print worker | `apps/server/src/index.ts`, `app.ts`, `ports.ts` |
| `packages/contracts` | Shared Zod API schemas, route builders (`api.*`), and AI/export budgets | `packages/contracts/src/index.ts`, `ai.ts` |
| `packages/markdown` | `mdast` <-> ProseMirror codec, pluggable block/mark registries, AI writing validator, print HTML builder | `packages/markdown/src/codec.ts`, `blocks/index.ts`, `writing.ts`, `print/index.ts` |
| `packages/annotate` | `EditLayer` schema, pluggable tool registry, presets, shared canvas `compose()` | `packages/annotate/src/define.ts`, `tools/index.ts`, `compose.ts` |
| `packages/flow` | `snapdoc-flow` JSON schema, parser, canonical serializer, 4x3 grid layout, SVG scene | `packages/flow/src/model.ts`, `scene.ts` |

Packages export TypeScript source directly (`moduleResolution: bundler`). `apps/server` runs via `tsx` and `apps/web` builds via Vite, so server and browser share the exact same codec, validators, flow layout, and canvas compositor with no build step between workspaces.

## Ports and adapters

Domain services in `apps/server/src/services/` depend only on interfaces in `apps/server/src/ports.ts`. They never import SQLite, `node:fs`, Playwright, Tesseract, or `child_process`. `apps/server/src/app.ts` wires production adapters at startup and accepts overrides through `BuildAppOptions` for tests.

| Port (`apps/server/src/ports.ts`) | Production adapter (`apps/server/src/adapters/`) | Test / demo replacement |
| --- | --- | --- |
| `AiPort` | `ClaudeCliAdapter` (`ai-claude-cli.ts`) | `FakeAiAdapter`, `NoneAiAdapter` |
| `OcrPort` | `TesseractOcrAdapter` (`ocr-tesseract.ts`) | `FakeOcrAdapter`, `NoneOcrAdapter` |
| `DocFiles` | `FsDocFiles` (`fs-doc-files.ts`) | Temp directory per test |
| `ImageFiles` | `FsImageFiles` (`fs-image-files.ts`) | Temp directory per test |
| `MetaRepo` | `SqliteRepo` (`sqlite-repo.ts`) | Temp SQLite DB |
| `VersionStore` | `SqliteVersionStore` (`sqlite-version-store.ts`) | Temp SQLite DB |
| `JobStore` | `SqliteJobStore` (`sqlite-job-store.ts`) | `MemoryJobStore` |
| `Renderer` | `WorkerRenderer` (`worker-renderer.ts` -> `playwright-renderer.ts`) | `FakeRenderer` |
| `ExportFiles` | `FsExportFiles` (`fs-export-files.ts`) | `MemoryExportFiles` |
| `EventStream` | `MemoryEventStream` (`memory-event-stream.ts`) | `MemoryEventStream` |
| `Clock`, `Ids`, `Timers`, `LagMonitor` | `system.ts` | Deterministic test stubs |

## Storage layout (`DATA_DIR`, default `data/`)

```
data/
  docs/<doc-id>/document.md     Plain UTF-8 Markdown (atomic writes)
  docs/<doc-id>/images/<file>   Untouched original screenshots
  app.db                        SQLite: docs, blobs, edits, versions, export jobs
  exports/<cache-key>.pdf       Finished PDFs addressed by 64-hex SHA-256 key
  ocr-cache/<image-sha>.json    Cached local OCR words/boxes per original image
```

On first boot, `apps/server/src/index.ts` seeds `assignment/samples/` (3 samples) and `docs/product/` (4 self-docs) into `<DATA_DIR>/docs/` without overwriting existing folders. External edits to `document.md` on disk are detected on open and recorded as an `import` version.

History versions and PDF exports share one content-addressed manifest format (`services/manifest.ts`): the SHA-256 of the Markdown blob plus every referenced image's original SHA-256 and `EditLayer` SHA-256.

## AI request flow

Writing at the cursor (`write`, `summarize`), selection transforms (`rewrite`, `shorten`, `fix_grammar`, `steps`), and process-map edits (`flowGenerate`, `flowChange`) share one pipeline through `POST /api/ai/run`:

```
+--------------------+
| Collect context    |
+--------------------+
          |
          v
+--------------------+
| Guard & limit?     |--fail--> X 403 / 413 / 429 / 503
+--------------------+
          |
         ok
          |
          v
+--------------------+
| AiPort stream      |
+--------------------+
          |
          v
+--------------------+
| Output valid?      |--bad---> X error event
+--------------------+
          |
         ok
          |
          v
+--------------------+
| Review card        |
+--------------------+
          |
          v
+--------------------+
| Accept (1 undo)    |
+--------------------+
```

1. **Collect context (`apps/web/src/editor/ai/writingContext.ts`).** Reads live editor state (including unsaved text) within strict budgets. Excludes images, OCR text, annotations, process maps, code blocks, inline code, tables, and link URLs. **View text** shows the exact payload before submission.
2. **Guard and limit (`routes/ai-guard.ts`, `services/ai.ts`, `services/ai-limiter.ts`).** `aiGuard` requires loopback peer, local `Host`, `X-Snapdoc-AI: 1`, and same-origin `Origin`. `runAi` validates the body with `@snapdoc/contracts`, checks input caps, verifies `port.status().available`, and acquires a limiter slot (default 2 running, 2 queued).
3. **Stream through `AiPort` (`adapters/ai-claude-cli.ts` or `ai-fake.ts`).** Server-owned prompts (`services/ai-prompts.ts`) go in argv; untrusted user text travels only as JSON on stdin. `ClaudeCliAdapter` runs `claude -p` in an empty scratch directory with `--safe-mode`, `--strict-mcp-config`, `--setting-sources ""`, `--tools ""`, stripped API-key env vars, and aborts if `init` reports any tools or `apiKeySource !== "none"`.
4. **Dual validation (`packages/markdown/src/writing.ts`, `apps/web/src/editor/ai/insertion.ts`).** Streamed `delta` events stay provisional. The server validates the complete answer before emitting `result`; the browser validates ProseMirror schema fit and Markdown round-trip in a web worker before enabling **Accept**.
5. **Accept.** Applies one undoable editor transaction. Unaccepted drafts never enter the document, autosave, version history, or PDF exports.

## Async deterministic PDF export flow

Clicking **Export PDF** freezes the current document state and returns immediately so the writer can keep editing:

```
+--------------------+
| Freeze version     |
+--------------------+
          |
          v
+--------------------+         +--------------------+
| Cache hit?         |--yes--> | Done job (202)     |
+--------------------+         +--------------------+
          |
          no
          |
          v
+--------------------+
| SQLite job queue   |
+--------------------+
          |
          v
+--------------------+
| Worker + Chromium  |
+--------------------+
          |
          v
+--------------------+
| Postprocess & save |
+--------------------+
          |
          v
+--------------------+
| SSE notify tray    |
+--------------------+
```

1. **Freeze version (`routes/exports.ts`, `services/export.ts`).** Commits an immutable `export` version in SQLite, freezes print metadata (title, `SNAPDOC_OWNER`, revision, UTC date), and computes a SHA-256 cache key over the manifest, renderer version, options, and metadata.
2. **Cache and queue (`services/export-queue.ts`).** Cache hits return an already-`done` job (HTTP 202). Duplicate in-flight requests join the active job. Otherwise a `queued` row is inserted in SQLite (survives restart via `requeueRendering`) and claimed by up to `EXPORT_CONCURRENCY` (default 3) concurrent render slots.
3. **Worker render (`adapters/worker-renderer.ts`, `playwright-renderer.ts`).** Original image bytes transfer to a Node worker thread so Chromium never blocks Fastify's event loop. The worker verifies every image's SHA-256 (`verifiedBytes`), composites edit layers with `@snapdoc/annotate`'s `compose()`, renders HTML + vector SVG process maps via `@snapdoc/markdown/print`, and prints A4 PDF via Playwright.
4. **Post-process and store (`pdf/postprocess.ts`, `adapters/fs-export-files.ts`).** Pins `/CreationDate` and `/ModDate`, normalizes Skia tag-tree IDs by rank, rewrites outline bookmark titles from DOM heading text via incremental update, and writes `<cacheKey>.pdf` atomically.
5. **Notify and download (`routes/events.ts`, `routes/exports.ts`).** Job updates stream over `/api/events` (SSE) to the browser's **Exports** tray, which downloads `/api/exports/:id/pdf`.

## HTTP API surface

| Route module (`apps/server/src/routes/`) | Endpoints |
| --- | --- |
| `docs.ts` | `GET/POST /api/docs`, `GET/PUT/DELETE /api/docs/:id`, `POST /api/docs/:id/restore`, `PUT /api/docs/:id/rename` |
| `images.ts` | `GET/POST /api/docs/:id/images`, `GET /api/docs/:id/images/:name`, `POST /api/docs/:id/images/:name/replace` |
| `edits.ts` | `GET/PUT/DELETE /api/docs/:id/images/:name/edit` |
| `versions.ts` | `GET/POST /api/docs/:id/versions`, `GET /api/docs/:id/versions/:vid`, `POST /api/docs/:id/versions/:vid/restore` |
| `redactions.ts` | `POST /api/docs/:id/images/:name/suggest-redactions` (guarded by `sameOriginPost`) |
| `exports.ts` | `POST /api/exports`, `GET /api/exports`, `GET /api/exports/:id`, `GET /api/exports/:id/pdf` |
| `events.ts` | `GET /api/events` (SSE stream of export job updates) |
| `ai.ts` | `GET /api/ai/status`, `POST /api/ai/status/refresh`, `POST /api/ai/run` (guarded by `aiGuard`) |
| `health.ts` | `GET /api/health` |

## Security and privacy boundaries

- **No stored AI keys:** `ClaudeCliAdapter` strips API-key environment variables and refuses to run if the CLI reports an API key source or enabled tools.
- **Local-only AI and OCR:** `/api/ai/*` rejects non-loopback peers, unexpected `Host` headers, and cross-origin POSTs. OCR runs locally in `tesseract.js` with bundled `@tesseract.js-data/eng` data and returns only `{ kind, box }` coordinates, never recognized strings.
- **Fail-closed redaction:** `mask` (`#263638` flat fill) and `blur` (mosaic) snap/fail closed on malformed items and flatten into exported PDFs. Originals remain unedited on disk under `data/docs/<id>/images/`.
- **Conflict-safe saves:** `PUT /api/docs/:id` checks `If-Match` revisions. Identical bytes are a no-op; stale revisions return HTTP 409 and preserve the rejected draft as a `conflict` version in SQLite.
