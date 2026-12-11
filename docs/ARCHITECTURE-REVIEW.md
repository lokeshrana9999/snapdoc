# Architecture review (main at 84441be)

The two domain packages are already hexagonal; the server is not. `@snapdoc/annotate` and `@snapdoc/contracts` import nothing but zod, and Konva and Node fonts sit behind subpath adapters. The server's business rules (save with conflict, edit-layer validation, hand-edit reconciliation) live inside Fastify handlers and call `better-sqlite3`, `node:fs`, `new Date()` and `randomUUID()` directly. Phase 3 (renderer) and phase 4 (queue) need somewhere to plug in that is not a route, so the server gets ports first.

Reviewed: every file under `apps/server/src`, `packages/*/src` (entry points, registries, compositor), `apps/web/src/api.ts`, `apps/web/src/sync`, `apps/web/src/annotate/saveLayer.ts`. Baseline before any change: `npm run typecheck` clean, `npm test` 529 tests green, `npm run test:compositor` 65 green.

## Target shape for the server

```
            routes/*.ts  (Fastify: parse, call service, map result to HTTP)
                 |
                 v
          services/*.ts  (use cases: saveDoc, saveEdit, loadDoc, ...)
                 |  depends only on
                 v
            ports.ts     DocFiles  MetaRepo  ImageFiles  Clock  Ids
                         Renderer (phase 3)  JobQueue / JobStore (phase 4)
                 ^
                 |  implemented by
   adapters/  sqlite-repo.ts  fs-doc-files.ts  fs-image-files.ts
              system-clock.ts  (phase 3: playwright-renderer.ts)
                 ^
                 |  wired once in
             app.ts (composition root)
```

## Findings

Cost: S under 1 h, M 1-3 h, L more. "Now" means it lands in the refactor PR before phase 3.

