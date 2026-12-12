# snapdoc

A markdown and screenshot editor with PDF export: write documents in a single-surface markdown editor, annotate and redact screenshots non-destructively, and export crisp, deterministic PDFs.

Status: phases 0-7 done (scaffold and spikes, markdown editor, screenshot editor, PDF export, export queue, inline AI, version history, smart redaction and extra tools, editor craft and the Trupeer look).

## Start

Requires Node 24 (npm 11).

```
npm install
npm start
```

Open http://127.0.0.1:3000. On first boot the three sample documents in `assignment/samples/` are copied into `data/` (gitignored); everything you write is stored there: markdown files on disk, edit layers and versions in SQLite (`data/app.db`). Delete `data/` to start over.

Development with hot reload: `npm run dev` (Vite on http://localhost:5173, API on 3000).

## Docs (written in snapdoc)

snapdoc documents itself. Four docs ship as snapdoc documents in `docs/product/` and appear in the app's document list on first start, next to the samples. Open them in the app, or read the exported PDFs:

| Doc | In the app | PDF |
| --- | --- | --- |
| How snapdoc works (product tour, annotated screenshots) | `docs/product/10-how-snapdoc-works` | [docs/pdf/10-how-snapdoc-works.pdf](docs/pdf/10-how-snapdoc-works.pdf) |
| Architecture (ports and adapters, packages, request flows) | `docs/product/11-architecture` | [docs/pdf/11-architecture.pdf](docs/pdf/11-architecture.pdf) |
| Major technical decisions | `docs/product/12-technical-decisions` | [docs/pdf/12-technical-decisions.pdf](docs/pdf/12-technical-decisions.pdf) |
| Code overview (folder map, a port and an adapter, adding a tool or a verify suite) | `docs/product/13-code-overview` | [docs/pdf/13-code-overview.pdf](docs/pdf/13-code-overview.pdf) |

`npm run test:product-docs` checks that they round-trip, open and export cleanly. `SNAPDOC_WRITE_DOC_PDFS=1 npm run test:product-docs` rewrites the PDFs.

## Writing

Markdown shortcuts work as you type (`## ` for a heading, `- ` for a list, `1. `, `[ ] `, `> `, three backticks). Type **/** at the start of a line (or after a space) for the block menu: Text, Heading 1-3, Bulleted, Numbered and Task list, Quote, Code block, Table, Divider, Image. Keep typing to filter (`/tab`, `/todo`, `/hr`), arrows to move, Enter or Tab to insert, Esc to close. The **On this page** outline on the right lists the document's headings; click one to jump there, and the section you are reading is highlighted as you scroll (hidden on windows narrower than 1024 px).

Exported PDFs carry a bookmark per heading (nested by level, titled with the heading's exact text) and a "Page X of Y" footer on every page.

The colours and radii follow trupeer.ai (read from the live site's computed styles; see the comment at the top of `apps/web/src/index.css`): warm near-black ink, cream surfaces, the sage primary button.

## Version history

**History** in the top bar opens one timeline for text edits, image edits and exports. Versions are taken automatically after 60 s without changes (`VERSION_IDLE_MS` to change it) and when you close the image editor after a change, when you press **Save version**, on every PDF export and restore, and when a document is first opened or edited on disk. Identical states are never stored twice: each version is a content address of the text plus every image's original and edit layer, the same manifest the PDF export uses.

Pick a version to see what restoring it would change: a line diff of the text and, per image, which annotations come back or go. **Preview** shows the version read-only with its images composited from that version's own edits. **Restore this version** brings back text and image edits in one transaction; your state before it is saved as a version first, so the **Undo** in the banner returns to it.

## Screenshot tools and smart redaction

The image editor's tools, with their keys: **V** select, **R** rectangle, **O** ellipse, **A** arrow, **T** text, **B** blur, **N** step number (click; numbers count up 1, 2, 3 from the highest step on the image), **S** spotlight (drag a box; the rest of the image is dimmed), **C** crop. Hold Shift while drawing to keep the tool. Three style presets in the inspector (**Classic**, **Highlight**, **Subtle**) set the colour, stroke width and text size for new shapes, and restyle the selected shape.

**Suggest redactions** in the editor's top bar reads the image's text and proposes boxes over email addresses, IBANs, card numbers (Luhn-checked), tax IDs, phone numbers and key-like strings (`*_secret_*`, `sk-...`, `AKIA...`, `ghp_...`, JWTs, bearer tokens, credentialed URLs, long random tokens). Each suggestion shows as a dashed box on the image and a row in the inspector: **Mask** it, **Dismiss** it, tick several and **Mask selected**, or **Mask all** (one undo step). Nothing is drawn until you accept; accepted boxes are opaque mask items (flat `#263638`) you can move, resize or delete, and they are flattened into the exported image.

Text recognition is local: tesseract.js runs in a worker thread inside the snapdoc server with its English data from `node_modules`, so no image or text leaves your machine and nothing is downloaded at run time. The first scan starts the worker (about 0.5 s); a 2560x1440 screenshot takes about 2.5 s; asking again for the same image is instant (cached by its sha256). The recognised text never leaves the server either: the browser only receives the kind and box of each suggestion. On sample 03 it finds the IBAN, the PAN and the ERP webhook key (plus the owner's email and the Stripe customer ID).

| Variable | Meaning |
| --- | --- |
| `OCR_ADAPTER` | `tesseract` (default), `fake` (canned words for sample 03, no OCR engine) or `none` (Suggest redactions answers "turned off") |

Adding an annotation tool is one file in `packages/annotate/src/tools/` and one `export { tool, type ToolItem } from './tool';` line in its `index.ts`: the toolbar, hotkey, inspector presets, editor and PDF compositor all read the registry (`npm run test:extend` proves it on a scratch copy).

## Inline AI (optional)

Select text in the editor and open **AI** in the toolbar (or press Ctrl+J) for four actions: **Rewrite**, **Shorten**, **Fix grammar** and **Turn into steps** (one whole plain paragraph becomes a numbered list). Nothing changes until you say so: the result is previewed on a card next to the selection, with the original beside it, and only **Accept** edits the document. **Discard**, Esc and **Cancel** change nothing, typing in the document while a run is in flight retires it, and one Ctrl+Z undoes an accepted suggestion on its own. Export and saving only ever see the real document, never a pending suggestion.

It uses your own signed-in Claude CLI: install it and run `claude auth login` once. Snapdoc stores no API keys and has no sign-in of its own. The selected text (and only that) is sent to Claude through the CLI when you run an action, and nothing is sent until then. The status chip in the top bar says whether AI is ready and how to fix it if not. Without the CLI the editor, saving and PDF export work exactly as before.

| Variable | Meaning |
| --- | --- |
| `AI_ADAPTER` | `claude` (default outside tests: the local Claude CLI), `fake` (recorded demo, below) or `none` (hides every AI control) |
| `AI_MODEL` | Model alias passed to the CLI; default is each action's own choice |
| `AI_MAX_CONCURRENT` | Runs at once, 1 to 4 (default 2); more wait briefly, then answer "busy" |
| `CLAUDE_BIN` | Path to the `claude` executable if it is not on your `PATH` |

### 30-second demo (no Claude, no network)

Demo mode replays recorded examples and calls no model: the chip says **AI demo**, and any text other than the one example paragraph gets an "only knows its recorded example" message. PowerShell:

```
$env:AI_ADAPTER = 'fake'
npm start
```

POSIX shell:

```
AI_ADAPTER=fake npm start
```

Then, in a document at http://127.0.0.1:3000:

1. Click the **AI demo** chip in the top bar and press **Copy example paragraph** (this does not touch the document).
2. Click at the end of a document, start a new paragraph and paste.
3. Select the whole pasted paragraph, then **AI** > **Turn into steps**.
4. Read the preview (original and a 5-step list), then **Accept**. The paragraph is now a real numbered list.
5. Edit a step, then press Ctrl+Z (undoes your edit) and Ctrl+Z again (the original paragraph is back).

The ordinary `npm install && npm start` path is unchanged. `npm run verify` forces `AI_ADAPTER=none`, and only the AI browser suite injects a fake adapter (scripted replies, plus the recorded demo), so the tests never call a real agent.

## Tests

| Command | What it proves |
| --- | --- |
| `npm run test:roundtrip` | markdown -> editor -> markdown is byte-identical for the 3 samples and 44 fixtures, and a fixed point for everything else |
| `npm run test:compositor` | golden pixels per annotation tool, crop/reset, transparency, redaction fails closed, and Konva-vs-`compose()` parity (0 differing pixels; needs `npx playwright install chromium` once) |
| `npm run test:server` | save protocol (revisions, conflicts, no-op saves), seed, uploads, edit layers, path safety, version history (dedupe, diff, restore and undo, rollback on a failed write) |
| `npm run test:history` | in a browser: edit text and blur an image, change both, restore the earlier version (both come back), Undo (later state back), reload; needs `npm run build` first |
| `npm run test:redact` | in a browser with real OCR: Suggest redactions on sample 03 covers the IBAN, PAN and ERP key, Mask all saves them as one undo step; N and S place auto-numbered steps and a spotlight; needs `npm run build` first |
| `npm run test:demo` | in a browser: the 2-minute demo script end to end on sample 03 (headings and a list as you type, a table from the slash menu, the outline, a pasted screenshot, Suggest redactions with real OCR, steps, arrow, crop, undo/redo, reload, reset crop, move a callout, export while typing, PDF bookmarks and footers, history restore and Undo); needs `npm run build` first |
| `npm run test:extend` | a scratch copy of the annotate package gains a tool from one file plus one index line, and registry, hotkey, toolbar order, presets and `compose()` all pick it up |
| `npm test` | all workspaces |

## Repo map

| Path | What |
| --- | --- |
| `apps/web` | React SPA: `editor/` (Tiptap surface), `annotate/` (screenshot editor), `sync/` (crash-safe save loop), `history/` (version drawer), `shell/` |
| `apps/server` | Fastify + SQLite + files on disk |
| `packages/contracts` | zod API types shared by web and server |
| `packages/markdown` | own mdast <-> ProseMirror codec and block registry (one file per block) |
| `packages/annotate` | edit-layer schema, tool registry (one file per tool), pure `compose()` |
| `spikes/` | throwaway phase-0 spikes; results in `docs/DECISIONS.md` |
| `docs/DECISIONS.md` | spike results and the decisions they locked |
| `plans/` | full plan, phases, phase 0-2 breakdown and progress log |
| `assignment/` | the brief and the sample documents (kept byte-identical) |
