# Architecture

Snapdoc is a local-first documentation editor with Markdown on disk, a React client, and a Fastify server that owns saving, history, PDF export and the AI and OCR helpers. Optional AI drafting and edits use Claude through the signed-in CLI. This document covers the server's hexagonal layout (services, ports, adapters), the six workspace packages, three request flows (save, export, AI) and where the client plugs in. Two of the flows are drawn as `snapdoc-flow` process maps, the same format the editor uses for diagrams.

## The hexagonal layout

The server has four layers, and each one only knows the one below it.

1. **Routes** (`apps/server/src/routes`) parse a request, call one service and shape the response. They hold no business rules.
2. **Services** (`apps/server/src/services`) are the use cases: `saveDoc`, `requestExport`, `runAi`, version restore, redaction suggestions. They depend on ports only.
3. **Ports** (`apps/server/src/ports.ts`) are TypeScript interfaces for everything with side effects: database, files, time, ids, browser, queue, AI, OCR.
4. **Adapters** (`apps/server/src/adapters`) implement the ports with SQLite, the file system, Playwright, the `claude` CLI and tesseract.

`buildApp` in `apps/server/src/app.ts` is the only place where adapters are chosen and wired. A test passes its own `clock`, `ids`, `renderer`, `ai` or `ocr` through `BuildAppOptions` and nothing else changes.

Routes translate in both directions. A service throws a `DomainError` with a code such as `not_found` or `queue_full` and never sees a status number. `installErrorHandling` in `apps/server/src/http.ts` maps each code to HTTP through one table (`not_found` is 404, `source_mismatch` is 422, `busy` is 429). Routes validate path ids with `parseDocId` and bodies with the zod schemas from `@snapdoc/contracts`. This is the whole save route body after parsing:

```ts
const result = saveDoc(deps, { id, baseRev, markdown: parsed.data.markdown });
if (result.kind === 'conflict') {
  const body: SaveConflict = { error: 'conflict', current: result.current, conflictVersionId: result.conflictVersionId };
  return reply.status(409).header('ETag', etagForRev(result.current.rev)).send(body);
}
const body: SaveDocResponse = { rev: result.rev, updatedAt: result.updatedAt, written: result.kind === 'saved' };
return reply.header('ETag', etagForRev(result.rev)).send(body);
```

### Ports and adapters

Every port has a production adapter. Where tests use something else, the last column says what.

| Port | Production adapter | Test double |
| --- | --- | --- |
| `MetaRepo` | `SqliteRepo` (`sqlite-repo.ts`) | real SQLite in a temp folder |
| `VersionStore` | `SqliteVersionStore` | the same, plus a contract test |
| `DocFiles` | `FsDocFiles` (atomic writes, seeding) | a temp data folder |
| `ImageFiles` | `FsImageFiles` (probe cache by mtime and size) | a temp data folder |
| `Clock`, `Ids` | `systemClock`, `cryptoIds` (`system.ts`) | injected through `BuildAppOptions` |
| `Timers` | `systemTimers` | `ManualTimers` |
| `Renderer` | `WorkerRenderer`, which runs `PlaywrightRenderer` in a worker thread | `FakeRenderer` |
| `JobStore` | `SqliteJobStore` (own connection to the same database file) | `MemoryJobStore` |
| `ExportFiles` | `FsExportFiles` (temp file, then rename) | `MemoryExportFiles` |
| `EventStream` | `MemoryEventStream`, served by `SseHub` | the same class |
| `JobQueue` | `ExportQueue` (a service) | `FakeJobQueue` |
| `AiPort` (stream text replies for writing, transforms and maps) | `ClaudeCliAdapter` | `FakeAiAdapter` (recorded demo and injected test replies), `NoneAiAdapter` |
| `OcrPort` | `TesseractOcrAdapter` | `FakeOcrAdapter`, `NoneOcrAdapter` |

The test doubles for the renderer, queue, job store, files and timers live in `apps/server/test/fakes/index.ts`. The AI and OCR fakes ship in `src/adapters` because the demo mode and every AI test use them. Adapters with real behaviour also have contract tests (`job-store.contract.test.ts`, `export-files.contract.test.ts`, `version-store.contract.test.ts`) so a fake and the real adapter cannot drift apart.

## The packages

The workspaces export TypeScript source directly, so there is no build step between them. Dependencies point inward: `contracts` and `flow` import almost nothing, and the apps import the packages.

| Package | Responsibility |
| --- | --- |
| `packages/contracts` | Shared zod schemas and types for documents, edits, versions, exports, strict AI requests and events, plus the AI writing input budget, `api` path builders and `etagForRev`. |
| `packages/markdown` | The Markdown and ProseMirror JSON codec, block and mark registries, Tiptap extensions, shared validator for AI writing and `toPrintHtml` for PDFs. |
| `packages/annotate` | Edit layers as data: tool registry (one file per tool), `compose()` to draw a layer onto pixels, and an `/konva` subpath for interaction. |
| `packages/flow` | The `snapdoc-flow` format: strict `parse` and `validate`, grid layout, edge routing, an SVG scene tree and edit helpers. No DOM or Node imports. |
| `apps/web` | React client: editor, image annotator, history drawer, export tray, save loop. |
| `apps/server` | Fastify server: routes, services, ports, adapters, the PDF post-step. |

