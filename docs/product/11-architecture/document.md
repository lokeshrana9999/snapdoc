# Architecture

snapdoc is a local web app backed by a Fastify server, local Markdown files, and SQLite. Every request crosses the same boundary: HTTP routes validate input and call services, and services depend on TypeScript interfaces (**ports**) rather than files, databases, browsers, or subprocesses directly.

Two end-to-end traces show how the system works in practice.

## What happens when I click Generate?

Suppose you place your cursor on an empty line, type `Draft a sign-in check`, and click **Generate**.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"n0","kind":"start","label":"Generate","x":100,"y":80},
    {"id":"n1","kind":"step","label":"Collect context","x":300,"y":80},
    {"id":"n2","kind":"step","label":"POST /api/ai/run","x":500,"y":80},
    {"id":"n3","kind":"step","label":"Check guard & limit","x":700,"y":80},
    {"id":"n4","kind":"step","label":"Run AiPort","x":700,"y":240},
    {"id":"n5","kind":"step","label":"Validate reply","x":500,"y":240},
    {"id":"n6","kind":"step","label":"Review card","x":300,"y":240},
    {"id":"n7","kind":"end","label":"Accept","x":100,"y":240}
  ],
  "edges": [
    {"from":"n0","to":"n1"},
    {"from":"n1","to":"n2"},
    {"from":"n2","to":"n3"},
    {"from":"n3","to":"n4"},
    {"from":"n4","to":"n5"},
    {"from":"n5","to":"n6"},
    {"from":"n6","to":"n7"}
  ]
}
```

1. **Collect context (`apps/web/src/editor/ai/writingContext.ts`).** The browser reads live editor state, including unsaved text. **Write here** collects bounded nearby prose; **Summarise document** collects the full eligible prose or refuses if it exceeds the summary budget. Both omit screenshots, OCR text, annotations, process maps, code blocks, inline code, tables, and link URLs.
2. **POST `/api/ai/run` (`apps/server/src/routes/ai.ts`).** The client posts the JSON payload with the custom `X-Snapdoc-AI: 1` header and reads a `text/event-stream` response.
3. **Check guard and limit (`ai-guard.ts`, `services/ai.ts`).** `aiGuard` verifies a loopback client, local `Host`, same-origin `Origin`, and the AI header. `runAi` parses the request with `@snapdoc/contracts`, checks the input budget, checks `port.status().available`, and acquires a slot from `AiLimiter` (default 2 running, 2 queued).
4. **Run `AiPort` (`adapters/ai-claude-cli.ts` or `ai-fake.ts`).** The service builds the server-owned system prompt (`services/ai-prompts.ts`) and streams the untrusted user payload as JSON on standard input. `ClaudeCliAdapter` spawns `claude -p` in an empty temp directory with `--tools ""` and stripped API-key env vars; `FakeAiAdapter` matches recorded demo prompts locally.
5. **Validate reply (`packages/markdown/src/writing.ts`).** Provisional deltas stream to the card, and the final answer is checked server-side before a `result` event is sent.
6. **Review card (`apps/web/src/editor/ai/insertion.ts`).** The browser checks the final draft against the ProseMirror schema, runs a Markdown round-trip check in a web worker, and verifies the document did not change underneath.
7. **Accept (`apps/web/src/sync/`).** Clicking **Accept** applies one undoable editor transaction. The normal autosave loop sends `PUT /api/docs/:id` with the base revision. Equal bytes are a no-op; if another tab saved first, `services/docs.ts` stores the rejected draft as a `conflict` version and returns HTTP 409.

Selection edits (`rewrite`, `shorten`, `fix_grammar`, `steps`) and process-map edits (`flowGenerate`, `flowChange`) share the same `/api/ai/run` route, guard, limiter, and `AiPort`, each with its own prompt and output validator.

## What happens when I press Export?

Click **Export PDF** and keep typing. The export freezes the document as it stood at that click; later edits belong to the next export.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"n0","kind":"start","label":"Export PDF","x":100,"y":80},
    {"id":"n1","kind":"step","label":"Freeze version","x":300,"y":80},
    {"id":"n2","kind":"decision","label":"Cached?","x":500,"y":80},
    {"id":"n3","kind":"end","label":"Download","x":700,"y":80},
    {"id":"n4","kind":"step","label":"Queue job","x":500,"y":240},
    {"id":"n5","kind":"step","label":"Render in worker","x":500,"y":400},
    {"id":"n6","kind":"step","label":"Store PDF","x":700,"y":400},
    {"id":"n7","kind":"step","label":"Notify tray","x":700,"y":240}
  ],
  "edges": [
    {"from":"n0","to":"n1"},
    {"from":"n1","to":"n2"},
    {"from":"n2","to":"n3","label":"Yes"},
    {"from":"n2","to":"n4","label":"No"},
    {"from":"n4","to":"n5"},
    {"from":"n5","to":"n6"},
    {"from":"n6","to":"n7"},
    {"from":"n7","to":"n3"}
  ]
}
```

