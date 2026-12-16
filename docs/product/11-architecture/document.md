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

1. **Collect context ([`apps/web/src/editor/ai/writingContext.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/editor/ai/writingContext.ts#L127-L195)).** The browser reads live editor state, including unsaved text. **Write here** collects bounded nearby prose; **Summarise document** collects the full eligible prose or refuses if it exceeds the summary budget. Both omit screenshots, OCR text, annotations, process maps, code blocks, inline code, tables, and link URLs.
2. **POST `/api/ai/run` ([`apps/server/src/routes/ai.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/routes/ai.ts#L91-L158)).** The client posts the JSON payload with the custom `X-Snapdoc-AI: 1` header and reads a `text/event-stream` response.
3. **Check guard and limit ([`ai-guard.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/routes/ai-guard.ts#L74-L82), [`services/ai.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/ai.ts#L123-L312)).** `aiGuard` verifies a loopback client, local `Host`, same-origin `Origin`, and the AI header. `runAi` parses the request with `@snapdoc/contracts`, checks the input budget, checks `port.status().available`, and acquires a slot from [`AiLimiter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/ai-limiter.ts#L23-L97) (default 2 running, 2 queued).
4. **Run `AiPort` ([`adapters/ai-claude-cli.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-claude-cli.ts#L359-L632) or [`ai-fake.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-fake.ts#L264-L351)).** The service builds the server-owned system prompt ([`services/ai-prompts.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/ai-prompts.ts#L107)) and streams the untrusted user payload as JSON on standard input. `ClaudeCliAdapter` spawns `claude -p` in an empty temp directory with `--tools ""` and stripped API-key env vars; `FakeAiAdapter` matches recorded demo prompts locally.
5. **Validate reply ([`packages/markdown/src/writing.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/writing.ts#L9-L45)).** Provisional deltas stream to the card, and the final answer is checked server-side before a `result` event is sent.
6. **Review card ([`apps/web/src/editor/ai/insertion.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/editor/ai/insertion.ts#L86-L98)).** The browser checks the final draft against the ProseMirror schema, runs a Markdown round-trip check in a web worker, and verifies the document did not change underneath.
7. **Accept ([`apps/web/src/sync/`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/sync)).** Clicking **Accept** applies one undoable editor transaction. The normal autosave loop sends [`PUT /api/docs/:id`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/routes/docs.ts#L39-L57) with the base revision. Equal bytes are a no-op; if another tab saved first, [`services/docs.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/docs.ts#L142-L206) stores the rejected draft as a `conflict` version and returns HTTP 409.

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

1. **Freeze version ([`apps/server/src/routes/exports.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/routes/exports.ts#L34-L40), [`services/export.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/export.ts#L211-L221)).** `POST /api/exports` calls `requestExport`, which commits an immutable `export` version in SQLite containing the Markdown blob hash and every referenced image's hash and edit-layer hash. It freezes the printed metadata (title, owner, revision, UTC date) and computes a SHA-256 cache key from the manifest, renderer version, print options, and metadata.
2. **Cache check and queue ([`services/export-queue.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/export-queue.ts#L65-L213)).** If a finished PDF already exists for that cache key, [`ExportQueue.enqueue`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/export-queue.ts#L120-L148) records a cached `done` job and returns HTTP 202 at once. If an identical job is already queued or rendering, it joins that job. Otherwise it inserts a `queued` job into SQLite and claims it when one of the render slots (default 3) is free.
3. **Render in worker ([`adapters/worker-renderer.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/worker-renderer.ts#L32-L123), [`playwright-renderer.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/playwright-renderer.ts#L204-L289)).** `WorkerRenderer` reads original image bytes and transfers them to a Node worker thread so Chromium never blocks the Fastify event loop. Inside the worker, `PlaywrightRenderer` verifies every image's SHA-256, flattens edit layers with [`@snapdoc/annotate`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src/compose.ts#L101), renders print HTML with [`@snapdoc/markdown/print`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/print/index.ts#L167) (keeping `snapdoc-flow` maps as vector SVG), and prints via Playwright.
4. **Post-process and store ([`pdf/postprocess.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/pdf/postprocess.ts#L280-L380), [`adapters/fs-export-files.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/fs-export-files.ts#L9-L48)).** The post-processor normalizes PDF creation/mod dates, Skia tag-tree IDs, and outline bookmark titles so identical inputs produce byte-identical PDFs. `FsExportFiles` writes `<cacheKey>.pdf` atomically via temp file + rename.
5. **Notify tray and download ([`routes/events.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/routes/events.ts#L11-L14), [`routes/exports.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/routes/exports.ts#L49-L58)).** `ExportQueue` publishes job updates through `EventStream` to `/api/events` (SSE). The browser's **Exports** tray shows **Ready** and downloads `/api/exports/:id/pdf` using the frozen version's heading as the filename.

## Ports and adapters

Both traces share one rule: services in [`apps/server/src/services/`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services) only talk to interfaces defined in [`apps/server/src/ports.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts). The composition root ([`apps/server/src/app.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L158)) wires production adapters at startup and accepts overrides through [`BuildAppOptions`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L42-L74) for tests.

| Trace step | Port (`ports.ts`) | Production adapter | Test / demo replacement |
| --- | --- | --- | --- |
| Run AI model | [`AiPort`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L405-L416) | [`ClaudeCliAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-claude-cli.ts#L359) | [`FakeAiAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-fake.ts#L264), [`NoneAiAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-none.ts#L5) |
| Read & write guides | [`DocFiles`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L114), [`ImageFiles`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L137) | [`FsDocFiles`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/fs-doc-files.ts#L10), [`FsImageFiles`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/fs-image-files.ts#L10) | Temp directory per test |
| Track revisions & versions | [`MetaRepo`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L83), [`VersionStore`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L50) | [`SqliteRepo`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/sqlite-repo.ts#L4), [`SqliteVersionStore`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/sqlite-version-store.ts#L9) | Temp SQLite DB |
| Persist export jobs | [`JobStore`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L259) | [`SqliteJobStore`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/sqlite-job-store.ts#L49) | [`MemoryJobStore`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test/fakes/index.ts#L43) |
| Render PDF | [`Renderer`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L218) | [`WorkerRenderer`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/worker-renderer.ts#L32) | [`FakeRenderer`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test/fakes/index.ts#L191) |
| Store finished PDFs | [`ExportFiles`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L294-L301) | [`FsExportFiles`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/fs-export-files.ts#L9) | [`MemoryExportFiles`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test/fakes/index.ts#L156) |
| Push job updates | [`EventStream`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L309) | [`MemoryEventStream`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/memory-event-stream.ts#L4) | [`MemoryEventStream`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/memory-event-stream.ts#L4) |
| Scan screenshots (OCR) | [`OcrPort`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L447-L453) | [`TesseractOcrAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ocr-tesseract.ts#L53) | [`FakeOcrAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ocr-fake.ts#L38), [`NoneOcrAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ocr-none.ts#L4) |

Because `ExportQueue` and `runAi` never import SQLite, `node:fs`, Playwright, or `child_process` directly, unit tests exercise retries, cache keys, timeouts, backpressure, and conflict handling in milliseconds without spawning a browser or CLI.

## Packages

| Package | Responsibility |
| --- | --- |
| [`apps/web`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web) | React SPA: Tiptap editor, AI review card, Konva screenshot editor, process-map canvas, History drawer, Exports tray |
| [`apps/server`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server) | Fastify routes, domain services, SQLite/FS/Playwright/Claude/Tesseract adapters, print worker |
| [`packages/contracts`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/contracts) | Shared Zod schemas, API paths, and AI/export limits |
| [`packages/markdown`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown) | `mdast` <-> ProseMirror codec, writing validator, and print HTML builder |
| [`packages/annotate`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate) | Edit-layer schema, pluggable tool registry, and shared canvas `compose()` |
| [`packages/flow`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/flow) | `snapdoc-flow` schema, parser, canonical serializer, layout, and SVG scene |