## Three request flows

### Save

The client sends `PUT /api/docs/:id` with the full markdown and `If-Match: "<rev>"`, the revision it edited from. The route rejects a missing header (428) or a malformed one (400), then calls `saveDoc` in `services/docs.ts`.

`saveDoc` compares bytes first: identical text returns `unchanged`, which also absorbs a retry after a lost response. If `baseRev` is not the current rev, nothing is overwritten. The rejected text is stored as a `conflict` version (deduped by hash) and the route answers 409 with the current document and that version id, so no one's text is lost. Otherwise one SQLite transaction stores the replaced text as a blob, writes the file through `DocFiles.writeMarkdown` (temp file and rename) and bumps the rev. Last, `saveDoc` calls `ChangeListener.changed`. `AutoVersions` re-arms an idle timer per document, so 60 seconds after the last change (`VERSION_IDLE_MS`) the document gets an `auto` version, deduped by manifest hash.

### Export

`POST /api/exports` calls `requestExport` in `services/export.ts`. It commits an `export` version, which snapshots the text and every drawn image with its original sha256 and edit-layer sha. The version id is a content address: unchanged content returns the existing version, so its timestamp and therefore the PDF bytes stay the same. The cache key is `sha256(manifest, renderer version, options, frozen metadata)`. The paper metadata (title, owner, `r<rev> · <manifest>` revision, UTC date) is built here once and stored with the job, so a later edit cannot change a job that was already accepted.

`ExportQueue.enqueue` answers a cache hit with a finished job at once. Otherwise it returns the job already queued or rendering for the same key (dedupe), or fails with `queue_full` past 200 waiting. Up to three jobs render at once (`EXPORT_CONCURRENCY`). Each attempt has a 60 second deadline, and a failed one is retried with exponential backoff, up to three attempts per job. The store is the source of truth, so jobs left rendering by a dead process are requeued at boot. Every state change goes to the browser as a Server-Sent Event.