1. **Freeze version (`apps/server/src/routes/exports.ts`, `services/export.ts`).** `POST /api/exports` calls `requestExport`, which commits an immutable `export` version in SQLite containing the Markdown blob hash and every referenced image's hash and edit-layer hash. It freezes the printed metadata (title, owner, revision, UTC date) and computes a SHA-256 cache key from the manifest, renderer version, print options, and metadata.
2. **Cache check and queue (`services/export-queue.ts`).** If a finished PDF already exists for that cache key, `ExportQueue.enqueue` records a cached `done` job and returns HTTP 202 at once. If an identical job is already queued or rendering, it joins that job. Otherwise it inserts a `queued` job into SQLite and claims it when one of the render slots (default 3) is free.
3. **Render in worker (`adapters/worker-renderer.ts`, `playwright-renderer.ts`).** `WorkerRenderer` reads original image bytes and transfers them to a Node worker thread so Chromium never blocks the Fastify event loop. Inside the worker, `PlaywrightRenderer` verifies every image's SHA-256, flattens edit layers with `@snapdoc/annotate`, renders print HTML with `@snapdoc/markdown/print` (keeping `snapdoc-flow` maps as vector SVG), and prints via Playwright.
4. **Post-process and store (`pdf/postprocess.ts`, `adapters/fs-export-files.ts`).** The post-processor normalizes PDF creation/mod dates, Skia tag-tree IDs, and outline bookmark titles so identical inputs produce byte-identical PDFs. `FsExportFiles` writes `<cacheKey>.pdf` atomically via temp file + rename.
5. **Notify tray and download (`routes/events.ts`, `routes/exports.ts`).** `ExportQueue` publishes job updates through `EventStream` to `/api/events` (SSE). The browser's **Exports** tray shows **Ready** and downloads `/api/exports/:id/pdf` using the frozen version's heading as the filename.

## Ports and adapters

Both traces share one rule: services in `apps/server/src/services/` only talk to interfaces defined in `apps/server/src/ports.ts`. The composition root (`apps/server/src/app.ts`) wires production adapters at startup and accepts overrides through `BuildAppOptions` for tests.

| Trace step | Port (`ports.ts`) | Production adapter | Test / demo replacement |
| --- | --- | --- | --- |
| Run AI model | `AiPort` | `ClaudeCliAdapter` | `FakeAiAdapter`, `NoneAiAdapter` |
| Read & write guides | `DocFiles`, `ImageFiles` | `FsDocFiles`, `FsImageFiles` | Temp directory per test |
| Track revisions & versions | `MetaRepo`, `VersionStore` | `SqliteRepo`, `SqliteVersionStore` | Temp SQLite DB |
| Persist export jobs | `JobStore` | `SqliteJobStore` | `MemoryJobStore` |
| Render PDF | `Renderer` | `WorkerRenderer` | `FakeRenderer` |
| Store finished PDFs | `ExportFiles` | `FsExportFiles` | `MemoryExportFiles` |
| Push job updates | `EventStream` | `MemoryEventStream` | `MemoryEventStream` |
| Scan screenshots (OCR) | `OcrPort` | `TesseractOcrAdapter` | `FakeOcrAdapter`, `NoneOcrAdapter` |

Because `ExportQueue` and `runAi` never import SQLite, `node:fs`, Playwright, or `child_process` directly, unit tests exercise retries, cache keys, timeouts, backpressure, and conflict handling in milliseconds without spawning a browser or CLI.

## Packages

| Package | Responsibility |
| --- | --- |
| `apps/web` | React SPA: Tiptap editor, AI review card, Konva screenshot editor, process-map canvas, History drawer, Exports tray |
| `apps/server` | Fastify routes, domain services, SQLite/FS/Playwright/Claude/Tesseract adapters, print worker |
| `packages/contracts` | Shared Zod schemas, API paths, and AI/export limits |
| `packages/markdown` | `mdast` <-> ProseMirror codec, writing validator, and print HTML builder |
| `packages/annotate` | Edit-layer schema, pluggable tool registry, and shared canvas `compose()` |
| `packages/flow` | `snapdoc-flow` schema, parser, canonical serializer, layout, and SVG scene |
