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
3. Open `apps/server/src/config.ts` and change `DEFAULT_OWNER` from `'Local workspace'` to `'Platform docs'`.
4. Run the metadata unit tests in a second terminal:

```bash
npm test -w @snapdoc/server -- export-meta
```

Watch the `owner config` test fail because it expects `'Local workspace'`.

5. In `apps/server/test/export-meta.test.ts`, update the three `'Local workspace'` expectations under `owner config` to `'Platform docs'`, then run `npm test -w @snapdoc/server -- export-meta` again. All 10 tests pass.
6. Restart the server (`Ctrl+C`, then `npm start -w @snapdoc/server` — no web rebuild needed), click **Export PDF** again, and download the new PDF. Because the owner is part of the export cache key, snapdoc renders a fresh PDF stamped with `Platform docs`.
7. Revert your practice edit when finished:

```bash
git checkout -- apps/server/src/config.ts apps/server/test/export-meta.test.ts
```

## Folder map

| Path | What lives here | Start reading |
| --- | --- | --- |
| `apps/web/src/editor` | Tiptap editor, toolbar, slash menu, `ai/`, `flow/`, `outline/` | `Editor.tsx`, `ai/AiCard.tsx`, `ai/writingContext.ts` |
| `apps/web/src/annotate` | Konva screenshot editor, crop overlay, redaction review | `ImageEditor.tsx`, `AnnotatedImage.tsx` |
| `apps/web/src/sync` | Crash-safe autosave loop and revision conflict handling | `docSync.ts` |
| `apps/web/src/history` | Version history drawer, diff view, restore flow | `HistoryDrawer.tsx` |
| `apps/web/src/exports` | Background export tray and SSE listener | `ExportTray.tsx` |
| `apps/web/src/shell` | Header, Documents popover (New guide, Rename, Delete, Trash) | `TopBar.tsx`, `Sidebar.tsx` |
| `apps/server/src` | Fastify composition root, ports, `routes/`, `services/`, `adapters/` | `app.ts`, `ports.ts`, `services/export.ts`, `services/ai.ts` |
| `apps/server/test` | Unit, PDF, e2e, perf, load, chaos, and product-doc suites | `export-meta.test.ts`, `e2e/usability.e2e-suite.ts` |
| `packages/contracts/src` | Zod API schemas, route builders, AI and export budgets | `index.ts`, `ai.ts` |
| `packages/markdown/src` | `mdast` <-> ProseMirror codec, `blocks/`, `marks/`, `print/` | `codec.ts`, `writing.ts`, `print/index.ts` |
| `packages/annotate/src` | Edit-layer schema, tool registry (`tools/`), shared `compose()` | `tools/index.ts`, `tools/mask.ts` |
| `packages/flow/src` | `snapdoc-flow` parser, serializer, layout, and SVG scene | `model.ts`, `scene.ts` |

## One port and one adapter

Services depend only on interfaces in `apps/server/src/ports.ts`. Here is `ExportFiles` from `apps/server/src/ports.ts`:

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

The production adapter in `apps/server/src/adapters/fs-export-files.ts` validates the 64-character hex key and writes via a temp file + rename:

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

`apps/server/src/app.ts` constructs `new FsExportFiles(path.join(opts.dataDir, 'exports'))` and passes it to `ExportQueue`. Unit tests in `apps/server/test/export-meta.test.ts` pass `new MemoryExportFiles()` from `apps/server/test/fakes/index.ts` instead, exercising the exact same queue without touching disk.

## Add an annotation tool

1. Copy the structure of `packages/annotate/src/tools/mask.ts`: define a Zod item schema and call `defineTool` with a unique `type`, `order`, `label`, and `hotkey` using original image pixel coordinates.
2. Export it from `packages/annotate/src/tools/index.ts`. The toolbar, hotkeys, inspector presets, editor, and PDF compositor all discover tools from that file:

```ts
export { mask, type MaskItem } from './mask';
```

3. Run `npm run test:extend` to verify registry discovery on a scratch copy, then add pixel tests for your new tool.

## Add a verify suite

1. Add the test and npm script in the owning workspace, plus a forwarding script in the root `package.json` (follow `test:product-docs`).
2. Register an entry in `SUITES` and reference its id in `BRIEF` inside `scripts/verify.ts`.
3. Run `npm run verify -- --only=<your-id>` and inspect `verify-logs/<your-id>.log`.

Before committing, run `npm run typecheck`, `npm test`, `npm run build`, and `npm run verify`. `verify` forces `AI_ADAPTER=none`; tests that exercise AI inject `FakeAiAdapter`.

## Configuration

Set these environment variables before starting the server (read in `apps/server/src/index.ts`, `app.ts`, `config.ts`, and `adapters/ai-claude-cli.ts`).

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATA_DIR` | `data` (repo root) | Stores `docs/`, `app.db`, `exports/`, and `ocr-cache/` |
| `HOST` | `127.0.0.1` | Bind address for the Fastify server |
| `PORT` | `3000` | TCP port for the Fastify server |
| `AI_ADAPTER` | `claude` (`none` in tests) | `claude` (local CLI), `fake` (recorded demo), or `none` (hides AI controls) |
| `AI_MODEL` | `haiku` | Model alias passed to Claude CLI |
| `AI_MAX_CONCURRENT` | `2` | Max concurrent AI runs (`1` to `4`) |
| `CLAUDE_BIN` | Resolved on `PATH` | Explicit absolute path to the native `claude` binary |
| `OCR_ADAPTER` | `tesseract` | `tesseract` (local worker), `fake`, or `none` |
| `VERSION_IDLE_MS` | `60000` | Idle milliseconds before an automatic history version |
| `SNAPDOC_OWNER` | `Local workspace` | Owner printed on exported PDFs (up to 80 characters) |
| `EXPORT_CONCURRENCY` | `3` | Simultaneous PDF render slots (positive integer) |
| `SNAPDOC_WARM_RENDERER` | `1` (warm) | Set to `0` to skip starting Chromium at server boot |