| # | Where | Problem | Proposed change | Cost | When |
| --- | --- | --- | --- | --- | --- |
| 1 | `apps/server/src/routes/docs.ts:36-114` | The whole save use case (unchanged check, lossy UTF-8 rule, conflict version, rev bump, blob of the replaced text, atomic write) is inside the PUT handler. A phase 4 "commit a version, then export" path would have to copy it. | Move to `services/docs.ts` as `saveDoc({id, baseRev, markdown})` returning a tagged result (`unchanged`, `conflict`, `saved`); the route only parses headers/body and maps the result to 200/409. | M | Now |
| 2 | `apps/server/src/routes/edits.ts:10-23, 39-78` | `canonicalJson` and the edit-layer rules (source sha/size match, crop bounds, size cap, dedupe by sha) are domain logic in a route file. Phase 3 needs the same layer lookup to composite images. | Move to `services/edits.ts` (`getEdit`, `saveEdit`, `deleteEdit`) and `canonicalJson` to a pure module the services import. | S | Now |
| 3 | `apps/server/src/context.ts:6, 28-34` | `requireDoc` throws `HttpError`: the domain layer knows HTTP status codes. | Domain errors (`NotFoundError`, `InvalidInputError`, `ConflictError`, `PayloadTooLargeError`, `SourceMismatchError`) in `services/errors.ts`; `http.ts` maps them to status + code. Same JSON bodies and codes as today. | S | Now |
| 4 | `apps/server/src/store/db.ts:79-178`, used as a class everywhere | `Repo` is a concrete `better-sqlite3` class; every caller depends on the driver's type. No seam for a job table or a fake. | Extract `MetaRepo` interface (docs, blobs, edits, versions, `transaction`) into `ports.ts`; `SqliteRepo implements MetaRepo` in `adapters/sqlite-repo.ts`. Schema stays where it is. | S | Now |
| 5 | `context.ts:79-105`, `routes/docs.ts:109`, `images.ts:15-50`, `routes/images.ts:57-62`, `seed.ts` | `node:fs` is called from routes, context and seeding; tests can only run against a real folder layout. | `DocFiles` port (read markdown bytes, atomic write, exists, list doc ids, seed copy) and `ImageFiles` port (find/probe with cache, list, write original, read bytes). Adapters wrap today's code in `store/files.ts` and `images.ts` unchanged. | M | Now |
| 6 | `context.ts:84`, `routes/docs.ts:79, 88`, `routes/edits.ts:71`, `context.ts:102` | `new Date()` and `randomUUID()` inline. S1 pins PDF dates to the version timestamp; phase 4 needs a controllable clock for timeouts and retries. | `Clock { now(): Date }` and `Ids { uuid(): string }` ports with system adapters; services take them from deps. | S | Now |
| 7 | (missing) | No `Renderer` port: phase 3 would wire Playwright into a print/export route. | `Renderer` interface in `ports.ts`: `renderPdf(input: RenderInput): Promise<RenderedPdf>` with `RenderInput = { docId, markdown, images: resolved image refs + layers, options }` and `RenderedPdf = { bytes, pages }`. No adapter in this PR; phase 3 adds `adapters/playwright-renderer.ts`. | S | Now |
| 8 | (missing) | No `JobQueue` / `JobStore` port: phase 4's queue would grow inside a route. | Interfaces only: `JobStore` (insert, claim next queued, update state, requeue rendering on boot, get) and `JobQueue` (enqueue with dedupe key, get, subscribe to events). Implemented in phase 4. | S | Now |
| 9 | `apps/server/src/app.ts:27-58` | `buildApp` opens the DB and builds context inline; there is no place to pass a different adapter (eg a fake renderer in tests). | `app.ts` becomes the composition root: builds adapters, builds services, passes `Deps` to routes. `BuildAppOptions` gains optional overrides (`renderer?`, `clock?`) for tests; defaults keep today's behaviour. | S | Now |
| 10 | `apps/server/test/static.test.ts:18` | Flaked once (1 of 4 runs) when `npm test` runs every workspace at once; passes alone. Likely the 5 s default timeout on a cold first `buildApp`. | Reproduce under `npm test`; if it is the timeout, give this test an explicit timeout. Test-only change. | S | Now |
| 11 | `packages/markdown/src/define.ts:16, 70`; `blocks/*.ts` import `@tiptap/*` | Codec and editor binding share one registry entry, so the server (and the phase 3 print renderer) loads Tiptap and ProseMirror just to parse markdown. Works in Node today, but it is a framework import in the domain core. | Split: `BlockDef` keeps codec fields; editor bindings move to an `@snapdoc/markdown/editor` subpath keyed by block name, and `extensions` is exported only from there. | M | Later (phase 7) |
| 12 | `packages/markdown/src/parse.ts` (table, list, break, link, text handlers) | Stringify handlers for specific blocks live in the core, not in the block files: adding a block that needs custom serialisation means editing `parse.ts`. Already noted by the codec author. | `BlockDef.toMarkdown?: Handle` (and `MarkDef` nesting order, `BlockDef.phrasing`), collected by `parse.ts`. | M | Later |
| 13 | `packages/markdown/src/define.ts:71` | No print hook yet (`toHast`, `printCss`) although the plan's registry promises one. | Phase 3 adds `BlockDef.toHast?` only for blocks that need it (image + caption -> `<figure><figcaption>`); default goes through `mdast-util-to-hast`. | S | Phase 3 |
| 14 | `packages/annotate/src/drawable.ts:35-38` | The core compositor special-cases `item.type === 'blur'` to fail closed. A second redaction tool (phase 6) would need another branch here. | `ToolDef.failClosed?(raw): T \| null`; `drawableItem` asks the tool. | S | Later (phase 6) |
| 15 | `packages/annotate/src/registry.ts:2, 8` | Registry is a compile-time list (`allTools`). Fine for "one file plus one line"; not a runtime extension point. | Keep. State it in `docs/EXTENDING.md` so nobody expects plugins. | S | Later |
| 16 | `packages/annotate/package.json:26` | `@napi-rs/canvas` is a devDependency, but `./node-fonts` imports it, so any Node consumer (phase 3 if it composites in Node) breaks at runtime. | Phase 3 composites in the page (S1), so no change needed; if a Node path appears, move it to an optional peer dependency. | S | Later |
| 17 | `apps/web/src/sync/docSync.ts:81`, `apps/web/src/annotate/saveLayer.ts:16` | `KEEPALIVE_MAX_BYTES` defined twice with the same value. | One constant in `apps/web/src/api.ts` (it is a fetch keepalive limit). | S | Later |
| 18 | `apps/server/src/routes/docs.ts:26, 36`, `routes/images.ts:29-74`, `routes/edits.ts:26` | Routes register literal paths while `contracts.api` builds client paths; a rename is two edits. | Add route patterns to `contracts.api` (eg `api.patterns.doc = '/api/docs/:id'`) and use them on both sides. | S | Later |
| 19 | `apps/web/src/sync/docSync.ts` (431 lines), `apps/web/src/annotate/ImageEditor.tsx` (322 lines) | Largest files; both are cohesive (one state machine, one editor shell). Not god files yet. | Watch; split `ImageEditor` when phase 6 adds redaction UI. | M | Later |

## Duplicated logic between web and server

Little. Both sides take schemas, ids, paths and etag helpers from `@snapdoc/contracts`; web does not re-implement hashing, titles or canonical JSON. The only duplicates are finding 17 (inside web) and 18 (path strings).

## Are the registries real extension points?

Yes for compile-time extension. `defineTool` and `defineBlock` are typed identity functions over a contract (`ToolDef`, `BlockDef`); the codec core and the compositor dispatch only through the registry, and unknown tool types survive a save. Gaps are findings 11-15: block serialisation and print hooks still live in the core, blur fail-closed is hard-coded, and there is no runtime registration (not needed).

## Do-now refactor scope (one PR, no behaviour change)

Findings 1-10. Every existing test stays green without edits to its assertions; tests that construct `Repo` or `AppContext` directly may change construction only. HTTP status codes, error codes, JSON bodies, headers and on-disk layout are unchanged.
