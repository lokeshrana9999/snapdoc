# Code overview

## Your first change in 10 minutes

This exercise changes the default owner name printed on exported PDFs, verifies it with a fast unit test, and confirms the change in a live PDF. Requires Node 24 and npm 11 (`npm install` once from the repository root).

1. Build the web app once and start the server against a throwaway data folder.

PowerShell:

```powershell
npm run build
$env:AI_ADAPTER = 'fake'
$env:DATA_DIR = '.tmp-data'
npm start -w @snapdoc/server
```

macOS / Linux:

```bash
npm run build
AI_ADAPTER=fake DATA_DIR=.tmp-data npm start -w @snapdoc/server
```

2. Open `http://127.0.0.1:3000`, click **Export PDF**, open **Exports**, and download the PDF. Notice the owner line on page 1 says `Local workspace`.
3. Open [`apps/server/src/config.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/config.ts#L9) and change `DEFAULT_OWNER` from `'Local workspace'` to `'Platform docs'`.
4. Run the metadata unit tests in a second terminal:

```bash
npm test -w @snapdoc/server -- export-meta
```

Watch the `owner config` test fail because it expects `'Local workspace'`.

5. In [`apps/server/test/export-meta.test.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test/export-meta.test.ts#L52-L60), update the three `'Local workspace'` expectations under `owner config` to `'Platform docs'`, then run `npm test -w @snapdoc/server -- export-meta` again. All 10 tests pass.
6. Restart the server (`Ctrl+C`, then `npm start -w @snapdoc/server` — no web rebuild needed), click **Export PDF** again, and download the new PDF. Because the owner is part of the export cache key, snapdoc renders a fresh PDF stamped with `Platform docs`.
7. Revert your practice edit when finished:

```bash
git checkout -- apps/server/src/config.ts apps/server/test/export-meta.test.ts
```

## Folder map

| Path | What lives here | Start reading |
| --- | --- | --- |
| [`apps/web/src/editor`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/editor) | Tiptap editor, toolbar, slash menu, `ai/`, `flow/`, `outline/` | [`Editor.tsx`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/editor/Editor.tsx), [`ai/AiCard.tsx`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/editor/ai/AiCard.tsx), [`ai/writingContext.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/editor/ai/writingContext.ts) |
| [`apps/web/src/annotate`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/annotate) | Konva screenshot editor, crop overlay, redaction review | [`ImageEditor.tsx`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/annotate/ImageEditor.tsx), [`AnnotatedImage.tsx`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/annotate/AnnotatedImage.tsx) |
| [`apps/web/src/sync`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/sync) | Crash-safe autosave loop and revision conflict handling | [`docSync.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/sync/docSync.ts#L109) |
| [`apps/web/src/history`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/history) | Version history drawer, diff view, restore flow | [`HistoryDrawer.tsx`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/history/HistoryDrawer.tsx) |
| [`apps/web/src/exports`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/exports) | Background export tray and SSE listener | [`ExportTray.tsx`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/exports/ExportTray.tsx) |
| [`apps/web/src/shell`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/shell) | Header, Documents popover (New guide, Rename, Delete, Trash) | [`TopBar.tsx`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/shell/TopBar.tsx), [`Sidebar.tsx`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/shell/Sidebar.tsx) |
| [`apps/server/src`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src) | Fastify composition root, ports, `routes/`, `services/`, `adapters/` | [`app.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L158), [`ports.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts), [`services/export.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/export.ts#L211-L221), [`services/ai.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/ai.ts#L123-L312) |
| [`apps/server/test`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test) | Unit, PDF, e2e, perf, load, chaos, and product-doc suites | [`export-meta.test.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test/export-meta.test.ts), [`e2e/usability.e2e-suite.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test/e2e/usability.e2e-suite.ts) |
| [`packages/contracts/src`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/contracts/src) | Zod API schemas, route builders, AI and export budgets | [`index.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/contracts/src/index.ts), [`ai.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/contracts/src/ai.ts) |
| [`packages/markdown/src`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src) | `mdast` <-> ProseMirror codec, `blocks/`, `marks/`, `print/` | [`codec.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/codec.ts#L135), [`writing.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/writing.ts#L9-L45), [`print/index.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/print/index.ts#L167) |
| [`packages/annotate/src`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src) | Edit-layer schema, tool registry (`tools/`), shared `compose()` | [`tools/index.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src/tools/index.ts), [`tools/mask.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src/tools/mask.ts#L50-L81) |
| [`packages/flow/src`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/flow/src) | `snapdoc-flow` parser, serializer, layout, and SVG scene | [`model.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/flow/src/model.ts#L180), [`scene.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/flow/src/scene.ts) |

## One port and one adapter

Services depend only on interfaces in [`apps/server/src/ports.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts). Here is `ExportFiles` from [`apps/server/src/ports.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L294-L301):

```ts
/** Finished PDFs, addressed by cache key. */
export interface ExportFiles {
  /** Whether a finished PDF exists for the key. */
  has(cacheKey: string): Promise<boolean>;
  /** Atomically write the PDF for the key (temp file + rename). */
  write(cacheKey: string, bytes: Buffer): Promise<void>;
  /** Read the PDF for the key, or undefined if absent. */
  read(cacheKey: string): Promise<Buffer | undefined>;
}
```

The production adapter in [`apps/server/src/adapters/fs-export-files.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/fs-export-files.ts#L6-L48) validates the 64-character hex key and writes via a temp file + rename:

```ts
const KEY = /^[a-f0-9]{64}$/;

/** Finished PDFs at <dir>/<cacheKey>.pdf, written through a temp file and a rename. */
export class FsExportFiles implements ExportFiles {
  constructor(private readonly dir: string) {}

  private file(cacheKey: string): string {
    if (!KEY.test(cacheKey)) throw new Error(`Invalid export cache key "${cacheKey}"`);
    return path.join(this.dir, `${cacheKey}.pdf`);
  }

  async has(cacheKey: string): Promise<boolean> {
    try {
      return (await stat(this.file(cacheKey))).isFile();
    } catch {
      return false;
    }
  }

  async write(cacheKey: string, bytes: Buffer): Promise<void> {
    const target = this.file(cacheKey);
    await mkdir(this.dir, { recursive: true });
    const temp = path.join(this.dir, `.${cacheKey}.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, bytes);
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      // Two forced jobs of one version can race to the same key; the bytes are identical.
      if (await this.has(cacheKey)) return;
      throw error;
    }
  }

  async read(cacheKey: string): Promise<Buffer | undefined> {
    try {
      return await readFile(this.file(cacheKey));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }
}
```

[`apps/server/src/app.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L181-L184) constructs `new FsExportFiles(path.join(opts.dataDir, 'exports'))` and passes it to [`ExportQueue`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/export-queue.ts#L65). Unit tests in [`apps/server/test/export-meta.test.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test/export-meta.test.ts) pass `new MemoryExportFiles()` from [`apps/server/test/fakes/index.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test/fakes/index.ts#L156-L177) instead, exercising the exact same queue without touching disk.

## Add an annotation tool

1. Copy the structure of [`packages/annotate/src/tools/mask.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src/tools/mask.ts#L50-L81): define a Zod item schema and call [`defineTool`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src/define.ts#L194) with a unique `type`, `order`, `label`, and `hotkey` using original image pixel coordinates.
2. Export it from [`packages/annotate/src/tools/index.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src/tools/index.ts#L10). The toolbar, hotkeys, inspector presets, editor, and PDF compositor all discover tools from that file:

```ts
export { mask, type MaskItem } from './mask';
```

3. Run `npm run test:extend` to verify registry discovery on a scratch copy, then add pixel tests for your new tool.

## Add a verify suite

1. Add the test and npm script in the owning workspace, plus a forwarding script in the root [`package.json`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/package.json#L30) (follow `test:product-docs`).
2. Register an entry in [`SUITES`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/scripts/verify.ts#L29) and reference its id in [`BRIEF`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/scripts/verify.ts#L55) inside [`scripts/verify.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/scripts/verify.ts).
3. Run `npm run verify -- --only=<your-id>` and inspect `verify-logs/<your-id>.log`.

Before committing, run `npm run typecheck`, `npm test`, `npm run build`, and `npm run verify`. `verify` forces `AI_ADAPTER=none`; tests that exercise AI inject `FakeAiAdapter`.

## Configuration

Set these environment variables before starting the server (read in [`apps/server/src/index.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/index.ts#L9-L20), [`app.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L84-L156), [`config.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/config.ts#L19-L21), and [`adapters/ai-claude-cli.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-claude-cli.ts#L118)).

| Variable | Default | Purpose |
| --- | --- | --- |
| [`DATA_DIR`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/index.ts#L9) | `data` (repo root) | Stores `docs/`, `app.db`, `exports/`, and `ocr-cache/` |
| [`HOST`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/index.ts#L11) | `127.0.0.1` | Bind address for the Fastify server |
| [`PORT`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/index.ts#L10) | `3000` | TCP port for the Fastify server |
| [`AI_ADAPTER`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L146) | `claude` (`none` in tests) | `claude` (local CLI), `fake` (recorded demo), or `none` (hides AI controls) |
| [`AI_MODEL`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L129) | `haiku` | Model alias passed to Claude CLI |
| [`AI_MAX_CONCURRENT`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L121) | `2` | Max concurrent AI runs (`1` to `4`) |
| [`CLAUDE_BIN`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-claude-cli.ts#L118) | Resolved on `PATH` | Explicit absolute path to the native `claude` binary |
| [`OCR_ADAPTER`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L84) | `tesseract` | `tesseract` (local worker), `fake`, or `none` |
| [`VERSION_IDLE_MS`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L93) | `60000` | Idle milliseconds before an automatic history version |
| [`SNAPDOC_OWNER`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/config.ts#L20) | `Local workspace` | Owner printed on exported PDFs (up to 80 characters) |
| [`EXPORT_CONCURRENCY`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/app.ts#L113) | `3` | Simultaneous PDF render slots (positive integer) |
| [`SNAPDOC_WARM_RENDERER`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/index.ts#L20) | `1` (warm) | Set to `0` to skip starting Chromium at server boot |
