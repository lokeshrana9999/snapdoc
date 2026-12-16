# Architecture

snapdoc is a local web app backed by a Fastify server, local Markdown files, and SQLite. Every request crosses the same boundary: HTTP routes validate input and call services, and services depend on TypeScript interfaces (**ports**) rather than files, databases, browsers, or subprocesses directly.

The whole system on one sheet: the browser talks only to routes, services talk only to ports, and every real resource sits behind an adapter.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"web","kind":"start","label":"Browser: React SPA","x":100,"y":80},
    {"id":"routes","kind":"step","label":"Fastify routes validate","x":300,"y":80},
    {"id":"services","kind":"step","label":"Domain services","x":500,"y":80},
    {"id":"ocr","kind":"step","label":"Tesseract OCR worker","x":700,"y":80},
    {"id":"sqlite","kind":"step","label":"SQLite app.db","x":300,"y":240},
    {"id":"ports","kind":"decision","label":"Ports in ports.ts","x":500,"y":240},
    {"id":"cli","kind":"step","label":"Claude CLI subprocess","x":700,"y":240},
    {"id":"tray","kind":"end","label":"Exports tray updates","x":100,"y":400},
    {"id":"sse","kind":"step","label":"SSE event stream","x":300,"y":400},
    {"id":"chrome","kind":"step","label":"Chromium print worker","x":500,"y":400},
    {"id":"files","kind":"step","label":"Markdown and images on disk","x":700,"y":400}
  ],
  "edges": [
    {"from":"web","to":"routes","label":"HTTP"},
    {"from":"routes","to":"services"},
    {"from":"services","to":"ports"},
    {"from":"ports","to":"sqlite"},
    {"from":"ports","to":"cli"},
    {"from":"ports","to":"chrome"},
    {"from":"ports","to":"ocr"},
    {"from":"ports","to":"files"},
    {"from":"ports","to":"sse"},
    {"from":"sse","to":"tray"}
  ]
}
```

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

Every run passes the same gates in order. Each one can stop it with its own error, and the card shows that error instead of a draft:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"req","kind":"start","label":"POST /api/ai/run","x":100,"y":80},
    {"id":"guard","kind":"decision","label":"Local peer, Host and header?","x":300,"y":80},
    {"id":"budget","kind":"decision","label":"Valid and within budget?","x":500,"y":80},
    {"id":"avail","kind":"decision","label":"AI available?","x":700,"y":80},
    {"id":"ok","kind":"end","label":"result event","x":100,"y":240},
    {"id":"valid","kind":"decision","label":"Final reply validates?","x":300,"y":240},
    {"id":"stream","kind":"step","label":"Stream deltas to the card","x":500,"y":240},
    {"id":"slot","kind":"decision","label":"Slot or queue place free?","x":700,"y":240},
    {"id":"forbid","kind":"end","label":"403 forbidden","x":100,"y":400},
    {"id":"bad","kind":"end","label":"bad_output: nothing inserted","x":300,"y":400},
    {"id":"reject","kind":"end","label":"Rejected: invalid or too large","x":500,"y":400},
    {"id":"busy","kind":"end","label":"busy or unavailable","x":700,"y":400}
  ],
  "edges": [
    {"from":"req","to":"guard"},
    {"from":"guard","to":"budget","label":"Yes"},
    {"from":"guard","to":"forbid","label":"No"},
    {"from":"budget","to":"avail","label":"Yes"},
    {"from":"budget","to":"reject","label":"No"},
    {"from":"avail","to":"slot","label":"Yes"},
    {"from":"avail","to":"busy","label":"No"},
    {"from":"slot","to":"stream","label":"Yes"},
    {"from":"slot","to":"busy","label":"No"},
    {"from":"stream","to":"valid"},
    {"from":"valid","to":"ok","label":"Yes"},
    {"from":"valid","to":"bad","label":"No"}
  ]
}
```

