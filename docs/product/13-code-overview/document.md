# Code overview

A guided tour of the snapdoc repo for an engineer who has just cloned it. It gives a folder map, then follows one port and its adapter through the server, shows how an annotation tool registers itself, shows how a verify suite is added, and ends with the commands and environment variables you need to run, test and verify the app. Every excerpt below is copied from the file it names.

## Folder map

snapdoc is one npm workspace (`apps/*` and `packages/*`, Node 24). The web app and the server never import each other; they share only the packages.

| Folder | What lives there |
| --- | --- |
| `apps/web/` | The browser app: React, Vite and Tiptap. |
| `apps/server/` | The Fastify server, the SQLite store and the PDF pipeline. |
| `packages/contracts/` | Zod schemas for every HTTP payload and for the edit layer. Both apps import them. |
| `packages/markdown/` | The codec between markdown and the editor's ProseMirror document. |
| `packages/annotate/` | The annotation tool registry and the compositor that paints edit layers onto pixels. |
| `packages/flow/` | The process-map model, layout and SVG scene. Pure code, no React or DOM. |
| `scripts/` | `verify.ts` (the proof runner) and `check-product-docs.ts` (checks these in-product docs). |
| `assignment/` | The brief (`ASSIGNMENT.md`) and `samples/`, the three sample documents seeded on first start. |
| `docs/` | `DECISIONS.md`, `ARCHITECTURE-REVIEW.md` and `product/`, the folders of these in-product docs. |
| `spikes/` | Early experiments (`ocr`, `pdf`, `s3-konva`, `s5-remark`), each with a `RESULT` note. Not part of the app. |
| `plans/` | Phase plans, progress files and agent rules. |
| `prototypes/`, `film/`, `research/`, `triage/` | Design prototypes, the product-use recording script, research notes and the triage prompts. |

Two folders are not committed: `data/` (everything you write, see `DATA_DIR` below) and `verify-logs/` (one log per verify suite).

### apps/web/src

| Folder | Role |
| --- | --- |
| `editor/` | The Tiptap editor, with `slash/` (block menu), `outline/` (On this page), `flow/` (process maps), `ai/` (composer, context projection, review and checked insertion) and `swap/` (replace a screenshot). |
| `annotate/` | The screenshot editor: a Konva stage, the toolbar, undo history, the redaction panel and `saveLayer.ts`. |
| `sync/` | `docSync.ts`, the crash-safe save loop, with IndexedDB drafts and the save indicator. |
| `exports/` | The Export button and tray, and the server-sent events that update them. |
| `history/` | The History drawer. |
| `ai/` | The AI status and demo chip, and the client for status and streamed AI requests. |
| `shell/` | Top bar, sidebar, banner, toast, error boundary. |
| `api.ts` | The only place URLs are built; every response is validated with the shared contracts. |

### apps/server/src