An attempt calls `Renderer.renderPdf`. `WorkerRenderer` sends the images to a worker thread, so print HTML, Playwright traffic and PDF post-processing never block the event loop. Inside it `PlaywrightRenderer` verifies each original against its sha256, then **flattens** edited images in a Chromium page by running the same `compose()` the editor uses (bundled from `src/pdf/composite.ts`). It prints `toPrintHtml` output through `page.pdf` with bookmarks and tagging on, then post-processes the bytes: `postprocessPdf` pins the dates to the version's timestamp and renumbers tag ids in document order, and `retitleOutline` rewrites bookmark titles from the headings' text as an incremental update. The result is cached by key in `ExportFiles`.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"ex_start","kind":"start","label":"POST /api/exports","x":100,"y":80},
    {"id":"ex_commit","kind":"step","label":"Commit export version","x":300,"y":80},
    {"id":"ex_key","kind":"decision","label":"Cache hit?","x":500,"y":80},
    {"id":"ex_queue","kind":"step","label":"Queue: dedupe, 3 slots","x":700,"y":80},
    {"id":"ex_worker","kind":"step","label":"Render in worker thread","x":700,"y":240},
    {"id":"ex_flat","kind":"step","label":"Flatten edits in the page","x":500,"y":240},
    {"id":"ex_print","kind":"step","label":"Print HTML to PDF","x":300,"y":240},
    {"id":"ex_post","kind":"step","label":"Pin dates, ids, bookmarks","x":100,"y":240},
    {"id":"ex_store","kind":"step","label":"Write PDF, publish job","x":100,"y":400},
    {"id":"ex_done","kind":"end","label":"Job done","x":300,"y":400}
  ],
  "edges": [
    {"from":"ex_start","to":"ex_commit"},
    {"from":"ex_commit","to":"ex_key"},
    {"from":"ex_key","to":"ex_queue","label":"no"},
    {"from":"ex_key","to":"ex_done","label":"yes"},
    {"from":"ex_queue","to":"ex_worker"},
    {"from":"ex_worker","to":"ex_flat"},
    {"from":"ex_flat","to":"ex_print"},
    {"from":"ex_print","to":"ex_post"},
    {"from":"ex_post","to":"ex_store"},
    {"from":"ex_store","to":"ex_done"}
  ]
}
```

### AI

The editor sends `POST /api/ai/run`. The route checks loopback and local `Host`, the `x-snapdoc-ai` header, same-origin `Origin`, and the strict request schema before calling the service.

| Feature | Request fields beyond the feature |
| --- | --- |
| `write` | Mode (inline or blocks), instruction, title, preceding heading, prefix, suffix, before and after. |
| `summarize` | Optional direction (empty for the default), title, outline and all eligible prose. |
| `rewrite`, `shorten`, `fix_grammar`, `steps` | Selected text. |
| `flowGenerate`, `flowChange` | Instruction, plus the current graph for `flowChange`. |

`writingContext.ts` projects writing or summary context from the unsaved editor snapshot and exposes it in View text. It skips images, OCR, annotations, maps, code, tables and link destinations. `services/ai.ts` checks the canonical serialized writing request against the shared budget before checking provider status or acquiring a slot. The limiter allows two runs at once (`AI_MAX_CONCURRENT`, 1 to 4) and two waiting for up to 20 seconds, then answers `busy`. The service streams `meta`, provisional `delta` events and exactly one checked `result` or `error` while connected. It applies first-byte, idle and total timeouts, and logs metadata including the prompt version.

`ClaudeCliAdapter` starts one `claude -p` process per request, in a scratch folder, with `--safe-mode`, `--strict-mcp-config`, `--setting-sources ''`, `--tools ''` and `--no-session-persistence`. The system prompt is server-owned and goes in argv, and user text goes only on stdin as one JSON line. The environment is stripped of API keys and auth overrides. The run counts only if the CLI's `init` event reports an empty tool list and `apiKeySource: "none"`; anything else is `isolation_failed`.

The client renders deltas as provisional text. It checks the final result again and prepares an insertion or replacement in `apps/web/src/editor/ai/`. Before review, the editor checks the proposed insertion against its schema, runs the Markdown round trip in a worker and rechecks the captured document. **Accept** applies the proposal as one undo step. The fake adapter implements the same port, and browser tests inject it to drive this flow with recorded or scripted replies.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"ai_start","kind":"start","label":"Select text, pick action","x":100,"y":80},
    {"id":"ai_guard","kind":"step","label":"Local-only guard","x":300,"y":80},
    {"id":"ai_check","kind":"step","label":"Check size and provider","x":500,"y":80},
    {"id":"ai_limit","kind":"decision","label":"Slot free?","x":700,"y":80},
    {"id":"ai_spawn","kind":"step","label":"Spawn claude, no tools","x":700,"y":240},
    {"id":"ai_init","kind":"decision","label":"Init proves isolation?","x":500,"y":240},
    {"id":"ai_stream","kind":"step","label":"Stream text over SSE","x":300,"y":240},
    {"id":"ai_review","kind":"decision","label":"Accept?","x":100,"y":240},
    {"id":"ai_apply","kind":"end","label":"Apply, one undo step","x":100,"y":400},
    {"id":"ai_drop","kind":"end","label":"Discard: no edit","x":300,"y":400},
    {"id":"ai_fail","kind":"end","label":"Run fails closed","x":500,"y":400},
    {"id":"ai_busy","kind":"end","label":"Busy: try again","x":700,"y":400}
  ],
  "edges": [
    {"from":"ai_start","to":"ai_guard"},
    {"from":"ai_guard","to":"ai_check"},
    {"from":"ai_check","to":"ai_limit"},
    {"from":"ai_limit","to":"ai_spawn","label":"yes"},
    {"from":"ai_limit","to":"ai_busy","label":"no"},
    {"from":"ai_spawn","to":"ai_init"},
    {"from":"ai_init","to":"ai_stream","label":"yes"},
    {"from":"ai_init","to":"ai_fail","label":"no"},
    {"from":"ai_stream","to":"ai_review"},
    {"from":"ai_review","to":"ai_apply","label":"Accept"},
    {"from":"ai_review","to":"ai_drop","label":"Discard"}
  ]
}
```

## Where the client fits

`apps/web` is a thin shell over the packages and the HTTP API.

- **Editor.** Tiptap (`apps/web/src/editor`) runs the extension list from `@snapdoc/markdown`, with React node views for images and process maps. Markdown goes in through `markdownToPM` and comes out through `pmToMarkdown`. The slash menu, outline, writing hint, pinned AI target and provisional card sit outside the saved document.
- **Doc sync.** `apps/web/src/sync/docSync.ts` is the save loop: it writes an IndexedDB draft before every `PUT`, keeps one request in flight with `If-Match`, retries with backoff when offline and holds on a 409 until the user picks a side.
- **Annotator.** `apps/web/src/annotate` shows an image in a Konva stage. Konva handles hit-testing and handles only; every item is drawn by its tool's own `draw()` from `@snapdoc/annotate`. The result is saved as a JSON edit layer (`PUT /api/docs/:id/edits/:name`), never as new pixels.
- **Shared compositor.** `compose()` is the single path from original plus layer to pixels. The editor, the doc view and the server's PDF flattening all call it, which is why an exported screenshot matches what the user saw. The server runs it inside the Chromium print page, not in Node.
- **History and export.** The drawer and the export tray are clients of the version and export routes. The tray follows jobs through `GET /api/events`.