Selection edits (`rewrite`, `shorten`, `fix_grammar`, `steps`) and process-map edits (`flowGenerate`, `flowChange`) share the same `/api/ai/run` route, guard, limiter, and `AiPort`, each with its own prompt and output validator.

Accepting a draft is just another edit, so it rides the autosave loop. This is how every save resolves, including the offline and two-tab cases:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"type","kind":"start","label":"Accept or keep typing","x":100,"y":80},
    {"id":"debounce","kind":"step","label":"Debounce 400 ms (max 2 s)","x":300,"y":80},
    {"id":"put","kind":"step","label":"PUT with If-Match revision","x":500,"y":80},
    {"id":"reach","kind":"decision","label":"Server reachable?","x":700,"y":80},
    {"id":"saved","kind":"end","label":"Saved","x":100,"y":240},
    {"id":"write","kind":"step","label":"Write file, revision + 1","x":300,"y":240},
    {"id":"rev","kind":"decision","label":"Base revision current?","x":500,"y":240},
    {"id":"same","kind":"decision","label":"Same bytes as on disk?","x":700,"y":240},
    {"id":"offline","kind":"step","label":"Keep draft, back off 1-30 s","x":100,"y":400},
    {"id":"conflict409","kind":"end","label":"409: tab shows the conflict","x":300,"y":400},
    {"id":"conflict","kind":"step","label":"Store rejected draft as version","x":500,"y":400},
    {"id":"noop","kind":"end","label":"No-op, revision unchanged","x":700,"y":400}
  ],
  "edges": [
    {"from":"type","to":"debounce"},
    {"from":"debounce","to":"put"},
    {"from":"put","to":"reach"},
    {"from":"reach","to":"same","label":"Yes"},
    {"from":"reach","to":"offline","label":"No"},
    {"from":"offline","to":"put","label":"Retry"},
    {"from":"same","to":"noop","label":"Yes"},
    {"from":"same","to":"rev","label":"No"},
    {"from":"rev","to":"write","label":"Yes"},
    {"from":"rev","to":"conflict","label":"No"},
    {"from":"write","to":"saved"},
    {"from":"conflict","to":"conflict409"}
  ]
}
```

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

A job is a small state machine stored in SQLite, so a crash or restart never loses one. Chromium crashes and timeouts count as failed attempts:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"ins","kind":"start","label":"Job inserted","x":100,"y":80},
    {"id":"queued","kind":"step","label":"queued","x":300,"y":80},
    {"id":"rendering","kind":"step","label":"rendering","x":500,"y":80},
    {"id":"intime","kind":"decision","label":"PDF within 60 s?","x":700,"y":80},
    {"id":"requeue","kind":"step","label":"Requeue jobs left rendering","x":100,"y":240},
    {"id":"backoff","kind":"step","label":"Back off 0.5 s x 2^n","x":300,"y":240},
    {"id":"left","kind":"decision","label":"Attempts left (of 3)?","x":500,"y":240},
    {"id":"store","kind":"step","label":"Write PDF, publish event","x":700,"y":240},
    {"id":"boot","kind":"start","label":"Server restarts","x":100,"y":400},
    {"id":"failed","kind":"end","label":"failed","x":500,"y":400},
    {"id":"done","kind":"end","label":"done: tray shows Ready","x":700,"y":400}
  ],
  "edges": [
    {"from":"ins","to":"queued"},
    {"from":"queued","to":"rendering","label":"Slot free"},
    {"from":"rendering","to":"intime"},
    {"from":"intime","to":"store","label":"Yes"},
    {"from":"store","to":"done"},
    {"from":"intime","to":"left","label":"No"},
    {"from":"left","to":"backoff","label":"Yes"},
    {"from":"backoff","to":"queued"},
    {"from":"left","to":"failed","label":"No"},
    {"from":"boot","to":"requeue"},
    {"from":"requeue","to":"queued"}
  ]
}
```

