# snapdoc

![Snapdoc finished guide](docs/product/10-how-snapdoc-works/images/finished-guide.png)

A local-first Markdown and screenshot editor with optional AI writing, process maps, local OCR redaction, version history, and deterministic PDF export.

**Demo video (2:29):** [watch or download snapdoc-demo.mp4](https://github.com/lokeshrana9999/snapdoc/releases/download/demo-video/snapdoc-demo.mp4) · [release page](https://github.com/lokeshrana9999/snapdoc/releases/tag/demo-video)  
**Submission links:** [docs/SUBMISSION.md](docs/SUBMISSION.md) · **1-page architectural note:** [docs/NOTE.md](docs/NOTE.md)

## Start

Requires **Node 24** and **npm 11**.

1. Install dependencies (~75 s; npm 11 warnings about unreviewed install scripts for `better-sqlite3`, `esbuild`, and `tesseract.js` are harmless and need no approval):

   ```bash
   npm install
   ```

2. Install Playwright's Chromium binary once (if not already present on your machine) so PDF exports and browser tests work:

   ```bash
   npx playwright install chromium
   ```

3. Build the web app and start the server:

   ```bash
   npm start
   ```

Wait for the `"Server listening"` log line (first start builds the web bundle and warms Chromium, ~20 s), then open the printed URL (default `http://127.0.0.1:3000`).

On first boot, snapdoc seeds the three assignment samples (`assignment/samples/`) and four self-documented product guides (`docs/product/`) into `data/` (gitignored). Documents live as plain Markdown files under `data/docs/`, with edit layers, version manifests, and export jobs in SQLite (`data/app.db`). Delete `data/` to start fresh. To use a custom port or separate empty data directory, set `PORT` and `DATA_DIR` before `npm start` (and use that port in browser and status URLs):

- PowerShell: `$env:PORT = '3300'; $env:DATA_DIR = '.tmp-data'; npm start`
- POSIX: `PORT=3300 DATA_DIR=.tmp-data npm start`

**First PDF export:** open a document (for example, sample 01), click **Export PDF**, wait for **Ready** in the **PDF exports** tray, and click **Download** (PDFs do not auto-download).

Development with hot reload (`http://localhost:5173` for Vite, `http://127.0.0.1:3000` for Fastify):

```bash
npm run dev
```

**Why there is no hosted demo:** snapdoc runs local-first with zero stored API keys (AI uses your own signed-in local Claude CLI), local `tesseract.js` OCR so raw screenshots never leave your machine, and plain files on disk.

## Local AI setup (humans and coding agents)

Full setup, environment variables, route guards, and test recipes live in [AGENTS.md](AGENTS.md) ([CLAUDE.md](CLAUDE.md) points there too).

### 1. 30-second recorded demo (`AI_ADAPTER=fake`, no Claude CLI, no network)

PowerShell:

```powershell
$env:AI_ADAPTER = 'fake'
npm start
```

POSIX shell:

```bash
AI_ADAPTER=fake npm start
```

Check server and AI status in a second terminal:

PowerShell:

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/ai/status
Invoke-RestMethod http://127.0.0.1:3000/api/health
```

POSIX shell:

```bash
curl -s http://127.0.0.1:3000/api/ai/status
curl -s http://127.0.0.1:3000/api/health
```

In the editor at `http://127.0.0.1:3000`:

1. **Write at the cursor:** click the top-bar **AI demo** chip and press **Copy writing prompt**. Move to an empty plain paragraph (at the end of sample 01, press `Ctrl+End` then `Enter` twice to leave the checklist), press `Ctrl+J` (or type `/ai`) to confirm the writing prompt opens, paste `Draft a sign-in check`, and press **Generate**. Wait for **Ready to review**, press **Accept**, and press `Ctrl+Z` to undo in one step.
2. **Transform a selection:** click **Copy example paragraph** in the **AI demo** chip, paste it, select the whole paragraph, open **AI**, and choose **Turn into steps** (or **Rewrite**, **Shorten**, **Fix grammar**). Press **Accept**, then `Ctrl+Z`.
3. **Generate a process map:** on an empty line, type `/flow`, pick **Generate with AI**, enter any instruction (or use `retry` / `support` to change an existing map), review the preview, and press **Accept**.
4. **Summarise a document:** create a guide with only `Open Settings. Select Sign in.`, add an empty line above it, open **AI**, choose **Summarise document** with a blank direction, and generate (recorded reply: `Open Settings and select Sign in.`).

### 2. Live local AI (`AI_ADAPTER=claude`, default outside tests)

Install the Claude CLI and sign in once (snapdoc never asks for or stores API keys):

```bash
npm install -g @anthropic-ai/claude-code
claude auth login
npm start
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `AI_ADAPTER` | `claude` (`none` in tests) | `claude` (local CLI), `fake` (recorded demo), or `none` (hides all AI controls) |
| `AI_MODEL` | `haiku` | Model alias passed to Claude CLI |
| `AI_MAX_CONCURRENT` | `2` | Max concurrent AI runs (`1` to `4`) |
| `CLAUDE_BIN` | Resolved on `PATH` | Explicit absolute path to native `claude` / `claude.exe` (wrappers refused) |
| `OCR_ADAPTER` | `tesseract` | `tesseract` (local worker), `fake` (sample 03 words), or `none` (disables OCR) |

Disable AI completely with `AI_ADAPTER=none` (PowerShell: `$env:AI_ADAPTER = 'none'; npm start`; POSIX: `AI_ADAPTER=none npm start`). Run browser tests with `npm run test:e2e` and the full proof suite with `npm run verify` (`verify` forces `AI_ADAPTER=none`, while browser AI suites inject `FakeAiAdapter`).

## Prove it

### Quick checks (standalone commands)

Run any of these directly without running the full suite (example timings measured on a clean clone):

```bash
npm run test:extend        # ~4 s  — adding an annotation tool is 1 file + 1 index line
npm run build              # ~7 s  — production web bundle
npm run test:parity        # ~8 s  — Konva stage vs compose() 0-pixel parity in Chromium
npm run test:flow          # ~8 s  — snapdoc-flow model, layout, SVG scene, Markdown block
npm run test:compositor    # ~9 s  — image compositor golden pixels and redaction checks
npm run test:roundtrip     # ~14 s — Markdown <-> editor byte-identity on 3 samples + 44 fixtures
npm run test:redact        # ~21 s — local OCR Suggest redactions 3/3 on sample 03
npm run typecheck          # ~22 s — TypeScript check across all 6 workspaces
npm run test:product-docs  # ~32 s — 4 self-documented guides round-trip, seed, and export
npm run test:load          # ~34 s — 20 concurrent forced exports while saving
npm test                   # ~87 s — 2,600 unit and API tests across 124 files
```

See [AGENTS.md](AGENTS.md#verification-and-test-commands) for the full command table.

### Full verification (`npm run verify`)

`npm run verify` runs all 22 suites (~21 min) covering all 27 brief lines and writes logs to `verify-logs/` plus `verify-logs/verify-table.md`. The `Suite` column below lists `verify` suite IDs (run a subset with `npm run verify -- --only=roundtrip,load`), with example timings from one full run:

- **Unit & API suite (`npm test`):** 2,600 tests passed across 124 files (`@snapdoc/annotate` 231, `@snapdoc/flow` 509, `@snapdoc/markdown` 408, `@snapdoc/server` 677, `@snapdoc/web` 775).
- **Load test (`npm run test:load` — 20 concurrent forced exports while saving every 200 ms):**
  - Exports: **20 of 20 done** (0 failed) in **12.5 s** (concurrency cap 3, peak running 3, peak queued 17)
  - Render time: **p50 1648 ms**, **p95 2018 ms**
  - Concurrent saves (61 saves): **p50 28.1 ms**, **p95 52.7 ms**, max 100.5 ms (budget < 100 ms p95)
  - Server event-loop lag p99: **42.43 ms** raw (**31.13 ms** over 11.3 ms idle baseline; budget < 50 ms over idle; 3 of 46 windows over budget)
  - Peak RSS: **502 MB**, 1 Chromium launch, 0 leftover processes
- **Determinism (`npm run test:determinism`):** 10/10 passed — 3 forced exports plus 1 post-restart export of each sample (and edited sample 03) yield identical SHA-256 hashes.
- **Smart redaction (`npm run test:redact` + `spikes/ocr/RESULT.md`):** 3/3 targets found on sample 03 (`2560x1440`) with local `tesseract.js` in 2.6–2.8 s `recognize()` (+ ~0.5 s worker init), cached by SHA-256 thereafter.

| Suite | Scope | Result | Example time |
| --- | --- | --- | --- |
| `roundtrip` | Markdown <-> editor byte-identity on 3 samples + 44 fixtures | PASS | 11 s |
| `flow` | `snapdoc-flow` model, layout, SVG scene, and Markdown block | PASS | 6 s |
| `compositor` | Image compositor golden pixels and fail-closed redaction | PASS | 6 s |
| `parity` | Konva stage vs `compose()` 0-pixel parity in Chromium | PASS | 5 s |
| `extend` | Adding an annotation tool is 1 file + 1 index line | PASS | 3 s |
| `unit` | 2,600 unit and API tests across all 5 workspaces | PASS | 72 s |
| `pdf` | PDF structure, sharpness, selectable text, bookmarks, footers on samples | PASS | 48 s |
| `pagination` | No split screenshots or orphaned headings across pagination torture docs | PASS | 36 s |
| `flow-pdf` | Process maps print as unclipped vector SVG | PASS | 8 s |
| `determinism` | Identical PDF bytes across 3 forced runs + post-restart run | PASS | 127 s |
| `load` | 20 concurrent forced exports while saving every 200 ms | PASS | 27 s |
| `chaos` | Kill Chromium, kill server, and render timeout recovery | PASS | 31 s |
| `e2e` | Browser end-to-end: editor, AI writing, AI transforms, annotate, export | PASS | 321 s |
| `history` | Version history restore of text + blur, then one-click Undo (browser) | PASS | 25 s |
| `redact` | Suggest redactions 3/3 on sample 03 with real local OCR (browser) | PASS | 19 s |
| `flow-editor` | Process map editing by hand, from steps, and with AI review (browser) | PASS | 102 s |
| `motion` | Trace design, reduced motion, keyboard-only, 1440/390 layout, 60 Hz frames | PASS | 133 s |
| `paper` | Frozen export metadata, "Page X of Y" footer, bookmark destinations | PASS | 25 s |
| `product-docs` | 4 self-documented guides round-trip, seed, open, and export cleanly | PASS | 35 s |
| `maintenance` | Screenshot swap keeps annotations; opaque privacy masks flatten | PASS | 90 s |
| `demo` | Full end-to-end demo script on sample 03 (browser) | PASS | 43 s |
| `perf` | Render, outline-scan, keystroke/pan frame, and streaming perf budgets | PASS | 66 s |

## Requirement map

| Requirement | Code path | Proving suites |
| --- | --- | --- |
| Single-surface Markdown editor (headings, lists, links, quotes, code, tables) | `apps/web/src/editor/`, `packages/markdown/src/` | `roundtrip`, `e2e` |
| Image insert by upload, drag, or paste; persisted as Markdown on disk | `apps/web/src/editor/`, `apps/server/src/routes/images.ts`, `adapters/fs-doc-files.ts` | `unit`, `e2e` |
| In-place non-destructive screenshot editor (shapes, text, blur, mask, step, spotlight, crop, undo/redo) | `apps/web/src/annotate/`, `packages/annotate/src/tools/` | `compositor`, `parity`, `e2e`, `maintenance` |
| Crisp, unsplit, selectable, deterministic PDF exports with bookmarks and footers | `apps/server/src/adapters/playwright-renderer.ts`, `pdf/postprocess.ts`, `packages/markdown/src/print/` | `pdf`, `pagination`, `determinism`, `paper` |
| Async export queue resilient under 10+ concurrent exports and crashes | `apps/server/src/services/export-queue.ts`, `adapters/worker-renderer.ts`, `routes/events.ts` | `unit`, `load`, `chaos`, `e2e` |
| Local version history (inspect diff, preview, restore text + images, undo) | `apps/server/src/services/versions.ts`, `manifest.ts`, `apps/web/src/history/` | `unit`, `history` |
| Local AI writing, summaries, selection transforms, and process maps behind `AiPort` | `apps/server/src/services/ai.ts`, `adapters/ai-claude-cli.ts`, `apps/web/src/editor/ai/`, `packages/flow/` | `unit`, `e2e`, `flow`, `flow-editor`, `flow-pdf`, `perf` |
| Smart redaction via local OCR returning only `{ kind, box }` + opaque masks | `apps/server/src/adapters/ocr-tesseract.ts`, `services/redact/`, `packages/annotate/src/tools/mask.ts` | `unit`, `redact`, `maintenance` |
| Extensible 1-file + 1-line tool registry | `packages/annotate/src/define.ts`, `tools/index.ts`, `registry.ts` | `extend`, `parity` |
| Craft: slash menu, scroll outline, Trace design, self-documentation | `apps/web/src/editor/slash/`, `outline/`, `docs/product/` | `unit`, `demo`, `motion`, `product-docs`, `perf` |

## Architecture and docs

```
+----------------------------------------------+
| Browser (apps/web: Tiptap, Konva, Flow)      |
+----------------------------------------------+
                       |
                       v
+----------------------------------------------+
| Fastify routes & services (apps/server)      |
+----------------------------------------------+
       |                |               |
       v                v               v
+-------------+  +-------------+  +------------+
| data/docs   |  | Worker +    |  | Local AI & |
| & SQLite    |  | Chromium    |  | OCR ports  |
+-------------+  +-------------+  +------------+
```

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — package boundaries, ports/adapters map, storage layout, AI and export request flows
- [docs/EXTENDING.md](docs/EXTENDING.md) — pairing-round recipes: add an annotation tool, Markdown block, `AiPort` adapter, or verify suite
- [docs/NOTE.md](docs/NOTE.md) — one-page architectural note (decisions, numbers, limits, next steps, AI agent workflow)
- [docs/DECISIONS.md](docs/DECISIONS.md) — phase-0 spike results and locked technical decisions
- [docs/SUBMISSION.md](docs/SUBMISSION.md) — all submission links and deliverables
- **Self-documented product guides** (editable in `docs/product/`, exported PDFs in `docs/pdf/`):
  - [How snapdoc works](docs/pdf/10-how-snapdoc-works.pdf) (`docs/product/10-how-snapdoc-works`)
  - [Architecture](docs/pdf/11-architecture.pdf) (`docs/product/11-architecture`)
  - [Major technical decisions](docs/pdf/12-technical-decisions.pdf) (`docs/product/12-technical-decisions`)
  - [Code overview](docs/pdf/13-code-overview.pdf) (`docs/product/13-code-overview`)

## Known limits

- Annotation text on screenshots is rasterized into the composited image in PDF exports (not a selectable PDF text layer).
- Ultra-tall screenshots (narrower than ~1:3.5 aspect ratio) scale down to fit the 230 mm A4 page cap.
- Storage is single-process local SQLite (`data/app.db`); there is no multi-server sync.
- Local OCR ships English training data (`@tesseract.js-data/eng`) and can miss low-contrast text, so writers still review screenshots before exporting.
- Automated AI tests run against `FakeAiAdapter` to verify plumbing, budgets, and safety—not live model prose quality.
- `snapdoc-flow` process maps are capped at 12 nodes and 18 edges on a 4x3 grid.