| Path | Role |
| --- | --- |
| `ports.ts` | Every interface the core needs from the outside: stores, files, clock, renderer, queue, AI, OCR. |
| `adapters/` | One implementation per port (SQLite, the filesystem, the worker-hosted Chromium, the Claude CLI, Tesseract) plus fakes for AI and OCR. |
| `services/` | Use cases including documents, versions, edits, exports, AI requests, redaction and diffs. `ai.ts` handles AI budgets, admission and result checks. `ai-prompts.ts` owns the prompt version and envelopes. |
| `routes/` | Fastify route files, one per resource. They parse requests, call services and shape replies. |
| `pdf/` | Print support: `composite.ts` (flatten annotated images), `fonts.ts`, `postprocess.ts` (makes Chromium's PDF bytes deterministic). |
| `store/` | `db.ts` (SQLite schema and open) and `files.ts` (atomic writes and the on-disk layout). |
| `app.ts` | The composition root: `buildApp()` picks adapters and wires everything. |
| `index.ts` | Boot: reads `PORT` and `DATA_DIR`, builds the app, listens, shuts down cleanly. |

## One port and one adapter

A port is a TypeScript interface in `apps/server/src/ports.ts`. Services receive ports and never import an adapter, so a test can swap any of them. The smallest useful example is `DocFiles`, which owns the markdown files on disk:

```ts
export interface DocFiles {
  /** Read the original markdown bytes, or return undefined if the file is missing. */
  readMarkdown(docId: string): Buffer | undefined;
  /** Check whether the document's markdown file exists. */
  exists(docId: string): boolean;
  /** Atomically replace the document's markdown file. */
  writeMarkdown(docId: string, bytes: Buffer): void;
  /** List the names of the folders under the documents directory. */
  listFolders(): string[];
  /** Clear interrupted copies and atomically install missing seed document folders. */
  seedFrom(seedDir: string): void;
  /**
   * Edit layers shipped with a seeded document: `<doc>/edits/<image name>.json`, sorted by image
   * name. Imported once, when the document is first loaded; afterwards the database owns them.
   */
  readLayerSeeds(docId: string): { name: string; json: string }[];
}
```

The adapter is `FsDocFiles` in `apps/server/src/adapters/fs-doc-files.ts`. It holds the documents folder and writes through `atomicWrite` from `store/files.ts` (temp file, fsync, rename), so a crash leaves the old file or the new one, never half of one:

```ts
export class FsDocFiles implements DocFiles {
  constructor(private readonly docsDir: string) {}

  readMarkdown(docId: string): Buffer | undefined {
    const file = docPaths(this.docsDir, docId).markdown;
    return existsSync(file) ? readFileSync(file) : undefined;
  }

  exists(docId: string): boolean {
    return existsSync(docPaths(this.docsDir, docId).markdown);
  }

  writeMarkdown(docId: string, bytes: Buffer): void {
    atomicWrite(docPaths(this.docsDir, docId).markdown, bytes);
  }

  // …
}
```

`buildApp()` in `apps/server/src/app.ts` is the only place that names adapters. It builds a `Deps` object of ports and passes it to the routes; the options of `buildApp` (`renderer`, `ai`, `ocr`, `clock`, `ids`, `timers`) let a test inject fakes instead:

```ts
  const renderer = opts.renderer ?? new WorkerRenderer({ deadlineMs: timeoutMs, warm: opts.warmRenderer });
  const base: Deps = {
    repo: new SqliteRepo(db),
    versions: new SqliteVersionStore(db),
    docs: new FsDocFiles(docsDir),
    images: new FsImageFiles(docsDir),
    clock: opts.clock ?? systemClock,
    ids: opts.ids ?? cryptoIds,
    renderer,
  };
  // …
  base.docs.seedFrom(opts.seedDir);
  for (const dir of opts.extraSeedDirs ?? []) base.docs.seedFrom(dir);
```

The last two lines are how these docs reach your document list: `seedFrom` copies each folder under `docs/product` that has a `document.md` into `data/docs/`, unless a folder with that name is already there.

The other ports follow the same shape. `Renderer` has `WorkerRenderer` (Playwright Chromium in a worker thread), `AiPort` has the Claude CLI, fake and none adapters, and `OcrPort` has Tesseract, fake and none. For AI and OCR, `selectAi` and `selectOcr` in `app.ts` read `AI_ADAPTER` and `OCR_ADAPTER` to pick one.

Follow a writing request through [the composer](../../../apps/web/src/editor/ai/AiCard.tsx), [context projection](../../../apps/web/src/editor/ai/writingContext.ts), [request schemas and budgets](../../../packages/contracts/src/ai.ts), [writing validation](../../../packages/markdown/src/writing.ts) and [the fake recordings](../../../apps/server/src/adapters/ai-fake.ts). The editor prepares the checked insertion in `editor/ai/insertion.ts`.

## How a tool registers in packages/annotate

An annotation tool is one file in `packages/annotate/src/tools/` and one line in `packages/annotate/src/tools/index.ts`. The registry reads every `ToolDef` exported from that index, so the toolbar button, the hotkey, the style presets, the editor and the PDF compositor all pick the new tool up with no other edit. The index is a list of re-exports:

```ts
// Adding a tool = one file in this folder + one line here. The registry picks up every ToolDef
// exported from this file (toolbar order: ToolDef.order, then type). Only tools are exported here.
export { rect, type RectItem } from './rect';
// …
export { spotlight, type SpotlightItem } from './spotlight';
export { mask, type MaskItem } from './mask';
```

The tool file declares a zod schema for its item and a `defineTool` call. This is `packages/annotate/src/tools/mask.ts`, the opaque privacy rectangle (its `create`, `translate`, `project`, `resize` and `failClosed` members are left out here):

```ts
const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('mask'),
  box: BoxSchema,
});
export type MaskItem = z.infer<typeof schema>;
// …
export const mask = defineTool<MaskItem>({
  type: 'mask',
  order: 52,
  label: 'Mask',
  hotkey: 'M',
  icon: 'M3 7h18v10H3zM7 12h10',
  handles: 'box',
  schema,
  // …
  draw(ctx, item) {
    const b = snapOut(item.box);
    ctx.save();
    resetState(ctx);
    ctx.fillStyle = MASK_FILL;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.restore();
  },
  // …
});
```

`draw` is the only place a tool decides its pixels. The Konva editor and the server-side `compose()` both call it, so what you see in the editor is what the PDF prints. Items are stored in native image pixels, and the edit layer keeps the original image untouched.

`npm run test:extend` proves the claim "one file plus one line". The test in `packages/annotate/test/extend.test.ts` copies `src/` to a scratch folder, adds a throwaway `dot` tool file and appends one line to `tools/index.ts`, then checks that:

1. exactly one file was added and exactly one file changed, and the change is the appended line;
2. the registry, the hotkey and the toolbar order include the new tool;
3. `create()` followed by `compose()` paints the tool's pixels;
4. style presets restyle it, and a malformed item is skipped.

It also reads `apps/web/src/annotate/Toolbar.tsx` and `useHotkeys.ts` and fails if either one names a tool type, so the web code cannot start depending on a particular tool.

## How to add a verify suite

`npm run verify` (`scripts/verify.ts`) runs every proof suite as a child process, writes each log to `verify-logs/<id>.log`, and prints two tables: the suites, and the brief lines each suite proves. A brief line passes only when all of its suites pass. A new suite takes three edits.

1. Add an npm script to the workspace that owns the test, and a one-line forwarder in the root `package.json`. The in-product docs suite lives in the server workspace, so `apps/server/package.json` has:

```json
"test:product-docs": "tsx ../../scripts/check-product-docs.ts && vitest run --config vitest.pdf.config.ts test/pdf/product-docs.pdf-suite.ts",
```

2. Add an entry to `SUITES` in `scripts/verify.ts`. The list is ordered cheapest first, with the long real-browser suites last:

```ts
  { id: 'product-docs', command: 'npm run test:product-docs', what: 'the in-product docs round-trip, seed into the list, open, and export to PDFs that meet the print rules' },
```

3. Add or extend a line of `BRIEF` so the suite proves something a reader can see in the final table:

```ts
  { line: 'snapdoc documents itself: product tour, architecture, decisions and code overview ship as seeded docs', suites: ['product-docs'] },
```

A suite that needs the built web app starts its command with `npm run build &&`, as `e2e` and `history` do. `verify` forces `AI_ADAPTER=none` in every child process. The [writing browser suite](../../../apps/server/test/e2e/ai-writing.e2e-suite.ts) and [performance budget suite](../../../apps/server/test/perf/perf-budgets.e2e-suite.ts) inject their own fake adapters, as do the selection and process-map tests. To run a few suites, use `npm run verify -- --only=product-docs,paper`. To leave some out, use `--skip=e2e,pdf`. An unknown suite id is an error. The exit code is non-zero if any suite that ran failed.

## Run, test and verify

You need Node 24 and npm 11. From the repo root:

```bash
npm install
npm start
```

`npm start` builds the web app, then starts the server, which serves the built app and the API on http://127.0.0.1:3000. For hot reload use `npm run dev`, which runs the server and Vite together; open http://localhost:5173 (Vite proxies `/api` to the server). On first boot the server copies `assignment/samples/` and `docs/product/` into `data/`.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | `tsc` in every workspace that has the script. |
| `npm test` | The unit and API tests of every workspace: the annotate compositor, flow, markdown codec, server and web. |
| `npm run test:roundtrip` | Markdown to editor to markdown, byte for byte. |
| `npm run test:flow` | The flow model, layout, scene and the `snapdoc-flow` block. |
| `npm run test:compositor` and `npm run test:parity` | Compositor goldens, and editor against compositor pixels. |
| `npm run test:extend` | A new tool is one file and one index line (above). |
| `npm run test:pdf`, `test:pagination`, `test:flow-pdf`, `test:paper` | Real Chromium exports of the samples checked against the print rules. |
| `npm run test:determinism` | Repeated exports produce identical bytes. |
| `npm run test:load` and `npm run test:chaos` | Twenty exports under editing load; killing Chromium, the server and a timeout. |
| `npm run test:product-docs` | These in-product docs: round trip, open, export. |
| `npm run build && npm run test:e2e` | The browser end-to-end suite. `test:history`, `test:redact`, `test:flow-editor`, `test:motion`, `test:maintenance` and `test:demo` follow the same pattern. |
| `npm run verify` | Every suite above with logs and the brief table. |

Run `npx tsx scripts/check-product-docs.ts docs/product/13-code-overview` to check a single in-product doc. It confirms that the doc starts with an H1, round-trips through the codec unchanged, and that its images, flow blocks and edit layers are valid.

### Environment variables

These are read in `apps/server/src/index.ts`, `app.ts` and `config.ts`.

| Variable | Meaning |
| --- | --- |
| `AI_ADAPTER` | `claude`, `fake` or `none`. Unset means the local `claude` CLI, except under tests, where it means `none`. An unknown value disables AI with a warning. |
| `DATA_DIR` | Where documents, `app.db` and exports are stored. Default `data` under the repo root; a relative value is relative to the repo root, not to your current folder. |
| `PORT` | Port to listen on. Default 3000. |
| `SNAPDOC_OWNER` | The owner printed on every exported PDF. Default `Local workspace`; whitespace is collapsed and the text is cut at 80 characters. It is read when an export is accepted and then frozen with the job. |
| `EXPORT_CONCURRENCY` | How many PDFs render at once. A whole number of at least 1; otherwise 3. |

Smaller knobs exist too: `HOST` (default `127.0.0.1`), `OCR_ADAPTER` (`tesseract`, `fake` or `none`), `AI_MODEL`, `AI_MAX_CONCURRENT` and `VERSION_IDLE_MS`. To try the app on another port with a throwaway data folder and the recorded AI demo (`.tmp-data/` is gitignored):

```bash
PORT=3100 DATA_DIR=.tmp-data AI_ADAPTER=fake EXPORT_CONCURRENCY=2 npm start
```

In this mode, open Write with AI on an empty paragraph and submit `Draft a sign-in check` to review a recorded checklist. For the recorded summary, use a document containing only `Open Settings. Select Sign in.`. Add an empty paragraph above it, select Summarise document and leave the direction blank.
