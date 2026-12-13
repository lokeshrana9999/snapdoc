# snapdoc

A markdown and screenshot editor with PDF export: write documents in a single-surface markdown editor, annotate and redact screenshots non-destructively, and export crisp, deterministic PDFs.

Status: the editor includes version history, smart redaction, process maps and optional AI for writing, summaries and selection edits.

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

## Writing with AI (optional)

Put the caret in plain text within a top-level paragraph and open **AI** in the toolbar, press Ctrl+J (Cmd+J on Mac), or confirm **Write with AI** from `/ai`. On an empty line, try **Draft a sign-in check**. **Write here** drafts paragraphs, headings or lists in an empty paragraph, and inserts a short plain phrase at the caret in a nonempty paragraph. To request a full summary, start on an empty paragraph in a document with existing prose, explicitly choose **Summarise document**, and optionally add a direction. If the document exceeds the summary budget, select a shorter passage and use **Shorten**.

Select text before opening **AI** to access **Rewrite**, **Shorten**, **Fix grammar** and **Turn into steps**. The first three work within one eligible paragraph or heading, including mixed formatting, inline code and links. The editor keeps link destinations local and restores marks from the selection. Turn into steps takes one whole plain top-level paragraph and proposes a numbered list.

The card shows a provisional stream, then a checked insertion or an Original and Suggestion pair. **Stop** aborts and clears the partial reply while keeping the request for **Retry**. **Discard** or Esc closes the card. **Edit prompt** lets you change a writing request and submit it again. An edit to the document makes any open draft stale. Retry or edit the submitted instruction against fresh context. **Accept** applies the proposal in one undo step, and only accepted output enters the document, autosave and export.

Install the Claude CLI and run `claude auth login` once. Snapdoc uses your signed-in CLI to send text to Claude for inference and stores no API keys. The status chip shows readiness and setup help. Each request sends the following:

| Action | Payload |
| --- | --- |
| Write here | Your instruction, title, preceding section heading, text on either side of the caret and nearby prose within the section, all within writing limits. |
| Summarise document | Your optional direction and the full eligible title, outline and prose, within summary limits. |
| Selection actions | The chosen action and selected text. |
| Process-map Generate and Change map | Your instruction, plus the current graph when changing a map. **From steps** uses numbered headings locally. |

**View text** shows the writing or summary context before submission. These projections exclude images, OCR, annotations, maps, code, tables and link destinations.

| Variable | Meaning |
| --- | --- |
| `AI_ADAPTER` | `claude` (default outside tests: the local Claude CLI), `fake` (recorded demo, below) or `none` (hides every AI control) |
| `AI_MODEL` | Model alias passed to the CLI (default `haiku`) |
| `AI_MAX_CONCURRENT` | Runs at once, 1 to 4 (default 2); more wait briefly, then answer "busy" |
| `CLAUDE_BIN` | Path to the `claude` executable if it is not on your `PATH` |

### 30-second demo (no Claude, no network)

Demo mode replays recorded writing prompts, a summary and selection actions on the example paragraph. The **AI demo** chip offers copy controls for those inputs. PowerShell:

```
$env:AI_ADAPTER = 'fake'
npm start
```

POSIX shell:

```
AI_ADAPTER=fake npm start
```

Then, in a document at http://127.0.0.1:3000:

1. Click **AI demo** and press **Copy writing prompt**. Start on an empty paragraph, confirm `/ai`, paste **Draft a sign-in check** and press **Generate**.
2. Review **Verify access** and its two numbered steps. Press **Accept**, then Ctrl+Z to undo the insertion.
3. To try the summary, create `docs/writing-demo/document.md` under your chosen data directory with just `Open Settings. Select Sign in.` as its contents. Open that document, press Home then Enter at the start of its paragraph, and move up to the new empty line. Open **AI**, choose **Summarise document**, leave the direction blank and generate. The recorded reply is **Users sign in from Settings.**
4. For a selection edit, use **Copy example paragraph** in the demo chip, paste it, select the whole paragraph and choose **AI** then **Turn into steps**. Accept the five-step preview, then undo to restore the paragraph.

`npm run verify` forces `AI_ADAPTER=none`. The writing, selection, flow and performance browser tests inject a fake adapter where they exercise AI.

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