`ExportQueue.enqueue` answers in one synchronous pass, so two identical clicks can never both insert a job:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"post","kind":"start","label":"POST /api/exports","x":100,"y":80},
    {"id":"freeze","kind":"step","label":"Freeze export version + key","x":300,"y":80},
    {"id":"cached","kind":"decision","label":"Finished PDF for this key?","x":500,"y":80},
    {"id":"instant","kind":"end","label":"Cached done job, 202 at once","x":700,"y":80},
    {"id":"full","kind":"end","label":"queue_full: try again","x":100,"y":240},
    {"id":"room","kind":"decision","label":"Fewer than 200 waiting?","x":300,"y":240},
    {"id":"twin","kind":"decision","label":"Same job queued or rendering?","x":500,"y":240},
    {"id":"join","kind":"end","label":"Join the existing job","x":700,"y":240},
    {"id":"insert","kind":"end","label":"Insert queued job in SQLite","x":300,"y":400}
  ],
  "edges": [
    {"from":"post","to":"freeze"},
    {"from":"freeze","to":"cached"},
    {"from":"cached","to":"instant","label":"Yes"},
    {"from":"cached","to":"twin","label":"No"},
    {"from":"twin","to":"join","label":"Yes"},
    {"from":"twin","to":"room","label":"No"},
    {"from":"room","to":"insert","label":"Yes"},
    {"from":"room","to":"full","label":"No"}
  ]
}
```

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

Choosing the AI adapter shows the composition root at work. Tests can never reach the real CLI, whatever the shell says:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"boot","kind":"start","label":"buildApp() starts","x":100,"y":80},
    {"id":"opts","kind":"decision","label":"Adapter passed in options?","x":300,"y":80},
    {"id":"env","kind":"decision","label":"AI_ADAPTER value?","x":500,"y":80},
    {"id":"test","kind":"decision","label":"Running under tests?","x":700,"y":80},
    {"id":"given","kind":"end","label":"Use the injected adapter","x":300,"y":240},
    {"id":"fake","kind":"end","label":"FakeAiAdapter","x":500,"y":240},
    {"id":"claude","kind":"end","label":"ClaudeCliAdapter","x":700,"y":240},
    {"id":"none","kind":"end","label":"NoneAiAdapter: AI hidden","x":500,"y":400}
  ],
  "edges": [
    {"from":"boot","to":"opts"},
    {"from":"opts","to":"given","label":"Yes"},
    {"from":"opts","to":"env","label":"No"},
    {"from":"env","to":"test","label":"claude/unset"},
    {"from":"env","to":"fake","label":"fake"},
    {"from":"env","to":"none","label":"none/other"},
    {"from":"test","to":"claude","label":"No"},
    {"from":"test","to":"none","label":"Yes"}
  ]
}
```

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

Dependencies point one way: apps use packages, packages never use apps, and `contracts` and `flow` depend on nothing in the repo.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"web","kind":"start","label":"apps/web","x":100,"y":80},
    {"id":"server","kind":"start","label":"apps/server","x":700,"y":80},
    {"id":"markdown","kind":"step","label":"packages/markdown","x":300,"y":240},
    {"id":"annotate","kind":"step","label":"packages/annotate","x":500,"y":240},
    {"id":"flow","kind":"end","label":"packages/flow","x":300,"y":400},
    {"id":"contracts","kind":"end","label":"packages/contracts","x":500,"y":400}
  ],
  "edges": [
    {"from":"web","to":"markdown"},
    {"from":"web","to":"annotate"},
    {"from":"web","to":"flow"},
    {"from":"web","to":"contracts"},
    {"from":"server","to":"markdown"},
    {"from":"server","to":"annotate"},
    {"from":"server","to":"flow"},
    {"from":"server","to":"contracts"},
    {"from":"markdown","to":"flow"},
    {"from":"markdown","to":"contracts"},
    {"from":"annotate","to":"contracts"}
  ]
}
```
