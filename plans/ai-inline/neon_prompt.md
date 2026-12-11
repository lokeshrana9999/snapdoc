# Brief for Neon: plan inline AI for snapdoc, powered by the local Claude CLI

Do not read any files or run any commands. Everything you need is inlined below. Write your answer as one markdown document and nothing else.

## Who and when

snapdoc is a take-home for a Full Stack Developer role at Trupeer: a Typora-style markdown editor (Tiptap v3), a non-destructive screenshot editor (Konva for interaction, a tool registry with one shared `draw()` used by Konva and `compose()`), and deterministic 4K PDF export. Phases 0-2 (codec, editor, save loop, screenshot editor) are merged. Phases 3-4 (PDF renderer, export queue, proof suite) are P0 and are being built now by another agent; they always come first. Today is Sat 2026-12-12; submission is due Mon 2026-12-14 by 15:00. Hours are agent-assisted hours.

Stack: Node 24, strict TypeScript, npm workspaces, React 19 + Tiptap v3, Konva, Zustand, Fastify 5, better-sqlite3, Playwright, Vitest, tesseract.js (local OCR, spike S4 passed). The original plan rejected LLM features ("need keys, non-deterministic"). The new idea: no keys and no paid APIs, because AI goes only through the user's locally installed and signed-in Claude Code CLI (`claude -p`, headless), spawned by the Fastify server. If `claude` is missing or not signed in, the AI features hide and the rest of the app is unaffected. A reviewer who clones the repo may not have `claude` at all.

## The task

Write an implementation plan for inline AI in both editors.

Markdown editor (Tiptap), candidate features: selection actions (rewrite, shorten, fix grammar, explain), continue writing, a slash command (`/ai ...`), turning a pasted screenshot into numbered steps, and diff-style accept/reject of every AI change.

Screenshot editor (Konva EditLayer), candidate features: AI-suggested redactions (we already have tesseract OCR from spike S4), auto-callouts or arrows from a prompt ("highlight the Save button"), alt text and captions, "describe this screenshot" into markdown. Hard rule: AI output lands as normal editable EditLayer items (rect, ellipse, arrow, text, blur, and later step), never baked pixels, and goes through the store's `addItem`/history so one undo removes an AI batch.

The plan must cover, each as its own section:

1. Architecture as a port/adapter: an `AiPort` interface in the server, the Claude CLI as one adapter, a fake adapter for tests. Streaming via `--output-format stream-json` from the CLI, relayed to the browser over SSE (note: the export queue plans one SSE stream per tab for job events; decide whether AI shares it or uses a per-request streamed response, with the 6-connections-per-host limit in mind).
2. Prompts and context assembly per feature: what context goes in (selection, surrounding blocks, document outline, image, OCR words), size caps, system prompts, and the output contract (free text vs `--json-schema` structured output). Prompts live in one place, versioned, testable.
3. How images reach the CLI (see the verified facts below).
4. Cancellation, concurrency limits, timeouts, and process cleanup (Windows included).
5. Availability: detecting `claude` installed and signed in; what the UI shows; caching the probe; the core app unaffected.
6. Security: no shell injection, file access scoped (ideally none), prompt injection from document or screenshot content, no secrets in logs, localhost only.
7. Determinism and tests: a fake adapter with recorded fixtures, contract tests, an opt-in live smoke test; how AI features stay out of the PDF determinism guarantees (they only produce ordinary content the user accepts).
8. UX for each feature, concretely: trigger, loading state, streaming display, accept/reject, undo, error states.
9. A cut list ranked by value per hour, given the deadline and that phases 3-4 come first, with a clear "ship this much" line and hour guesses per item.
10. Risks and open decisions for the candidate (direction choices with no option pre-marked; reversible details with a recommendation).

Be concrete: name files and modules in the existing layout, show TypeScript interfaces, show the exact CLI argv. Keep it to what a strong engineer can build in the time; say where you would cut. Flag anything you are unsure about as unverified rather than guessing.

One problem to think hard about: the model's pixel coordinates from vision are approximate, but redaction boxes and callouts must land exactly on UI elements. We already have tesseract word boxes in native pixels (see S4 result). Propose how the two combine.

## Verified facts about the Claude CLI on this machine (Claude Code 2.1.336, Windows 11)

Checked by running it on 2026-12-12; treat these as ground truth.

- `claude -p` (print mode) with `--output-format stream-json` requires `--verbose`. `--include-partial-messages` adds `stream_event` lines carrying raw API events (`content_block_delta` with `text_delta`, or `input_json_delta` when structured output is on). The final line is `{"type":"result","subtype":"success","result":"...","duration_ms":...,"total_cost_usd":...,"is_error":false}`.
- `--input-format stream-json` reads user messages as JSON lines on stdin: `{"type":"user","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"..."}},{"type":"text","text":"..."}]}}`. Verified: a 2560x1440 PNG sent this way was described correctly, with no tools enabled. So images need no file on disk and no file tools.
- There is no `--image` flag. The other route would be a file path plus the Read tool (`--tools Read --add-dir <dir>`), which needs file access.
- `--tools ""` disables all built-in tools. But on its own it still loads the user's MCP servers, hooks, plugins and CLAUDE.md: the first probe took 23 s wall (8.7 s API) and cost 0.33 USD-equivalent because of the user's large config.
- Isolated flag set that works: `claude -p --safe-mode --strict-mcp-config --setting-sources "" --tools "" --no-session-persistence --model haiku --input-format stream-json --output-format stream-json --verbose --include-partial-messages --json-schema '<schema>' --system-prompt '<prompt>'`. Measured: 5.0 s wall for a one-sentence rewrite (1.6 s API), init lists only the `StructuredOutput` tool, no hooks run. With `--json-schema` the answer arrives as a `tool_use` of `StructuredOutput` (streamed as `input_json_delta`), and `result` holds the JSON string.
- `--bare` would skip config too, but it only accepts `ANTHROPIC_API_KEY` (OAuth and keychain are never read), so it breaks subscription sign-in. Do not use it.
- Other relevant flags: `--model <alias|id>` (aliases `haiku`, `sonnet`, `opus`, `fable`), `--fallback-model`, `--effort low|medium|high|xhigh|max`, `--max-budget-usd` (print mode), `--append-system-prompt`, `--permission-mode` (`dontAsk`, `plan`, ...), `--permission-prompts none` (anything that would prompt is denied), `--restricted` (removes code-running tools, confines file tools to working dirs, ignores user/project settings).
- `claude auth status` prints JSON by default, e.g. `{"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty", ...}`. `claude --version` prints `2.1.336 (Claude Code)`.
- On Windows `claude` on PATH is an npm shim: `claude.cmd`/`claude.ps1` that runs `node_modules\@anthropic-ai\claude-code\bin\claude.exe`. Node refuses to spawn `.cmd`/`.bat` without `shell: true` (CVE-2024-27980 fix), and `shell: true` reopens injection. So the adapter must resolve the real `claude.exe` (or a `CLAUDE_BIN` env override) and spawn it with `shell: false`, prompt text only on stdin, never in argv.
- Each call is a fresh process: ~3-4 s of process start overhead even isolated. Keeping one long-lived process per session with `--input-format stream-json` (multiple user messages) is possible but unverified for concurrency.

---


## File: assignment/ASSIGNMENT.md

~~~~markdown
# Trupeer: Markdown & Screenshot Editor (take-home)

Source: email from Trupeer (Full Stack Developer role, Round 2), received 2026-12-11. Original PDF and samples zip are in this folder.

**Deadline:** 3 days from receipt, ie by 2026-12-14.
**Submit:** one doc with all links (repo, deployed app if any, other deliverables), then the Google Form: https://forms.gle/aAEq4ydcrUPFrNae7
**Next rounds:** assignment discussion, then a live pairing session on this repo adding a small change with AI tools, then leadership.

## Brief

Standalone web app: write documents in markdown, edit the images inside them, download as PDF. A small, focused product a team relies on daily. Judged on product craft, reliability and engineering judgment over feature count. AI tools encouraged. ~1 focused day. No auth or cloud needed; local persistence is fine.

### 1. Markdown editor
- Single-surface rich editor, markdown formats inline as you type (Notion / Linear / Typora style, not split preview).
- Headings, lists, links, blockquotes, inline and fenced code, tables.
- Insert images at the cursor by upload, drag, or clipboard paste.
- Documents persisted as markdown in the backend. Reload never loses work.

### 2. Screenshot editor
- Click any screenshot in a document and edit it in place.
- Tools: shapes, text, blur, crop, with undo/redo.
- Images and edits saved non-destructively in the backend. On reopen: every annotation movable/editable/deletable; crops adjustable or resettable.

### 3. PDF download
- No screenshot split across pages; no orphaned heading at a page bottom.
- Screenshots stay sharp, including large hi-res ones.
- Text selectable and copyable.
- Annotations and crops in exactly the position shown in the editor.
- Repeated exports of the same doc are visually and structurally identical.
- Export is async: trigger, keep editing, download when ready.
- Holds up under load: 10+ concurrent exports all complete cleanly without crashing or degrading the editor.

### Bonus (high signal)
- Local version history: inspect and revert, covering text and images and all their changes.
- Trupeer design language (www.trupeer.ai).

### Provided samples (`samples/`)
- `01-sso-onboarding-guide`: 3 images.
- `02-webhook-delivery-runbook`: long multi-section doc, includes `delivery-logs-4k.png` (large hi-res).
- `03-checkout-visual-audit`: includes `checkout-fullpage-tall.png` (very tall).
Hard cases: code blocks, tables, headings near page boundaries. App must open them cleanly and their PDFs must meet every requirement above.

### Evaluation
- Product & UX craft.
- Correctness under hard cases (incl. after edits/crops/annotations).
- Reliability: edge cases, state consistency, concurrent exports.
- Code & architecture: clean, structured, easy to extend.

### Deliverables
- Repo link with one-command start for the full app.
- Short note: key architectural decisions and tradeoffs; what doesn't work yet / what's next.
~~~~

## File: plans/ambitious-plan.md

~~~~markdown
# Ambitious plan: Trupeer markdown + screenshot editor

Written 2026-12-11. Baseline it builds on: `triage/neon_triage.md`. Hours are guesses, in agent-assisted hours.

## 1. Pitch

- A small docs tool for people who write step-by-step guides from screenshots (Trupeer's own use case): write, annotate, redact, export.
- Three ideas carry it: **every export renders an immutable version**, **every annotation tool and markdown block is one file in a registry**, and **every claim in the brief has a command that proves it**.
- Product moments beyond the brief: one-click "Suggest redactions" (local OCR finds the IBAN, PAN and secret key in sample 03), numbered step callouts, a history timeline where PDFs, text edits and image edits sit on one line.
- Reliability is visible: save state, export tray with attempts and timings, `npm run verify` printing a pass/fail table for the brief's seven PDF requirements.
- Reviewer story in one sentence: "This person shipped the P0 list without a miss, then spent the remaining time on the things a real team would hit in week two: leaked redactions, lost edits, and a codebase a stranger can extend in ten minutes."

## 2. Tiers

### P0: must be flawless (about 17 h)

| # | Item | Hours (guess) | Why it earns signal |
| --- | --- | --- | --- |
| P0.1 | Monorepo scaffold, sample seed on first boot, `npm install && npm start` | 1 | Reviewers stop at a broken start command |
| P0.2 | Markdown codec (mdast <-> ProseMirror) with golden round-trip on the 3 samples | 2.5 | The trap in sample 02 (`start` numbers) and 03 (task lists) |
| P0.3 | Tiptap v3 single-surface editor: headings, lists, tasks, links, quotes, inline and fenced code, tables; image insert by upload, drop, paste | 2.5 | Core brief |
| P0.4 | Crash-safe save: local write-ahead draft, revisioned PUT, flush on `pagehide`, visible save state | 1 | "Reload never loses work" |
| P0.5 | Annotate core: edit-layer schema, tool registry, one compositor; tools rect, ellipse, arrow, text, blur, crop; undo/redo; reopen and edit everything | 4 | Core brief plus the parity requirement |
| P0.6 | Print renderer: semantic HTML, pagination rules, tall-image rule, fonts, flattened images | 2.5 | Five of the seven PDF requirements |
| P0.7 | Export queue: version snapshot, bounded workers, retry, timeout, crash recovery, one SSE stream, export tray | 2 | Async and 10+ concurrent |
| P0.8 | Proof suite: round-trip, parity, PDF checks, determinism, load script | 1.5 | Turns claims into evidence; safety net for the pairing round |

### P1: ambitious features that ship (about 9.5 h)

| # | Item | Hours (guess) | Why |
| --- | --- | --- | --- |
| P1.1 | Version history: timeline (auto, manual, export, restore), read-only preview, text diff, image-edit summary, restore with Undo | 3 | Named "high signal" in the brief; nearly free because exports already need versions |
| P1.2 | Smart redaction: local OCR (tesseract.js in a worker), pattern match (email, IBAN, card with Luhn, key-like strings), suggested blur boxes the user accepts | 2.5 | Trupeer sells PII redaction; sample 03 asks for exactly this; best demo moment |
| P1.3 | Step-number callouts, spotlight/dim tool, three style presets, tool hotkeys (V R O A T B C N S) | 1 | Each is one registry file, which demonstrates the architecture |
| P1.4 | Slash menu and outline sidebar | 1.5 | Expected in a Notion-style editor; outline is free from heading nodes |
| P1.5 | PDF bookmarks, tagged PDF, "page X of Y" footer | 0.5 | Two Playwright flags; reads as care |
| P1.6 | Trupeer tokens pass (colours, type, radii lifted from the live site) | 1 | Bonus item |

### P2: stretch (take in this order, stop any time)

| # | Item | Hours (guess) | Why |
| --- | --- | --- | --- |
| P2.1 | Dockerfile on the Playwright base image, `docker compose up` | 0.75 | Second start path; identical bytes across machines |
| P2.2 | Live PDF preview pane: renders the current version at low queue priority, so Download is a cache hit | 2 | Honest page-break preview using the real renderer |
| P2.3 | Export self-check at runtime: run the pagination checker on each PDF, show "verified" in the tray | 1 | Reliability made visible |
| P2.4 | Block drag handles (`@tiptap/extension-drag-handle-react`) | 1 | Craft |
| P2.5 | Command palette (`cmdk`) | 1 | Craft |
| P2.6 | Hosted demo from the Docker image | 1.5 | Reviewers can click before cloning |

### Rejected

- Collaboration, CRDT, auth: outside the brief.
- LLM features: need keys, non-deterministic.
- Freehand pen, rotation, filters, templates: feature count is not judged.
- Page-break lines computed from editor layout: editor layout is not print layout, so they would lie. P2.2 uses the real renderer.
- Vector (SVG) annotations in the PDF: original pixels would stay under the blur (section 3).
- Slicing tall images: the brief forbids it.

## 3. Stack and architecture

Pin exact versions at scaffold time with `npm view <pkg> version`; majors below were checked on 2026-12-11 where marked.

| Decision | Choice | Tradeoff in one line |
| --- | --- | --- |
| Runtime | Node 24 LTS, TypeScript strict, npm workspaces | npm over pnpm: one less tool for the reviewer to install |
| Web | Vite + React 19 SPA, Zustand, TanStack Query, Tailwind 4, Radix primitives | No Next.js: a long-lived Chromium pool and SSE want a plain server |
| Editor | Tiptap v3 (3.30.x checked) | Current major for a new project; some v3 APIs are younger, so the codec stays ours |
| Markdown | Own `mdast <-> ProseMirror` codec on `unified` 11 + `remark-gfm` 4 | More code than `@tiptap/markdown`, but that package is still Beta (checked) and parses with a different parser than the PDF path would |
| Canvas | Konva 10 + `react-konva` 19.2 for interaction only; drawing is our own functions | Konva gives hit-testing and transform handles; it never decides how a pixel looks |
| Server | Fastify 5, `better-sqlite3` (WAL), markdown and images on disk | Single process, zero services; not horizontally scalable, which is out of scope |
| PDF | Playwright (pinned exact) driving one Chromium | 250 MB download; the only engine with real table, code and font fidelity |
| Tests | Vitest, Playwright Test, `pdfjs-dist` + `@napi-rs/canvas` to read and raster PDFs, `pixelmatch` | No system packages on any OS |
| OCR | `tesseract.js`, English data in the repo | A few MB; nothing leaves the machine |

### Where this differs from the baseline, and why

1. **Tiptap v3, not v2.** New project, current major. The own-codec decision stands, for a better reason: editor and PDF must use the same parser, or they disagree on cases like the split ordered lists.
2. **Konva does not render annotations.** Baseline draws with Konva in the editor and a separate Canvas2D compositor elsewhere, then checks they match. Here each tool has one `draw(ctx, item, env)` function. Konva calls it through `sceneFunc`; the compositor calls it directly. No second renderer exists to drift.
3. **Export output is flattened on purpose.** "Non-destructive" applies to the editor. In the PDF, blurred and cropped-out pixels must be absent, or a redacted IBAN can be pulled out of the file. The PDF embeds one composited raster per edited image, and a test extracts it and checks the region. Blur is a coarse mosaic with a floor on block size, plus a solid style, because light pixelation of text can be reversed.
4. **pdf-lib is dropped.** Last release 2021, re-serialises the whole file, and its handling of Chromium's tag tree and bookmarks is unproven. Instead, spike S1 diffs two raw exports; the expected difference is `/CreationDate` and `/ModDate`, fixed-width strings that get overwritten in place with the version's timestamp, so xref offsets stay valid.
5. **Exports render a version.** `POST /exports` commits a content-addressed version, then queues a job for it. "Edit while exporting" is correct by construction, history shows the export, and the cache key is `sha256(version manifest + renderer version + options)`, so re-exporting an unchanged document returns the same file. The determinism test bypasses the cache so the claim is honest.
6. **One SSE stream per tab, not one per job.** Browsers allow six HTTP/1.1 connections per host. Ten per-job streams would block the editor's own saves, the exact failure the brief describes.
7. **Images keep their relative paths.** Baseline rewrites `./images/x.png` to asset ids. Here a document folder has the same shape as the samples: import is a copy, the stored markdown equals the sample, and the folder opens in any markdown tool.
8. **Pagination is verified, not trusted.** Chromium has honoured `break-after: avoid` in print since Chrome 108 (checked), so the baseline's wrapper div is the fallback, not the default. A checker reads every exported PDF in tests.
9. **Queue hardening.** Job timeout, two retries with backoff, requeue on boot, browser relaunch on disconnect, `429` beyond 200 queued, dedupe of identical in-flight requests.

### Layout

```
apps/
  web/            React SPA
    editor/       Tiptap surface, slash menu, outline
    annotate/     Konva stage, toolbar, inspector, redaction UI
    history/      timeline, diff, preview
    exports/      tray, SSE client
    sync/         draft store (IndexedDB), save loop, tab channel
  server/
    routes/       docs, images, versions, exports, events, print
    store/        fs (md, images), sqlite, blobs
    export/       queue, browser pool, renderer, pdf post-step
packages/
  markdown/       mdast codec, block registry, print HTML
  annotate/       edit-layer schema, tool registry, compositor
  contracts/      zod API types shared by web and server
samples/          seed documents (copied to data/ on first boot)
tests/            e2e, pdf checks, parity, load
docs/             ARCHITECTURE.md, EXTENDING.md, DECISIONS.md
```

### The two registries (the pairing-round surface)

```ts
// packages/annotate/tools/step.ts
export const step = defineTool({
  type: 'step', hotkey: 'N', handles: 'point',
  schema: z.object({ x: z.number(), y: z.number(), n: z.number() }),
  create: (pt, layer) => ({ ...pt, n: nextStep(layer) }),
  draw(ctx, item, env) { /* the only place a step is drawn */ },
  bounds: (item, env) => ({ /* for hit-testing and handles */ }),
});

// packages/markdown/blocks/table.ts
export const table = defineBlock({
  name: 'table', mdast: 'table',
  toPM, fromPM,            // codec
  tiptap: TableKit,        // editor behaviour
  printCss, toHast,        // PDF
  slash: { title: 'Table', keywords: ['grid'] },
});
```

Adding a tool or a block is one file plus one line in an index. `docs/EXTENDING.md` walks through both.

### Export pipeline

```
 browser tab                      server (one Node process)
 -----------                      -------------------------
 [Export] --POST /exports------>  commit version V (sha manifest)
                                  key = sha(V + renderer + opts)
     <----202 {jobId}-----------  cache hit? -> job done at once
                                  else insert job(queued)
 keep editing                               |
 (saves use other                           v
  connections)                    queue: N slots (default 3)
                                  timeout 60 s, 2 retries
                                            |
                                            v
                     +----------- one Chromium, context per job --+
                     | 1 composite edited images (cached by hash) |
                     |    original + crop + tools -> PNG          |
                     | 2 GET /print/V  (HTML, fonts, images)      |
                     | 3 await fonts.ready, img.decode()          |
                     | 4 page.pdf(A4, tagged, outline)            |
                     +--------------------------------------------+
                                            |
                                            v
                                  pin dates in place -> sha256
                                  write exports/<key>.pdf
     <----SSE /api/events-------  job(done, pages, ms, sha)
 [Download] --GET /exports/id-->  stream file
```

### Edit-layer model

```
 original image (immutable bytes, sha256, W x H native px)
        |
        |   all coordinates below are in this W x H space
        v
 +-- EditLayer (JSON, schema 1) -------------------------------+
 |  crop:  {x,y,w,h} | null     a window, never moves items    |
 |  items: [ rect | ellipse | arrow | text | blur              |
 |           | step | spotlight ]   array order = z-order      |
 +-------------------------------------------------------------+
        |
        |  compose(source, layer, scale)   pure, one code path
        v
   +----------+-----------+--------------------+
   |          |           |                    |
 Konva      doc view    PDF raster          history
 editor     canvas      (native px,         thumbnails
 (scale     (display    cached by hash)
  = zoom)    scale)
```

## 4. Data model

### On disk

```
data/
  docs/<docId>/document.md        current markdown, atomic write
  docs/<docId>/images/<name>      originals, never modified
  renders/<editHash>.png          composited images (cache)
  exports/<cacheKey>.pdf          finished PDFs (cache)
  app.db                          SQLite, WAL
```

Markdown stays plain: `![alt](./images/name.png)`. No ids, no HTML, no query strings. A pasted image gets a name from its content hash. The file is only rewritten after a real editor transaction, so opening a sample never changes it.

### Edit layer

```ts
type EditLayer = {
  schema: 1;
  source: { sha256: string; width: number; height: number };
  crop: Box | null;                    // native px, integers
  items: Item[];
};
type Box = { x: number; y: number; w: number; h: number };
type Style = { color: string; width: number };   // native px
type Item = { id: string } & (
  | { type: 'rect' | 'ellipse'; box: Box; style: Style; fill?: string }
  | { type: 'arrow'; from: Pt; to: Pt; style: Style }
  | { type: 'text'; at: Pt; text: string; size: number;
      color: string; plate?: string }  // explicit line breaks only
  | { type: 'blur'; box: Box; mode: 'mosaic' | 'solid'; block: number }
  | { type: 'step'; at: Pt; n: number; size: number; color: string }
  | { type: 'spotlight'; box: Box; dim: number }
);
```

Presets set defaults at creation as a fraction of image width (stroke = width / 400), so 4K and 1280 px screenshots look alike on the page; stored values are plain numbers. Text has no auto-wrap, the main source of cross-engine drift. Unknown `type` values are kept and skipped, so an older build cannot destroy a newer layer.

### SQLite

```sql
docs(id, title, rev, md_sha, updated_at)
image_edits(doc_id, image_path, layer_sha, updated_at)
blobs(sha PRIMARY KEY, kind, content)        -- md text, layer JSON
versions(id, doc_id, parent_id, kind, label, manifest_sha,
         md_sha, edits_json, stats_json, created_at)
  -- kind: auto | manual | export | restore | import
  -- edits_json: { "<image_path>": "<layer_sha>" }
export_jobs(id, doc_id, version_id, cache_key, state, priority,
            attempt, max_attempts, error, pages, bytes, pdf_sha,
            checks_json, created_at, started_at, finished_at)
  -- state: queued | rendering | done | failed | canceled
```

- Saves: `PUT /docs/:id` carries `If-Match: rev`. On `409` the client keeps both sides as versions and asks which to continue.
- Auto versions: on closing the image editor with changes, after 60 s idle, before a restore, on every export. Deduplicated by `manifest_sha`.
- Restore: one transaction sets `image_edits` and `docs.rev`, the markdown file is renamed into place, a `restore` version is written. Undo restores the version taken just before.
- Boot: `rendering` jobs return to `queued`; a file whose hash differs from `md_sha` gets an `import` version, so hand edits are picked up, not overwritten.

## 5. Hard cases per sample

Page: A4, margins 18 mm top, 20 mm bottom (footer), 16 mm sides. Printable box 178 x 259 mm.

### All documents

- Headings: `break-after: avoid`; consecutive headings (h2 then h3) chain the rule. Fallback if spike S2 fails: wrap heading plus first following block.
- Figures: `break-inside: avoid`, `max-width: 100%`, `max-height: 250mm`, and `max-width` capped at the image's pixel width in CSS px (so a 400 px paste is not stretched into a blurry full-width image).
- Code: blocks up to 12 lines `break-inside: avoid`; longer ones may break, `white-space: pre-wrap`, `orphans: 3; widows: 3`.
- Tables: `thead` repeats, `tr { break-inside: avoid }`, `overflow-wrap: anywhere` in cells.
- Fonts: Inter and JetBrains Mono from `@fontsource`, served locally. Highlighting with `shiki`, done in Node, so no script runs in the print page.

### 01 SSO onboarding guide

- "Step N" heading, short paragraph, wide screenshot: heading and paragraph stay together; the figure moves as a unit.
- An italic note directly under an image is its caption: `break-before: avoid`.
- Long URIs and inline code in table cells wrap instead of clipping.

### 02 Webhook delivery runbook

- Ordered list split by unindented bash fences: CommonMark yields separate lists with `start` 2, 3, 4. The codec maps mdast `list.start` to Tiptap's `orderedList.start` and back. Print adds `ol + pre { break-before: avoid }` so a command stays with its step.
- 55-line Go block: may break; the checker finds every source line in the extracted text, so nothing is clipped.
- `delivery-logs-4k.png` (3840 x 2160): 178 mm wide, about 548 dpi. Test: the embedded image is 3840 x 2160.
- `incident-alert-timeline.jpg`: unedited JPEGs are embedded as original bytes; an edited one becomes a PNG composite.
- Status table: breaks between rows only, header repeated.

### 03 Checkout visual audit

- Transparent `payment-state-diagram.png`: transparent compositor canvas, PNG output, checkerboard in the image editor. Test: corner alpha is 0 after an edit.
- Task list: `taskList`/`taskItem`, round-trip of `- [x]` and `- [ ]`; printed as drawn glyphs, not form fields.
- `billing-redaction-screen.png`: the demo image. Test: after blur plus crop, the embedded PDF image has the cropped size and the blurred region has at most `(w/block) x (h/block)` distinct colours.

### Tall image decision (`checkout-fullpage-tall.png`, 1920 x 3740)

Decision: **fit to one page, at native resolution, sized from the cropped dimensions.**

- At 250 mm tall it is 128 mm wide (72% of the text width), about 380 dpi. Nothing is resampled; zooming shows every pixel, including the fine print at the bottom.
- It starts on a fresh page. Its heading and intro paragraph stay together on the previous page, which is not an orphan (the checker's definition: a heading whose next block starts on a later page).
- Sizing uses the crop: crop the capture to one section and it prints at full width. That is the product answer to "I need this part readable on paper".
- Rejected: slicing with overlap (forbidden, cuts through annotations); a taller custom page (mixed page sizes print badly); side-by-side halves (still a split).
- Known limit, stated in the note: beyond roughly 1:3.5 the fitted width drops under 40% of the page. Next step: an explicit "split into panels" action in the editor that creates separate cropped images the author can see, not a silent export-time slice.

## 6. Quality bar

`npm run verify` runs everything below and prints one table mapping each line of the brief to pass or fail.

| Suite | What it proves | Command |
| --- | --- | --- |
| Round-trip | Each sample: `md -> PM -> md` equals the source bytes and is a fixed point; 40 small fixtures (nested lists, `start`, aligned tables, tasks, backticks in code, hard breaks) | `npm run test:roundtrip` |
| Compositor | Golden PNG per tool at two scales; crop then reset returns the original pixels; alpha kept; unknown item types survive a save | `npm run test:compositor` |
| Parity | Konva stage export vs `compose()` differ by 0 pixels; editor screenshot of a figure vs the same region rastered from the PDF differ under 1% (`pixelmatch`) | `npm run test:parity` |
| PDF structure | Each figure placed once, inside the page box; no heading is the last block on a page; extracted text has every heading and code line; embedded image sizes equal native sizes | `npm run test:pdf` |
| Pagination torture | 40 generated documents pushing a heading, then a figure, down the page one line at a time; same checker | `npm run test:pagination` |
| Determinism | One version exported 3 times with the cache off, once after a restart: identical `sha256` and page rasters | `npm run test:determinism` |
| Visual regression | Page PNGs of the samples against baselines generated in the Docker image | `npm run test:visual` |
| Load | 20 forced exports across the samples while a client saves every 200 ms. Asserts 20 of 20 done, one hash per document, save p95 under 100 ms, event-loop lag p99 under 50 ms, no leftover Chromium process. Prints p50/p95 and peak RSS | `npm run test:load` |
| Failure injection | Kill Chromium mid-job: job retries and completes. Kill the server mid-job: job completes after restart. Timeout: job fails with a readable error | `npm run test:chaos` |
| End to end | Markdown shortcuts; paste image; annotate, reload, move annotation; export while typing and check the PDF has pre-edit text; restore and undo; two-tab conflict | `npm run test:e2e` |

`GET /api/health` returns queue depth, running jobs, event-loop lag and browser status; the load test reads it.

## 7. Schedule

2026-12-11 is a Friday. Two agent tracks run in parallel from Saturday (web and server, separate worktrees, joined by `packages/contracts`). About 24 build hours plus 3 for submission.

| When | Work | Done-check |
| --- | --- | --- |
| Fri evening, 3 h | Spikes S1 to S5 (section 8), in parallel, each timeboxed. Scaffold repo, seed samples, lock decisions in `docs/DECISIONS.md` | Spike results written down; `npm start` serves the three samples as raw text |
| Sat morning, 4 h | A: codec + round-trip tests, Tiptap surface. B: annotate package (schema, registry, compositor, golden tests) | `test:roundtrip` green on 3 samples; `test:compositor` green |
| Sat afternoon, 4 h | A: image insert, save loop, draft store. B: Konva editor with six tools, undo/redo, crop | Paste, annotate, reload, move annotation, reset crop: all by hand on sample 03 |
| Sat evening, 2 h | Print route and first PDFs of all samples | Three PDFs open; `test:pdf` runs (may fail) |
| Sun morning, 4 h | Pagination fixes, tall image, date pinning, queue, SSE tray, load and chaos tests | `npm run verify` fully green. **P0 freeze at 13:00**: tag `p0-complete` |
| Sun afternoon, 4 h | A: version history (P1.1). B: smart redaction (P1.2), then step, spotlight, presets (P1.3) | Restore brings back text and blur together; Suggest redactions finds 3 of 3 on sample 03 |
| Sun evening, 2 h | Slash menu, outline, PDF bookmarks and footer, Trupeer tokens | Demo script runs end to end without a workaround |
| Mon morning, 3 h | Fresh clone on a second machine or clean VM; Dockerfile; README, note, `EXTENDING.md`; record demo | Stranger-test: clone to PDF in under 5 minutes with only the README |
| Mon by 15:00 | Submit doc and form. Remaining time is buffer, not features | Form submitted |

### Cut line

Rule: nothing from P1 starts until `p0-complete` is tagged. If the tag slips past Sunday 16:00, P1 shrinks to version history without diff, plus tokens.

Drop in this order when behind:

1. All of P2.
2. Spotlight tool, style presets.
3. Text diff in history (keep timeline, preview, restore).
4. Slash menu (input rules already cover markdown typing).
5. Smart redaction (only ships if spike S4 passed on Friday).
6. Outline sidebar.
7. Trupeer tokens beyond colours and font.

Never cut: P0, `npm run verify`, the load script, the note, the fresh-clone check.

## 8. Risks and spikes

All spikes run Friday evening, throwaway code in `spikes/`, result written to `docs/DECISIONS.md` before any app code.

| # | Risk | Spike (timebox) | If it fails |
| --- | --- | --- | --- |
| S1 | Chromium PDF bytes differ between runs in more than the two date fields; or images are resampled; or the in-place date patch corrupts the file | Render sample 02 twice, 2 s apart, with `tagged` and `outline` on. Byte-diff, list differing ranges. Patch dates, reopen with `pdfjs-dist`. Extract the 4K image and read its size. Also measure compositing a 3840 x 2160 PNG in a page (time, memory) (45 min) | Define determinism as identical page rasters plus identical extracted text, say so in the note; composite in Node with `@napi-rs/canvas` if the page is too slow |
| S2 | `break-after: avoid` leaves orphan headings in some positions; tall figure clips | Generate the 40 torture documents, print, run a first version of the checker (45 min) | Wrapper-div fallback; if that fails too, a measured pass in the print page that inserts explicit `break-before: page` |
| S3 | Konva `sceneFunc` with shared draw functions fights the Transformer, hit-testing, or inline text editing | One rect, one text, one blur on a cropped 2560 px image; resize, move, edit text; diff against `compose()` (45 min) | Plain canvas with our own handles for box and line tools (the registry already declares `handles`), costing about 2 h more |
| S4 | OCR misses the targets or takes too long | `tesseract.js` on `billing-redaction-screen.png`: need 3 of 3 targets, under 8 s in a worker (40 min) | Try 2x upscale before OCR; if still short, cut P1.2 and move its hours to P2.1 to P2.3 |
| S5 | `remark-stringify` cannot reproduce the samples byte for byte (table padding, list markers, escapes) | Parse and stringify the 3 samples with tuned options, diff (30 min) | Guarantee becomes: untouched documents are never rewritten, first save normalises once, then a fixed point. Stated in the note |
| S6 | Cold install breaks on the reviewer's machine (`better-sqlite3` build, Chromium download) | Fresh clone in a clean Windows user and in the Playwright Docker image (20 min, repeated Monday) | Switch to `node:sqlite`; make Docker the documented primary path |
| R7 | Scope: P1 eats P0 polish | No spike. The `p0-complete` tag and the cut line in section 7 | |
| R8 | Two agent tracks collide | `packages/contracts` and both registries' interfaces are written first, by hand, Friday | |

## 9. Submission

### README outline

1. Screenshot, one sentence, video link.
2. Start: `npm install && npm start`, Node version, Docker alternative.
3. Prove it: `npm run verify`, output table pasted in.
4. Requirement map: each line of the brief, where it lives, which test covers it.
5. One architecture diagram; links to `docs/ARCHITECTURE.md` and `docs/EXTENDING.md` ("add a tool in one file").
6. Known limits.

### Short note outline (one page)

1. What was built, five lines.
2. Six decisions as choice, alternative, tradeoff: one draw function per tool; flattened export for redaction safety; export renders a version; own codec on the PDF's parser; tall images fit one page; determinism by pinned engine, local fonts, in-place date pinning.
3. Numbers: load test output, export timings, determinism result.
4. Not working yet: annotation text is raster in the PDF; extreme aspect ratios; single process; English-only OCR; any spike fallback taken.
5. Next, in priority order.
6. How AI tools were used (decision 3 below).

### Demo script (2 minutes)

| Time | Shot |
| --- | --- |
| 0:00 | Sample 03. Type `## `, a list, a table from the slash menu. Paste a screenshot |
| 0:20 | Click the billing screenshot. Suggest redactions: boxes land on the IBAN, PAN and key. Accept. Step callouts with N, arrow with A. Crop to the invoices card. Undo, redo |
| 0:50 | Reload. Reopen the image: move a callout, reset the crop |
| 1:05 | Export, keep typing while the tray shows the job. Download: text as of export time, bookmarks, selectable text; zoom into the 4K log image |
| 1:25 | Terminal: `npm run test:load`. Twenty exports finish; the editor stays responsive beside it |
| 1:40 | History: edits and the export on one timeline. Open a diff, restore the pre-redaction version, Undo |
| 1:52 | `tools/step.ts` on screen: "a new tool is this one file" |

## 10. Open decisions for the candidate

Direction choices (yours; nothing pre-marked):

1. Which story leads the note and the video: redaction, history, or the proof suite.
2. Whether to host a public demo, given the cost and the risk of it being down during review.
3. How to describe AI-agent use in the note, and whether agent instruction files are committed to the repo.
4. How far into P1 to commit before the Sunday freeze: all six items, or history plus one.
5. How close to Trupeer's look to go: tokens inspired by the site, or a near match. (The site's CSS could not be read by fetch; tokens must be lifted from the live page in a browser.)
6. Video format: voice-over, or silent with captions.

Reversible details (recommended option first; reply with a number to change):

7. Page size: A4, with Letter as a later option.
8. Package manager: npm workspaces, not pnpm.
9. SQLite driver: `better-sqlite3`, falling back to `node:sqlite` only if S6 fails.
10. Default redaction style: mosaic, with solid available in the inspector.
11. Export concurrency: 3, overridable with `EXPORT_CONCURRENCY`.
12. Markdown codec: own remark codec, not `@tiptap/markdown`.
13. Repo: public on GitHub under a neutral name, not "trupeer-...".

Checked 2026-12-11: [Tiptap markdown (Beta)](https://tiptap.dev/docs/editor/markdown/getting-started), [its changelog, 3.30.3](https://tiptap.dev/docs/resources/changelog/markdown), [LayoutNG fragmentation](https://developer.chrome.com/docs/chromium/renderingng-fragmentation), [react-konva 19.2.5](https://cdn.jsdelivr.net/npm/react-konva@19.2.5/README.md). Not verified, left to spikes or `npm view`: Chromium PDF byte stability, the Konva 10 and Playwright versions, the licence of the Tiptap drag-handle package, `node:sqlite` stability.
~~~~

## File: plans/phases.md

~~~~markdown
# Phases

Derived from [ambitious-plan.md](ambitious-plan.md) (section numbers below point there). Each phase is one GitHub issue. Hours are guesses, in agent-assisted hours. Deadline: submit by Mon 2026-12-14 15:00.

```
P0 (must be flawless)                      P1 (ships after freeze)
---------------------                      -----------------------
0 spikes+scaffold                          5 version history
   |                                       6 smart redaction + tools
   +--> 1 markdown editor --+              7 editor craft + Trupeer look
   |                        +--> 3 PDF --> 4 queue + verify
   +--> 2 screenshot editor-+                 | tag p0-complete
                                              v
                                   5, 6, 7 in parallel --> 8 submit
```

Rule: no P1 phase starts until tag `p0-complete` exists (target Sun 13:00). Phases 1 and 2 run as two parallel agent tracks joined by `packages/contracts`.

## Phase 0: spikes and scaffold (Fri evening, ~3 h, P0)

Goal: every risky assumption tested before app code; repo boots.

- Spikes S1-S6 (section 8), each timeboxed, throwaway code in `spikes/`, results in `docs/DECISIONS.md`:
  - S1 Chromium PDF byte stability, in-place date pinning, 4K image not resampled.
  - S2 `break-after: avoid` on 40 torture docs; tall figure not clipped.
  - S3 Konva `sceneFunc` with shared draw functions + Transformer + text edit.
  - S4 `tesseract.js` finds 3/3 targets on `billing-redaction-screen.png` in < 8 s.
  - S5 `remark-stringify` byte round-trip of the 3 samples.
  - S6 cold install (`better-sqlite3`, Chromium download) on a clean user.
- npm workspaces monorepo (`apps/web`, `apps/server`, `packages/markdown`, `packages/annotate`, `packages/contracts`), Node 24, TS strict.
- `packages/contracts` (zod API types) and both registry interfaces (`defineTool`, `defineBlock`) written first, by hand.
- Seed: samples copied to `data/` on first boot.

Done when: spike results recorded with any fallback taken; `npm install && npm start` serves the three samples.

## Phase 1: markdown editor (Sat, ~6 h, P0, track A)

Goal: Typora-style single-surface editor with lossless markdown and saves that never lose work. Plan items P0.2-P0.4.

- Own `mdast <-> ProseMirror` codec on `unified` + `remark-gfm`; block registry.
- Tiptap v3 surface: headings, lists (with `start`), task lists, links, blockquotes, inline and fenced code (shiki), tables.
- Image insert at cursor by upload, drag-drop, clipboard paste; content-hash file names under `./images/`.
- Crash-safe save: IndexedDB draft, revisioned `PUT` with `If-Match`, flush on `pagehide`, visible save state, two-tab conflict keeps both as versions.
- Untouched documents are never rewritten.

Done when: `npm run test:roundtrip` green on all 3 samples + 40 fixtures; edit, reload within 500 ms, nothing lost.

## Phase 2: screenshot editor (Sat, ~4 h, P0, track B)

Goal: click any image, annotate non-destructively, reopen and edit everything. Plan item P0.5.

- `EditLayer` schema 1 in native pixel space (section 4); stored per image in SQLite, original bytes never modified.
- Tool registry: one `draw(ctx, item, env)` per tool used by Konva (`sceneFunc`) and by the pure `compose()`.
- Tools: rect, ellipse, arrow, text, blur (mosaic with block floor, solid), crop with reset; undo/redo; transparent PNG kept.
- Unknown item types preserved on save.

Done when: `npm run test:compositor` and Konva-vs-compose parity green; on sample 03, annotate + blur + crop, reload, move an annotation, reset the crop.

## Phase 3: PDF rendering (Sat evening - Sun, ~2.5 h, P0)

Goal: crisp, paginated, deterministic PDFs of all samples. Plan item P0.6.

- `/print/:version` semantic HTML from the same codec; local Inter + JetBrains Mono; shiki in Node.
- Pagination rules (section 5): headings `break-after: avoid` (wrapper fallback), figures `break-inside: avoid`, long code may break, tables repeat `thead`.
- Tall images fit one page at native resolution, sized from the crop.
- Edited images embedded as flattened composites (redacted pixels absent); unedited originals embedded as-is.
- `fonts.ready` + `img.decode()` before `page.pdf()`; tagged PDF; dates pinned in place.

Done when: `npm run test:pdf` and `npm run test:pagination` green; embedded 4K image is 3840x2160; text selectable.

## Phase 4: export queue and proof suite (Sun morning, ~3.5 h, P0)

Goal: async, concurrent, recoverable exports, and one command that proves every brief line. Plan items P0.7-P0.8.

- `POST /exports` commits a content-addressed version, returns `202 {jobId}`; cache key `sha(version + renderer + opts)`.
- Queue: 3 slots on one Chromium, context per job, 60 s timeout, 2 retries, requeue on boot, relaunch on disconnect, 429 beyond 200 queued, dedupe.
- One SSE stream per tab; export tray with state, attempts, timings; `GET /api/health`.
- `npm run verify`: round-trip, compositor, parity, pdf, pagination, determinism, load (20 exports while saving), chaos, e2e; prints a pass/fail table per brief line.

Done when: `npm run verify` fully green; tag `p0-complete` pushed.

## Phase 5: version history (Sun afternoon, ~3 h, P1)

Goal: one timeline for text edits, image edits and exports, with safe restore. Plan item P1.1.

- Versions: auto (60 s idle, image editor close), manual, export, restore, import; dedupe by manifest sha.
- History drawer: timeline, read-only preview with composited images, text diff, image-edit summary.
- Restore in one transaction; restore is itself undoable.

Done when: edit text + blur an image, restore an earlier version, both come back; Undo returns to the later state.

## Phase 6: smart redaction and extra tools (Sun afternoon, ~3.5 h, P1)

Goal: the demo moment, plus tools that show the registry. Plan items P1.2-P1.3.

- "Suggest redactions": `tesseract.js` in a worker, patterns for email, IBAN, card (Luhn), key-like strings; suggested blur boxes the user accepts. Ships only if spike S4 passed.
- Step-number callouts, spotlight/dim, three style presets, tool hotkeys (V R O A T B C N S); each one registry file.

Done when: Suggest redactions finds 3/3 targets on sample 03; a new tool is one file plus one index line.

## Phase 7: editor craft and Trupeer look (Sun evening, ~3 h, P1)

Goal: feels like a daily tool. Plan items P1.4-P1.6.

- Slash menu and outline sidebar.
- PDF bookmarks and "page X of Y" footer.
- Trupeer tokens (colours, type, radii) taken from the live site in a browser.

Done when: the demo script (section 9) runs end to end without a workaround.

## Phase 8: hardening and submission (Mon, ~3 h)

Goal: a stranger goes from clone to PDF in under 5 minutes; submission sent.

- Fresh clone on a clean user or VM; optional Dockerfile on the Playwright image.
- README (section 9), `docs/ARCHITECTURE.md`, `docs/EXTENDING.md`, one-page note (decisions, tradeoffs, what doesn't work, next).
- Record the 2-minute demo; submission doc with links; Google Form.
- P2 items only if time remains, in plan order.

Done when: form submitted by Mon 15:00.

## Cut order when behind

All of P2, then spotlight and presets, then history text diff, then slash menu, then smart redaction, then outline, then Trupeer tokens beyond colours and font. Never cut P0, `npm run verify`, the load script, the note, or the fresh-clone check.
~~~~

## File: docs/DECISIONS.md

~~~~markdown
# Decisions

Spike results and the decisions they lock, from phase 0 (2026-12-11). Each spike's code and full write-up live under `spikes/`; this file is the summary a reviewer reads. Plan references point to [plans/ambitious-plan.md](../plans/ambitious-plan.md).

## Spike results

| # | Question | Result | Decision | Full result |
| --- | --- | --- | --- | --- |
| S1 | Are Chromium PDF bytes stable, is the 4K image resampled, does an in-place date patch corrupt the file? | Two exports differ only in `/CreationDate` + `/ModDate` and, when the browser process already printed once, in 47 single-byte tag-tree ids `(nodeNNNNNNNN)`. After patching both in place (same width), three exports from two browser states are byte-identical, reopen in pdfjs with identical text. `delivery-logs-4k.png` is embedded at 3840x2160, pixel-exact; an unedited JPEG is embedded byte-identical. Compositing 3840x2160 in a page: median 183 ms, +170 MB peak. | **Pass, with one addition to plan decision 4**: the post-step renumbers tag-tree ids by rank as well as pinning dates. Compositing stays in the page; no Node fallback. | [spikes/pdf/RESULT-S1.md](../spikes/pdf/RESULT-S1.md) |
| S2 | Does `break-after: avoid` prevent orphan headings; does the tall figure fit unclipped? | `h2 { break-after: avoid }`: 0 orphans in 40 torture docs (control without it: 2). The 1920x3740 figure prints once, unclipped, native pixels. But a heading directly above a 250 mm figure cannot fit (9.6 + 250 > 259 mm box): 40/40 orphans with every variant. | **Pass, with a fix to plan section 5**: figure cap **230 mm**, not 250 mm (tall image prints 118 mm wide, ~413 dpi). An image followed by an italic caption renders as `<figure><figcaption>` so the caption is inside the unbreakable unit. Wrapper-div fallback verified but not needed. | [spikes/pdf/RESULT-S2.md](../spikes/pdf/RESULT-S2.md) |
| S3 | Does Konva `sceneFunc` with shared draw functions fight the Transformer, hit-testing or text edit? | Works: `sceneFunc` calls the tool's `draw()`, `hitFunc` fills its bounds, Transformer via `selfRectFunc`, inline text via a textarea overlay. Konva stage vs `compose()`: **0 differing pixels** at scales 1 and 0.37, cropped and full, and at devicePixelRatio 2. | **Pass**: Konva for interaction only, one `draw()` per tool. Base image and items share one Konva layer. No own-handles fallback. | [spikes/s3-konva/RESULT.md](../spikes/s3-konva/RESULT.md) |
| S4 | Does `tesseract.js` find the IBAN, PAN and key in `billing-redaction-screen.png` under 8 s? | 3/3 at native resolution, recognize 2.6-2.8 s (Node, worker init 0.5 s), boxes land on the fields. 2x upscale is worse (2/3, 5.2 s). | **Pass: P1.2 smart redaction ships** (phase 6). Pad suggested boxes; use patterns only to place boxes, OCR misreads single characters. | [spikes/ocr/RESULT.md](../spikes/ocr/RESULT.md) |
| S5 | Can `remark-stringify` reproduce the samples byte for byte? | Tuned options leave one diff per table (delimiter row); own `table`, `list`, `break`, `link`, `text` handlers remove it. All 3 samples and 44 fixtures round-trip md -> ProseMirror JSON -> md byte-identically. | **Pass: byte identity** for the samples. Constructs the codec spells differently (setext headings, `_em_`, `***` rules, indented code...) normalise once on the first real edit, then are a fixed point. Untouched documents are never rewritten. | [spikes/s5-remark/RESULT.md](../spikes/s5-remark/RESULT.md) |
| S6 | Does a cold install work (`better-sqlite3` native build, Chromium download)? | Fresh clone + empty npm cache on Windows 11, Node 24.19, npm 11.17: `npm install` 78 s, web build 4 s, server boots, `/api/health` ok with 3 docs, sample bytes unchanged. `better-sqlite3` 13 loads from its prebuilt binary; npm 11's `allowScripts` gate (it skips unlisted install scripts, eg esbuild's) does not affect anything. `npm start` needs no Chromium in phases 0-2. | **Pass**: keep `better-sqlite3`. Not covered: a separate clean Windows user and the Docker image (repeat in phase 8, when Chromium becomes a start-time dependency). | below |

### S6: cold install

Script: clone the branch into `%LOCALAPPDATA%\Temp\snapdoc-s6`, `npm install --cache <empty dir>`, `npm run build`, start the server on a spare port, hit `/api/health` and `/`, compare a seeded `document.md` hash with the sample. Run on commit `63ddb48`.

## Stack decisions taken during phases 0-2

| Decision | Why |
| --- | --- |
| `better-sqlite3` 13 (not `node:sqlite`) | Ships a prebuilt binary for Node 24 on Windows; loads with no build step and no install script. `node:sqlite` also works (SQLite 3.53) and stays the fallback. |
| TypeScript 7 (native compiler), `moduleResolution: bundler`, packages export TS source | No build step between workspaces; Node runs TS through `tsx`, the web through Vite. Phase 3 imports `@snapdoc/markdown` and `@snapdoc/annotate` from the server unchanged. |
| ProseMirror JSON as the codec's exchange format | The codec runs in Node without an editor or DOM; the print renderer (phase 3) reuses it. |
| Tiptap `image` node is inline | mdast `paragraph > image` maps 1:1, so images round-trip without wrapper rules. |
| Own `code` mark | Tiptap's Code mark excludes all other marks, which would destroy `**bold `code`**` on the first edit. |
| Vitest browser mode (Playwright Chromium) for parity | Konva and `compose()` must run on the same canvas engine for a 0-pixel comparison; Node goldens use `@napi-rs/canvas` with Inter registered from `@fontsource/inter` so text is host-independent. |
| Mosaic averages original pixels per cell, block floor `max(12, round(min(W,H)/100))` | Coarse enough not to be reversible; never samples annotations, so it cannot be undone by removing a shape. Malformed blur items draw as solid boxes (redaction fails closed). |
| Save protocol: `If-Match` revisions, rejected text stored as a `conflict` version | Two tabs never lose text; a lost response followed by a retry of the same text is accepted, not reported as a conflict. |
~~~~

## File: spikes/ocr/RESULT.md

~~~~markdown
# S4 result: tesseract.js OCR on billing-redaction-screen.png

**Decision: PASS. P1.2 (smart redaction) ships.** 3/3 targets found at native 1x in about 2.7 s recognize (limit 8 s). The 2x upscale retry was not needed and is worse (IBAN lost, 2x slower).

## Command

```
cd spikes/ocr
npm install
node run.mjs --all     # runs 1x then 2x and reports both
node run.mjs --scales 1   # 1x only (default stops at the first passing scale)
```

Image: `assignment/samples/03-checkout-visual-audit/images/billing-redaction-screen.png` (2560x1440). No network at run time: `langPath` is `node_modules/@tesseract.js-data/eng/4.0.0` (`gzip: true`), `cachePath` is `out/cache`, and `tesseract.js-core` and the worker script come from `node_modules`. Versions: tesseract.js 7.0.0, @tesseract.js-data/eng 1.0.0, @napi-rs/canvas 1.2.1.

## Environment

- Node v24.19.0, win32 10.0.26300
- Intel i7-11800H, 16 threads (tesseract.js uses one worker; single-threaded recognize)

## Timings

| Run | Worker creation | recognize() | Found |
|---|---|---|---|
| 1x (native), `--all` run | 596 ms | 2836 ms | 3/3 |
| 1x, repeat | 446 ms | 2667 ms | 3/3 |
| 1x, repeat | 425 ms | 2613 ms | 3/3 |
| 2x upscale (5120x2880) | (same worker) | 5223 ms | 2/3 (IBAN missing) |

Worker creation is timed separately from `recognize()`. The 2x timing excludes the canvas upscale itself.

## Targets at 1x (boxes in native pixels, `x0,y0,x1,y1`)

| Target | Matched text | Box | Pattern |
|---|---|---|---|
| IBAN | `DE89 3704 0044 0532 0130 00` | 576,425 - 979,444 | `[A-Z]{2}\d{2}( ?[A-Z0-9]{4}){2,7}( ?[A-Z0-9]{1,4})?` over the joined words of one line (6 words merged into one box) |
| PAN / tax id | `AABCN4821K` | 574,652 - 724,692 | `[A-Z]{5}[0-9]{4}[A-Z]` |
| ERP webhook key | `erp_secret_7f3a91cob2e8441d` | 575,1021 - 930,1043 | `[a-z]+_secret_[A-Za-z0-9_]+` |

Debug image with the boxes drawn: `out/debug-1x.png` (and `out/debug-2x.png`). Viewed by eye: all three boxes sit on the right text (IBAN field, Tax ID field, ERP Webhook Key field).

## 2x upscale

PAN and key were found with the same boxes (within 1 px after dividing by 2). The IBAN was not matched (OCR read the prefix `DE89` as `DESY`, so the IBAN regex failed; the digit groups were fine). So 2x is not a fallback worth wiring in for this image; if a later sample fails at 1x, 2x is a possible retry but should not be the default.

## Caveats for the P1.2 implementation

- OCR misreads characters inside the key: the image says `erp_secret_7f3a91c0b2e8441d` (zero), OCR returned `...c0b...` as `cob`. Pattern matching on the character class tolerates this, but never compare the OCR text to the real secret. Use the key-like pattern to place a box, nothing more.
- Boxes are word level and a little loose: the PAN box is 40 px tall for about 22 px of text (it starts roughly 12 px above the glyphs). Add padding for blur, do not trust tight edges. Boxes are in the coordinate space of the image passed to the worker, so divide by the scale if upscaling.
- Word merging needs line-level grouping: the IBAN arrives as six words. Join the words of a line with single spaces, regex the joined text, map the match span back to words, union their boxes (done in `run.mjs`).
- v7 API note: `recognize(img, {}, { blocks: true })` is needed to get words and boxes; `data.blocks[].paragraphs[].lines[].words[]`.
- Cost: about 0.45 s to create the worker plus about 2.7 s per 2560x1440 screenshot on this machine; a browser worker was not measured here and may differ, so reserve headroom (the 8 s bar leaves about 3x). Load the 11 MB `eng.traineddata.gz` locally (the `4.0.0_best_int` 3 MB variant also ships in the package and is a smaller option to test in the browser).
- Other patterns in the plan (email, card with Luhn) were not exercised by this spike; only the three required targets were.
~~~~

## File: packages/contracts/src/index.ts

~~~~ts
/**
 * API contracts shared by apps/web and apps/server.
 *
 * Every HTTP payload is defined here once, as a zod schema plus its inferred type.
 * The server validates requests with these schemas; the web client parses responses with them.
 * Paths are built only through `api` below, so a route rename is a one-line change.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------

/** Document id: the folder name under data/docs, e.g. "03-checkout-visual-audit". */
export const DocIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export type DocId = z.infer<typeof DocIdSchema>;

/** Image file name inside a document's images/ folder, e.g. "billing-redaction-screen.png". No paths. */
export const ImageNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/)
  .refine((n) => !n.includes('..'), 'no ".." in image names');
export type ImageName = z.infer<typeof ImageNameSchema>;

/** Markdown keeps images as `./images/<name>`. Returns the name, or null for any other src. */
export function imageNameFromSrc(src: string): ImageName | null {
  const m = /^\.\/images\/([^/?#]+)$/.exec(src);
  if (!m || !m[1]) return null;
  const parsed = ImageNameSchema.safeParse(decodeURIComponent(m[1]));
  return parsed.success ? parsed.data : null;
}

export function srcFromImageName(name: ImageName): string {
  return `./images/${name}`;
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export const DocSummarySchema = z.object({
  id: DocIdSchema,
  /** First H1 of the markdown, else the id. */
  title: z.string(),
  /** Monotonic revision. Bumped only when the markdown bytes change. */
  rev: z.number().int().nonnegative(),
  updatedAt: z.string(),
});
export type DocSummary = z.infer<typeof DocSummarySchema>;

export const DocDetailSchema = DocSummarySchema.extend({
  markdown: z.string(),
});
export type DocDetail = z.infer<typeof DocDetailSchema>;

/**
 * PUT /api/docs/:id
 * Header `If-Match: "<rev>"` is required (the rev the client edited from).
 * If the markdown bytes equal the stored file, nothing is written and `written` is false.
 */
export const SaveDocRequestSchema = z.object({
  markdown: z.string().max(5_000_000),
});
export type SaveDocRequest = z.infer<typeof SaveDocRequestSchema>;

export const SaveDocResponseSchema = z.object({
  rev: z.number().int().nonnegative(),
  updatedAt: z.string(),
  written: z.boolean(),
});
export type SaveDocResponse = z.infer<typeof SaveDocResponseSchema>;

/**
 * 409 body for PUT /api/docs/:id when If-Match is stale.
 * The server has already stored the rejected markdown as a version (kind "conflict"),
 * so neither side is lost; the client decides which one to continue from.
 */
export const SaveConflictSchema = z.object({
  error: z.literal('conflict'),
  current: DocDetailSchema,
  conflictVersionId: z.string(),
});
export type SaveConflict = z.infer<typeof SaveConflictSchema>;

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

export const ImageMimeSchema = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export type ImageMime = z.infer<typeof ImageMimeSchema>;
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export const ImageInfoSchema = z.object({
  name: ImageNameSchema,
  /** Markdown src, always `./images/<name>`. */
  src: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  /** sha256 of the stored EditLayer JSON, or null when the image has no edits. */
  editSha: z.string().nullable(),
});
export type ImageInfo = z.infer<typeof ImageInfoSchema>;

/**
 * POST /api/docs/:id/images
 * Body: raw image bytes, Content-Type one of ImageMime. Max MAX_IMAGE_BYTES.
 * The stored name is content-addressed: `<first 16 hex of sha256>.<ext>`, so re-uploading
 * the same bytes returns the same name and never duplicates the file.
 * Response 201 (new) or 200 (already present): ImageInfo.
 *
 * GET /api/docs/:id/images            -> ImageInfo[]
 * GET /api/docs/:id/images/:name      -> original bytes (immutable, long cache)
 */

// ---------------------------------------------------------------------------
// Edit layers (non-destructive image edits)
// ---------------------------------------------------------------------------

/** All coordinates are in the original image's native pixel space. */
export const BoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
});
export type Box = z.infer<typeof BoxSchema>;

export const PtSchema = z.object({ x: z.number(), y: z.number() });
export type Pt = z.infer<typeof PtSchema>;

/**
 * Envelope every item satisfies. Tool-specific fields are validated by the tool registry
 * in packages/annotate, not here: unknown `type` values and unknown fields must survive
 * a load/save round trip untouched, so an older build never destroys a newer layer.
 */
export const EditItemSchema = z.looseObject({
  id: z.string().min(1),
  type: z.string().min(1),
});
export type EditItem = z.infer<typeof EditItemSchema>;

export const EditLayerSchema = z.looseObject({
  schema: z.literal(1),
  /** Identifies the original bytes this layer was drawn on. */
  source: z.object({
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  /** Integer native px window, or null for the full image. Never moves items. */
  crop: BoxSchema.nullable(),
  /** Array order is z-order (last drawn on top). */
  items: z.array(EditItemSchema),
});
export type EditLayer = z.infer<typeof EditLayerSchema>;

/**
 * GET    /api/docs/:id/edits/:name  -> EditLayer, or 404 when the image has no edits
 * PUT    /api/docs/:id/edits/:name  body EditLayer -> SaveEditResponse
 *        422 if layer.source.sha256 does not match the stored original.
 * DELETE /api/docs/:id/edits/:name  -> 204 (drops the layer: image shows as original)
 */
export const SaveEditResponseSchema = z.object({
  layerSha: z.string(),
  updatedAt: z.string(),
});
export type SaveEditResponse = z.infer<typeof SaveEditResponseSchema>;

// ---------------------------------------------------------------------------
// Health and errors
// ---------------------------------------------------------------------------

export const HealthSchema = z.object({
  ok: z.boolean(),
  uptimeS: z.number(),
  docs: z.number().int().nonnegative(),
});
export type Health = z.infer<typeof HealthSchema>;

/** Every non-2xx response except 409-conflict uses this shape. */
export const ApiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const enc = encodeURIComponent;

export const api = {
  health: () => '/api/health',
  docs: () => '/api/docs',
  doc: (id: DocId) => `/api/docs/${enc(id)}`,
  images: (id: DocId) => `/api/docs/${enc(id)}/images`,
  image: (id: DocId, name: ImageName) => `/api/docs/${enc(id)}/images/${enc(name)}`,
  edit: (id: DocId, name: ImageName) => `/api/docs/${enc(id)}/edits/${enc(name)}`,
} as const;

/** If-Match / ETag value for a revision. */
export function etagForRev(rev: number): string {
  return `"${rev}"`;
}

export function revFromIfMatch(header: string | undefined): number | null {
  if (!header) return null;
  const m = /^(?:W\/)?"?(\d+)"?$/.exec(header.trim());
  return m && m[1] ? Number(m[1]) : null;
}
~~~~

## File: packages/annotate/src/define.ts

~~~~ts
/**
 * The tool registry contract. Written by hand before any tool exists; tools and the
 * compositor are built against it.
 *
 * Rule: a tool's `draw()` is the ONLY place its pixels are decided. Konva calls it through
 * `sceneFunc` (interaction only: hit-testing, handles), `compose()` calls it directly
 * (doc view, PDF raster, tests). There is no second renderer to drift.
 *
 * Coordinate space: every number in an item is in the original image's native pixels.
 * Callers set the context transform (zoom, crop offset) before calling draw(); a tool
 * never knows the output scale.
 */
import type { z } from 'zod';
import type { Box, EditItem, Pt } from '@snapdoc/contracts';

/**
 * The 2D context surface tools may use. A structural subset that the browser's
 * CanvasRenderingContext2D, Konva's native context (`context._context`) and
 * @napi-rs/canvas's SKRSContext2D all satisfy, so tools run unchanged in Node.
 * Style properties are `unknown` so each engine's richer types still assign.
 * If a tool needs something not listed, add it here (one place, reviewed).
 */
export interface Ctx2D {
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  rotate(angle: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  roundRect?(x: number, y: number, w: number, h: number, radii?: number | number[]): void;
  arc(x: number, y: number, r: number, start: number, end: number, ccw?: boolean): void;
  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
    ccw?: boolean,
  ): void;
  fill(): void;
  stroke(): void;
  clip(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  setLineDash(segments: number[]): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  drawImage(image: any, ...args: number[]): void;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineCap: unknown;
  lineJoin: unknown;
  globalAlpha: number;
  font: string;
  textBaseline: unknown;
  textAlign: unknown;
  imageSmoothingEnabled: boolean;
}

/** RGBA bytes of the ORIGINAL image at native resolution (row-major, 4 bytes per px). */
export interface SourcePixels {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** Everything a tool may read besides its item. Identical in Konva and in compose(). */
export interface DrawEnv {
  /** Original pixels, for tools that sample the image (blur). Never the annotated result. */
  source: SourcePixels;
  /** CSS font-family list used by text-like tools. */
  fontFamily: string;
  /** Width in native px of `text` set in `font`; needed by bounds() of text-like tools. */
  measureText(text: string, font: string): number;
}

/** Defaults the UI passes to create(), already scaled to the image (eg stroke = width / 400). */
export interface ToolDefaults {
  color: string;
  strokeWidth: number;
  fontSize: number;
}

/** How the editor lets the user manipulate an item after creation. */
export type Handles =
  | 'box' // move + resize via a bounding box (Konva Transformer) -> resize()
  | 'line' // move + drag either endpoint -> getPoints()/setPoints()
  | 'point'; // move only (text); content edited via the inspector or inline

export interface CreateInput {
  id: string;
  /** Drag gesture start and end, native px. For a click, from equals to. */
  from: Pt;
  to: Pt;
  defaults: ToolDefaults;
}

export interface ToolDef<T extends EditItem = EditItem> {
  /** The item `type` this tool owns. Unique across the registry. */
  type: string;
  /** Toolbar label. */
  label: string;
  /** Single uppercase letter; the UI binds it when no input has focus. */
  hotkey?: string;
  handles: Handles;
  /** Full item schema (envelope + tool fields). Used to validate items before drawing. */
  schema: z.ZodType<T>;
  /** Build an item from a gesture. Return null when the gesture is too small to mean anything. */
  create(input: CreateInput): T | null;
  /** The only renderer. Draw in native px; must not depend on anything outside (item, env). */
  draw(ctx: Ctx2D, item: T, env: DrawEnv): void;
  /** Axis-aligned bounds in native px, for hit-testing, selection and handles. */
  bounds(item: T, env: DrawEnv): Box;
  /** Return a moved copy. Never mutate `item`. */
  translate(item: T, dx: number, dy: number): T;
  /** handles === 'box': return a copy fitted to `box`. */
  resize?(item: T, box: Box): T;
  /** handles === 'line': the two endpoints, and a copy with new endpoints. */
  getPoints?(item: T): [Pt, Pt];
  setPoints?(item: T, from: Pt, to: Pt): T;
}

/**
 * Identity function that gives a tool file full type inference.
 *
 *   export const rect = defineTool<RectItem>({ type: 'rect', ... });
 *
 * Adding a tool = one file in src/tools/ + one line in src/tools/index.ts.
 */
export function defineTool<T extends EditItem>(def: ToolDef<T>): ToolDef<T> {
  return def;
}
~~~~

## File: packages/annotate/src/layer.ts

~~~~ts
import type { Box, EditLayer } from '@snapdoc/contracts';
import type { ToolDefaults } from './define';

export const DEFAULT_COLOR = '#e5484d';

export type LayerSource = EditLayer['source'];

export function emptyLayer(source: LayerSource): EditLayer {
  return { schema: 1, source: { ...source }, crop: null, items: [] };
}

/**
 * Snap a crop to whole native pixels inside the image: integer x/y/w/h, w and h at least 1,
 * and x + w <= width, y + h <= height. Works from the edges so the window never shrinks
 * by more than the clamping needs.
 */
export function clampCrop(box: Box, width: number, height: number): Box {
  const x0 = Math.min(Math.max(Math.round(box.x), 0), width - 1);
  const y0 = Math.min(Math.max(Math.round(box.y), 0), height - 1);
  const x1 = Math.min(Math.max(Math.round(box.x + box.w), x0 + 1), width);
  const y1 = Math.min(Math.max(Math.round(box.y + box.h), y0 + 1), height);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** True when the crop is absent or covers the whole image (so it can be stored as null). */
export function isFullCrop(crop: Box | null, width: number, height: number): boolean {
  return !crop || (crop.x === 0 && crop.y === 0 && crop.w === width && crop.h === height);
}

/** A layer with no items and no effective crop is the same as no layer. */
export function isEmptyLayer(layer: EditLayer): boolean {
  return layer.items.length === 0 && isFullCrop(layer.crop, layer.source.width, layer.source.height);
}

/** Creation defaults scaled to the image, so 4K and 1280 px screenshots look alike on the page. */
export function defaultsForImage(width: number): ToolDefaults {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  return {
    color: DEFAULT_COLOR,
    strokeWidth: round2(Math.max(1, width / 400)),
    fontSize: round2(Math.max(10, width / 50)),
  };
}
~~~~

## File: packages/annotate/src/registry.ts

~~~~ts
import type { ToolDef } from './define';
import { allTools } from './tools/index';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = ToolDef<any>;

/** Every registered tool, in toolbar order. */
export const tools: readonly AnyTool[] = allTools;

const byType = new Map<string, AnyTool>();
for (const t of tools) {
  if (byType.has(t.type)) throw new Error(`duplicate tool type: ${t.type}`);
  byType.set(t.type, t);
}

export function getTool(type: string): AnyTool | undefined {
  return byType.get(type);
}

/** False for item types written by a newer build: such items are kept but never drawn. */
export function isKnown(type: string): boolean {
  return byType.has(type);
}

export function getToolByHotkey(key: string): AnyTool | undefined {
  const k = key.toUpperCase();
  return tools.find((t) => t.hotkey === k);
}
~~~~

## File: packages/annotate/src/tools/index.ts

~~~~ts
// Adding a tool = one file in this folder + one line here.
import type { ToolDef } from '../define';
import { arrow } from './arrow';
import { blur } from './blur';
import { ellipse } from './ellipse';
import { rect } from './rect';
import { text } from './text';

export { arrow, blur, ellipse, rect, text };
export type { ArrowItem } from './arrow';
export type { BlurItem } from './blur';
export type { EllipseItem } from './ellipse';
export type { RectItem } from './rect';
export type { TextItem } from './text';
export { effectiveBlock, minMosaicBlock, snapBoxOut, SOLID_FILL } from './blur';
export { effectiveSize, LINE_HEIGHT, PLATE_PAD } from './text';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const allTools: ToolDef<any>[] = [rect, ellipse, arrow, text, blur];
~~~~

## File: packages/annotate/src/tools/rect.ts

~~~~ts
import { z } from 'zod';
import { defineTool } from '../define';
import {
  BoxSchema,
  MIN_GESTURE_PX,
  StyleSchema,
  boxFromPoints,
  normaliseBox,
  resetState,
  translateBox,
} from './common';

const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('rect'),
  box: BoxSchema,
  style: StyleSchema,
  fill: z.string().optional(),
});
export type RectItem = z.infer<typeof schema>;

export const rect = defineTool<RectItem>({
  type: 'rect',
  label: 'Rectangle',
  hotkey: 'R',
  handles: 'box',
  schema,
  create({ id, from, to, defaults }) {
    const box = boxFromPoints(from, to);
    if (box.w < MIN_GESTURE_PX || box.h < MIN_GESTURE_PX) return null;
    return { id, type: 'rect', box, style: { color: defaults.color, width: defaults.strokeWidth } };
  },
  draw(ctx, item) {
    const { box, style, fill } = item;
    ctx.save();
    resetState(ctx);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(box.x, box.y, box.w, box.h);
    }
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.restore();
  },
  bounds: (item) => item.box,
  translate: (item, dx, dy) => ({ ...item, box: translateBox(item.box, dx, dy) }),
  resize: (item, box) => ({ ...item, box: normaliseBox(box) }),
});
~~~~

## File: packages/annotate/src/tools/arrow.ts

~~~~ts
import { z } from 'zod';
import type { Box } from '@snapdoc/contracts';
import { defineTool } from '../define';
import { PtSchema, StyleSchema, resetState, translatePt } from './common';

const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('arrow'),
  from: PtSchema,
  to: PtSchema,
  style: StyleSchema,
});
export type ArrowItem = z.infer<typeof schema>;

/** Head length as a multiple of the stroke width; the head is as wide as it is long. */
const HEAD_LEN = 5;
const HEAD_HALF_WIDTH = 0.5;

export const arrow = defineTool<ArrowItem>({
  type: 'arrow',
  label: 'Arrow',
  hotkey: 'A',
  handles: 'line',
  schema,
  create({ id, from, to, defaults }) {
    if (Math.hypot(to.x - from.x, to.y - from.y) < Math.max(4, defaults.strokeWidth * 2)) return null;
    return { id, type: 'arrow', from: { ...from }, to: { ...to }, style: { color: defaults.color, width: defaults.strokeWidth } };
  },
  draw(ctx, item) {
    const { from, to, style } = item;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len === 0) return;
    const ux = dx / len;
    const uy = dy / len;
    // Head geometry depends only on stroke width (clamped so a short arrow stays a head).
    const headLen = Math.min(style.width * HEAD_LEN, len);
    const half = headLen * HEAD_HALF_WIDTH;
    const bx = to.x - ux * headLen;
    const by = to.y - uy * headLen;
    ctx.save();
    resetState(ctx);
    ctx.strokeStyle = style.color;
    ctx.fillStyle = style.color;
    ctx.lineWidth = style.width;
    if (len > headLen) {
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      // Stop inside the head so the butt end of the shaft never shows beside the head.
      ctx.lineTo(bx + ux * headLen * 0.5, by + uy * headLen * 0.5);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(bx - uy * half, by + ux * half);
    ctx.lineTo(bx + uy * half, by - ux * half);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },
  bounds(item): Box {
    const { from, to, style } = item;
    const pad = Math.max(style.width, style.width * HEAD_LEN * HEAD_HALF_WIDTH);
    return {
      x: Math.min(from.x, to.x) - pad,
      y: Math.min(from.y, to.y) - pad,
      w: Math.abs(from.x - to.x) + pad * 2,
      h: Math.abs(from.y - to.y) + pad * 2,
    };
  },
  translate: (item, dx, dy) => ({
    ...item,
    from: translatePt(item.from, dx, dy),
    to: translatePt(item.to, dx, dy),
  }),
  getPoints: (item) => [{ ...item.from }, { ...item.to }],
  setPoints: (item, from, to) => ({ ...item, from: { ...from }, to: { ...to } }),
});
~~~~

## File: packages/annotate/src/tools/text.ts

~~~~ts
import { z } from 'zod';
import type { Box } from '@snapdoc/contracts';
import { defineTool } from '../define';
import type { DrawEnv } from '../define';
import { PtSchema, resetState, translatePt } from './common';

const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('text'),
  at: PtSchema,
  text: z.string(),
  size: z.number().positive(),
  color: z.string().min(1),
  plate: z.string().optional(),
});
export type TextItem = z.infer<typeof schema>;

export const LINE_HEIGHT = 1.25;
/** Plate padding as a fraction of the font size. */
export const PLATE_PAD = 0.25;

/** Font sizes below 1 px are drawn as 1 px (draw() and bounds() agree). */
export function effectiveSize(size: number): number {
  return Math.max(1, size);
}

export function textFont(size: number, env: Pick<DrawEnv, 'fontFamily'>): string {
  return `${effectiveSize(size)}px ${env.fontFamily}`;
}

/**
 * Explicit line breaks only: no auto-wrap, so engines cannot disagree on where lines break.
 * CRLF and lone CR count as one break.
 */
export function textLines(value: string): string[] {
  return value.replace(/\r\n?/g, '\n').split('\n');
}

export const text = defineTool<TextItem>({
  type: 'text',
  label: 'Text',
  hotkey: 'T',
  handles: 'point',
  schema,
  create({ id, from, defaults }) {
    return { id, type: 'text', at: { ...from }, text: 'Text', size: defaults.fontSize, color: defaults.color };
  },
  draw(ctx, item, env) {
    const lines = textLines(item.text);
    const size = effectiveSize(item.size);
    const lh = size * LINE_HEIGHT;
    ctx.save();
    resetState(ctx);
    ctx.font = textFont(item.size, env);
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    if (item.plate) {
      const pad = size * PLATE_PAD;
      let w = 0;
      for (const line of lines) w = Math.max(w, ctx.measureText(line).width);
      ctx.fillStyle = item.plate;
      ctx.fillRect(item.at.x - pad, item.at.y - pad, w + pad * 2, lh * lines.length + pad * 2);
    }
    ctx.fillStyle = item.color;
    lines.forEach((line, i) => ctx.fillText(line, item.at.x, item.at.y + i * lh));
    ctx.restore();
  },
  bounds(item, env): Box {
    const lines = textLines(item.text);
    const font = textFont(item.size, env);
    let w = 0;
    for (const line of lines) w = Math.max(w, env.measureText(line, font));
    const size = effectiveSize(item.size);
    const pad = item.plate ? size * PLATE_PAD : 0;
    return {
      x: item.at.x - pad,
      y: item.at.y - pad,
      w: Math.max(w, size * 0.5) + pad * 2,
      h: size * LINE_HEIGHT * lines.length + pad * 2,
    };
  },
  translate: (item, dx, dy) => ({ ...item, at: translatePt(item.at, dx, dy) }),
});
~~~~

## File: packages/annotate/src/tools/blur.ts (first 60 lines)

~~~~ts
import { z } from 'zod';
import type { Box } from '@snapdoc/contracts';
import { defineTool } from '../define';
import type { Ctx2D, DrawEnv } from '../define';
import {
  BoxSchema,
  MIN_GESTURE_PX,
  boxFromPoints,
  normaliseBox,
  resetState,
  translateBox,
} from './common';

/**
 * `block` is only meaningful for mosaic. A mosaic item without a usable block still draws
 * (at the minimum block size); a blur that fails this schema is drawn as a solid box by
 * drawableItem() (redaction fails closed, see ../drawable.ts).
 */
const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('blur'),
  box: BoxSchema,
  mode: z.enum(['mosaic', 'solid']),
  block: z.number().positive().optional(),
});
export type BlurItem = z.infer<typeof schema>;

export const SOLID_FILL = '#111';

/** Smallest mosaic cell for an image: light pixelation of text can be reversed. */
export function minMosaicBlock(width: number, height: number): number {
  return Math.max(12, Math.round(Math.min(width, height) / 100));
}

/** Effective integer cell size (native px) for an item on a given source. */
export function effectiveBlock(block: number | undefined, env: DrawEnv): number {
  const b = typeof block === 'number' && Number.isFinite(block) ? Math.round(block) : 0;
  return Math.max(b, minMosaicBlock(env.source.width, env.source.height));
}

/** Snap a box outward to whole native pixels so a redaction never leaves a fringe. */
export function snapBoxOut(box: Box): Box {
  const x0 = Math.floor(box.x);
  const y0 = Math.floor(box.y);
  const x1 = Math.ceil(box.x + box.w);
  const y1 = Math.ceil(box.y + box.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

type Cell = { x: number; y: number; w: number; h: number; style: string };

function rgba(r: number, g: number, b: number, a: number): string {
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a / 255})`;
}

function drawMosaic(ctx: Ctx2D, item: BlurItem, env: DrawEnv): void {
  const { width: W, height: H, data } = env.source;
  const block = effectiveBlock(item.block, env);
  const { x: x0, y: y0, w: bw, h: bh } = snapBoxOut(item.box);
  const x1 = x0 + bw;
~~~~

## File: apps/web/src/annotate/store.ts (first 80 lines)

~~~~ts
/**
 * State of one open image editor: the layer (with its undo history), selection, active
 * tool, crop draft and view. A vanilla Zustand store created per editor session, so tests
 * run it in Node and two editors never share state.
 *
 * Items are immutable: every change builds a new items array and goes through
 * `history.commit`. Items of unknown type are never touched, only carried along.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Box, EditItem, EditLayer, Pt } from '@snapdoc/contracts';
import {
  clampCrop,
  defaultsForImage,
  DEFAULT_COLOR,
  isDrawable,
  isFullCrop,
  outputWindow,
  type ToolDefaults,
} from '@snapdoc/annotate';
import {
  commit,
  createHistory,
  redo as redoHistory,
  undo as undoHistory,
  type CommitOptions,
  type History,
} from './history';
import { panBy, resolveView, zoomAt, type ResolvedView, type Size, type ViewState } from './view';

/** 'select' and 'crop' are modes of the editor; every other value is a registry tool type. */
export type ToolId = string;
export const SELECT = 'select';
export const CROP = 'crop';

export interface TextEditing {
  id: string;
  /** The item was created by this edit session: its creation and text merge into one undo step. */
  fresh: boolean;
}

export interface EditorState {
  history: History;
  selectedId: string | null;
  tool: ToolId;
  editing: TextEditing | null;
  /** Crop rectangle being adjusted in crop mode; null outside crop mode. */
  cropDraft: Box | null;
  /** Colour for new items; follows the last colour picked. */
  drawColor: string;
  view: ViewState;
  viewport: Size;

  select(id: string | null): void;
  setTool(tool: ToolId): void;
  addItem(item: EditItem, opts?: CommitOptions): void;
  updateItem(id: string, change: (item: EditItem) => EditItem, opts?: CommitOptions): void;
  removeItem(id: string): void;
  startTextEdit(id: string, fresh?: boolean): void;
  commitText(text: string): void;
  setCropDraft(box: Box): void;
  applyCrop(): void;
  resetCrop(): void;
  cancelCrop(): void;
  setDrawColor(color: string): void;
  undo(): void;
  redo(): void;
  replaceLayer(layer: EditLayer): void;
  setViewport(size: Size): void;
  zoomBy(factor: number, anchor?: Pt): void;
  zoomFit(): void;
  panBy(dx: number, dy: number): void;
}

export type EditorStore = StoreApi<EditorState>;

export function newId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID().slice(0, 8);
  return Math.random().toString(36).slice(2, 10);
}
~~~~

## File: apps/web/src/annotate/history.ts

~~~~ts
/**
 * Undo/redo as a snapshot stack of immutable layers. Pure functions, no React: every
 * commit is one entry, and rapid edits of the same control (a slider) coalesce into one.
 */
import type { EditLayer } from '@snapdoc/contracts';

/** Entries kept for undo. Layers share their unchanged items, so snapshots are cheap. */
export const MAX_HISTORY = 200;
/** Default idle gap within which commits with the same coalesce key merge. */
export const COALESCE_MS = 1000;

export interface History {
  past: readonly EditLayer[];
  present: EditLayer;
  future: readonly EditLayer[];
  /** Key and time of the commit that produced `present`, for coalescing. */
  key: string | null;
  at: number;
}

export interface CommitOptions {
  /** Commits with the same key within `window` ms of the previous one replace it. */
  coalesce?: string;
  window?: number;
  now?: number;
}

export function createHistory(layer: EditLayer): History {
  return { past: [], present: layer, future: [], key: null, at: 0 };
}

export const canUndo = (h: History): boolean => h.past.length > 0;
export const canRedo = (h: History): boolean => h.future.length > 0;

/** Same crop and the very same item objects in the same order: nothing worth an entry. */
export function sameLayer(a: EditLayer, b: EditLayer): boolean {
  if (a === b) return true;
  if (a.items.length !== b.items.length) return false;
  if (a.items.some((item, i) => item !== b.items[i])) return false;
  const ca = a.crop;
  const cb = b.crop;
  if (ca === cb) return true;
  return !!ca && !!cb && ca.x === cb.x && ca.y === cb.y && ca.w === cb.w && ca.h === cb.h;
}

export function commit(h: History, next: EditLayer, opts: CommitOptions = {}): History {
  if (sameLayer(h.present, next)) return h;
  const now = opts.now ?? Date.now();
  const key = opts.coalesce ?? null;
  const merge = key !== null && key === h.key && now - h.at <= (opts.window ?? COALESCE_MS) && h.past.length > 0;
  if (merge) {
    const base = h.past[h.past.length - 1] as EditLayer;
    // The merged edit ended up where it started (eg a slider dragged back): drop the entry.
    if (sameLayer(base, next)) return { past: h.past.slice(0, -1), present: next, future: [], key: null, at: now };
    return { past: h.past, present: next, future: [], key, at: now };
  }
  const past = [...h.past, h.present];
  if (past.length > MAX_HISTORY) past.shift();
  return { past, present: next, future: [], key, at: now };
}

export function undo(h: History): History {
  const prev = h.past[h.past.length - 1];
  if (!prev) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future], key: null, at: 0 };
}

export function redo(h: History): History {
  const next = h.future[0];
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future: h.future.slice(1), key: null, at: 0 };
}
~~~~

## File: apps/web/src/editor/extensions.ts

~~~~ts
/**
 * The extension list the editor runs: everything from the markdown codec, with React node
 * views attached to `image`, `rawMarkdown` and `rawInline` (names, attrs and schema stay the
 * codec's), plus editor-only behaviour that never touches the document (Mod-K, code labels,
 * upload placeholders).
 */
import { Extension, type AnyExtension, type Node } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import type { ComponentType } from 'react';
import { extensions as codecExtensions } from '@snapdoc/markdown';
import { ImageView } from './ImageView';
import { UploadPlaceholders } from './imageInsert';
import { promptLink } from './link';
import { RawBlockView, RawInlineView } from './RawView';

const VIEWS: Record<string, { view: ComponentType<ReactNodeViewProps>; as?: string; className?: string }> = {
  image: { view: ImageView, as: 'span', className: 'image-node' },
  rawMarkdown: { view: RawBlockView },
  rawInline: { view: RawInlineView, as: 'span' },
};

function withView(ext: AnyExtension): AnyExtension {
  const entry = VIEWS[ext.name];
  if (!entry) return ext;
  const { view, as, className } = entry;
  return (ext as Node).extend({
    addNodeView() {
      return ReactNodeViewRenderer(view, { as, className });
    },
  });
}

/** Shows a fenced block's language in its corner via a `data-language` attribute (CSS draws it). */
const CodeLanguageLabel = Extension.create({
  name: 'codeLanguageLabel',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          decorations: ({ doc }) => {
            const decorations: Decoration[] = [];
            doc.descendants((node, pos) => {
              const language: unknown = node.attrs.language;
              if (node.type.name === 'codeBlock' && typeof language === 'string' && language) {
                decorations.push(Decoration.node(pos, pos + node.nodeSize, { 'data-language': language }));
              }
              return node.type.name === 'doc' || !node.isLeaf;
            });
            return DecorationSet.create(doc, decorations);
          },
        },
      }),
    ];
  },
});

const LinkShortcut = Extension.create({
  name: 'linkShortcut',
  addKeyboardShortcuts() {
    return {
      'Mod-k': () => {
        promptLink(this.editor);
        return true;
      },
    };
  },
});

export const editorExtensions: AnyExtension[] = [
  ...codecExtensions.map(withView),
  CodeLanguageLabel,
  LinkShortcut,
  UploadPlaceholders,
];
~~~~

## File: apps/web/src/editor/Editor.tsx

~~~~tsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Editor as TiptapEditor, JSONContent } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import { markdownToPM, pmToMarkdown, type PMDoc } from '@snapdoc/markdown';
import type { DocId, ImageName } from '@snapdoc/contracts';
import { useToast } from '../shell/Toast';
import type { DocSync } from '../sync';
import { EditorEnvContext, type EditorEnv } from './EditorContext';
import { createEmitter, type Emitter } from './emitter';
import { editorExtensions } from './extensions';
import { imageFilesOf, skippedFilesMessage, uploadAndInsert } from './imageInsert';
import { safeOpenHref } from './link';
import type { PendingEdits } from './useDocSession';
import { Toolbar } from './Toolbar';
import './editor.css';

export interface EditorProps {
  docId: DocId;
  sync: DocSync;
  /** Markdown to show. Mount with a `key` that changes per document and per load: undo history never crosses a load. */
  markdown: string;
  /** Lets the session flush (or drop) pending serialisation (page hide, doc switch, load). */
  setPending(controls: PendingEdits | null): void;
  onEditImage(name: ImageName, alt: string): void;
}

const toDoc = (markdown: string): JSONContent => markdownToPM(markdown) as JSONContent;

/** The single editable surface for one open document. */
export function Editor({ docId, sync, markdown, setPending, onEditImage }: EditorProps) {
  const toast = useToast();
  const emitter = useRef<Emitter | null>(null);
  const editorRef = useRef<TiptapEditor | null>(null);
  const [initialContent] = useState(() => toDoc(markdown));

  const insertImages = useCallback(
    (files: File[], pos?: number) => {
      const editor = editorRef.current;
      if (!editor) return;
      void uploadAndInsert({ editor, docId, files, pos, onError: (message) => toast.show(message, 'error') });
    },
    [docId, toast],
  );
  const insertRef = useRef(insertImages);
  insertRef.current = insertImages;

  const editor = useEditor({
    extensions: editorExtensions,
    content: initialContent,
    editorProps: {
      attributes: { class: 'snap-prose', 'aria-label': 'Document' },
      handleDrop: (view, event, _slice, moved) => {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (moved || !files.length) return false;
        event.preventDefault();
        const images = imageFilesOf(files);
        const skipped = files.filter((f) => !images.includes(f));
        if (skipped.length) toast.show(skippedFilesMessage(skipped), 'error');
        if (images.length) insertRef.current(images, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        const files = imageFilesOf(data?.files);
        // Text (even alongside an image, as spreadsheets do) pastes as text; only bare images upload.
        if (!files.length || data?.getData('text/plain')) return false;
        event.preventDefault();
        insertRef.current(files);
        return true;
      },
      handleClick: (_view, _pos, event) => {
        const link = (event.target as HTMLElement).closest('a');
        const href = link && (event.ctrlKey || event.metaKey) ? safeOpenHref(link.getAttribute('href')) : null;
        if (!href) return false;
        window.open(href, '_blank', 'noopener,noreferrer');
        return true;
      },
    },
    // Fires for transactions that change the document only: never for open, scroll or selection.
    onUpdate: () => emitter.current?.touch(),
  });
  editorRef.current = editor;

  useEffect(() => {
    if (!editor) return;
    const e = createEmitter({ produce: () => pmToMarkdown(editor.getJSON() as PMDoc), sink: (md) => sync.change(md) });
    emitter.current = e;
    setPending({
      flush: () => {
        if (!editor.isDestroyed) e.flush();
      },
      cancel: () => e.cancel(),
    });
    return () => {
      try {
        if (!editor.isDestroyed) e.flush();
      } catch (error) {
        console.error('[editor] could not serialise on close', error);
      }
      e.cancel();
      setPending(null);
      emitter.current = null;
    };
  }, [editor, sync, setPending]);

  const env = useMemo<EditorEnv>(() => ({ docId, editImage: onEditImage }), [docId, onEditImage]);

  return (
    <EditorEnvContext.Provider value={env}>
      <div className="shrink-0 border-b px-6 py-1.5" style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}>
        <div className="mx-auto max-w-[840px]">{editor && <Toolbar editor={editor} onPickImages={(files) => insertImages(files)} />}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" style={{ background: 'var(--paper)' }}>
        <div className="mx-auto w-full max-w-[760px] px-8 pb-40 pt-12">
          <EditorContent editor={editor} />
        </div>
      </div>
    </EditorEnvContext.Provider>
  );
}
~~~~

## File: apps/server/src/app.ts

~~~~ts
import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ApiError } from '@snapdoc/contracts';
import { makeContext } from './context.js';
import { installErrorHandling } from './http.js';
import { docsRoutes } from './routes/docs.js';
import { editRoutes } from './routes/edits.js';
import { healthRoutes } from './routes/health.js';
import { imageRoutes } from './routes/images.js';
import { seedAndReconcile } from './seed.js';
import { openDb, Repo } from './store/db.js';

export interface BuildAppOptions {
  dataDir: string;
  seedDir: string;
  /** Built web app; served with SPA fallback when the folder exists. */
  webDist?: string;
  /** Default: on, except when NODE_ENV=test. */
  logger?: boolean;
}

/** JSON bodies carry markdown (up to 5M chars, up to 4 bytes each in UTF-8, plus escapes). */
const JSON_BODY_LIMIT = 32 * 1024 * 1024;

export function buildApp(opts: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: opts.logger ?? process.env.NODE_ENV !== 'test',
    bodyLimit: JSON_BODY_LIMIT,
  });
  installErrorHandling(app);

  const db = openDb(path.join(opts.dataDir, 'app.db'));
  const ctx = makeContext(opts.dataDir, new Repo(db));
  app.addHook('onClose', async () => {
    db.close();
  });
  seedAndReconcile(ctx, opts.seedDir, (msg) => app.log.warn(msg));

  healthRoutes(app, ctx);
  docsRoutes(app, ctx);
  imageRoutes(app, ctx);
  editRoutes(app, ctx);

  const serveWeb = opts.webDist !== undefined && existsSync(path.join(opts.webDist, 'index.html'));
  if (serveWeb && opts.webDist) {
    void app.register(fastifyStatic, { root: path.resolve(opts.webDist), wildcard: false });
  }
  app.setNotFoundHandler((req, reply) => {
    const isApi = req.url === '/api' || req.url.startsWith('/api/');
    if (serveWeb && req.method === 'GET' && !isApi) return reply.sendFile('index.html');
    const body: ApiError = { error: 'not_found', message: `No route for ${req.method} ${req.url.split('?')[0]}` };
    return reply.status(404).send(body);
  });

  return app;
}
~~~~

## File: apps/server/src/http.ts

~~~~ts
/** Error type, error handler and path-parameter validation shared by the routes. */
import type { FastifyError, FastifyInstance } from 'fastify';
import { DocIdSchema, ImageNameSchema, type ApiError, type DocId, type ImageName } from '@snapdoc/contracts';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function parseDocId(raw: unknown): DocId {
  const r = DocIdSchema.safeParse(raw);
  if (!r.success) throw new HttpError(400, 'invalid_doc_id', 'Document id must match [a-z0-9][a-z0-9-]{0,63}');
  return r.data;
}

export function parseImageName(raw: unknown): ImageName {
  const r = ImageNameSchema.safeParse(raw);
  if (!r.success) throw new HttpError(400, 'invalid_image_name', 'Image name is not a valid file name');
  return r.data;
}

const FASTIFY_CODES: Record<string, { status: number; code: string }> = {
  FST_ERR_CTP_INVALID_MEDIA_TYPE: { status: 415, code: 'unsupported_media_type' },
  FST_ERR_CTP_BODY_TOO_LARGE: { status: 413, code: 'payload_too_large' },
  FST_ERR_CTP_INVALID_JSON_BODY: { status: 400, code: 'invalid_json' },
  FST_ERR_CTP_EMPTY_JSON_BODY: { status: 400, code: 'invalid_json' },
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: { status: 400, code: 'invalid_content_length' },
  FST_ERR_CTP_EMPTY_BODY: { status: 400, code: 'empty_body' },
};

export function installErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | HttpError, req, reply) => {
    let status = 500;
    let code = 'internal';
    let message = 'Internal server error';
    if (err instanceof HttpError) {
      ({ status, code, message } = { status: err.status, code: err.code, message: err.message });
    } else {
      const mapped = err.code ? FASTIFY_CODES[err.code] : undefined;
      if (mapped) {
        status = mapped.status;
        code = mapped.code;
        message = err.message;
      } else if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
        status = err.statusCode;
        code = 'bad_request';
        message = err.message;
      } else {
        req.log.error(err);
      }
    }
    const body: ApiError = { error: code, message };
    return reply.status(status).send(body);
  });
}
~~~~

## File: apps/server/src/routes/edits.ts

~~~~ts
import type { FastifyInstance } from 'fastify';
import { EditLayerSchema, type SaveEditResponse } from '@snapdoc/contracts';
import { requireDoc, type AppContext } from '../context.js';
import { HttpError, parseDocId, parseImageName } from '../http.js';
import { findImage } from '../images.js';
import { sha256 } from '../store/files.js';

const MAX_LAYER_BYTES = 4 * 1024 * 1024;

/** JSON with object keys sorted at every depth; array order (z-order) is preserved. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(value).sort()) out[key] = sortKeys((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

export function editRoutes(app: FastifyInstance, ctx: AppContext): void {
  const path = '/api/docs/:id/edits/:name';
  type P = { Params: { id: string; name: string } };

  app.get<P>(path, async (req, reply) => {
    const id = parseDocId(req.params.id);
    const name = parseImageName(req.params.name);
    requireDoc(ctx, id);
    const row = ctx.repo.getEdit(id, name);
    const content = row ? ctx.repo.getBlob(row.layer_sha) : undefined;
    if (!row || content === undefined) throw new HttpError(404, 'not_found', `No edits for "${name}"`);
    return reply.type('application/json; charset=utf-8').header('ETag', `"${row.layer_sha}"`).send(content);
  });

  app.put<P & { Body: unknown }>(path, async (req) => {
    const id = parseDocId(req.params.id);
    const name = parseImageName(req.params.name);
    requireDoc(ctx, id);
    // Validate the envelope only; store what the client sent so unknown types and fields survive.
    const parsed = EditLayerSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, 'invalid_edit_layer', parsed.error.issues[0]?.message ?? 'Invalid edit layer');
    }
    const original = findImage(ctx, id, name);
    if (!original) throw new HttpError(404, 'not_found', `No image "${name}" in "${id}"`);
    if (parsed.data.source.sha256 !== original.info.sha256) {
      throw new HttpError(422, 'source_mismatch', 'layer.source.sha256 does not match the stored original');
    }
    const { width, height } = original.info;
    if (parsed.data.source.width !== width || parsed.data.source.height !== height) {
      throw new HttpError(422, 'source_mismatch', `layer.source is ${parsed.data.source.width}x${parsed.data.source.height} but the original is ${width}x${height}`);
    }
    const crop = parsed.data.crop;
    if (crop && (crop.x < 0 || crop.y < 0 || crop.x + crop.w > width || crop.y + crop.h > height)) {
      throw new HttpError(422, 'crop_out_of_bounds', `layer.crop must lie inside the ${width}x${height} image`);
    }
    const canonical = canonicalJson(req.body);
    if (Buffer.byteLength(canonical) > MAX_LAYER_BYTES) {
      throw new HttpError(413, 'payload_too_large', 'Edit layer is too large');
    }
    const layerSha = sha256(canonical);
    const existing = ctx.repo.getEdit(id, name);
    if (existing && existing.layer_sha === layerSha) {
      const same: SaveEditResponse = { layerSha, updatedAt: existing.updated_at };
      return same;
    }
    const updatedAt = new Date().toISOString();
    ctx.repo.transaction(() => {
      ctx.repo.putBlob(layerSha, 'layer', canonical);
      ctx.repo.upsertEdit(id, name, layerSha, updatedAt);
    });
    const saved: SaveEditResponse = { layerSha, updatedAt };
    return saved;
  });

  app.delete<P>(path, async (req, reply) => {
    const id = parseDocId(req.params.id);
    const name = parseImageName(req.params.name);
    requireDoc(ctx, id);
    ctx.repo.deleteEdit(id, name);
    return reply.status(204).send();
  });
}
~~~~

## Repo layout (git ls-files, trimmed)

~~~~
apps/server/package.json
apps/server/src/app.ts
apps/server/src/config.ts
apps/server/src/context.ts
apps/server/src/http.ts
apps/server/src/images.ts
apps/server/src/index.ts
apps/server/src/routes/docs.ts
apps/server/src/routes/edits.ts
apps/server/src/routes/health.ts
apps/server/src/routes/images.ts
apps/server/src/seed.ts
apps/server/src/store/db.ts
apps/server/src/store/files.ts
apps/server/src/title.ts
apps/server/tsconfig.json
apps/web/index.html
apps/web/package.json
apps/web/src/App.tsx
apps/web/src/annotate/AnnotatedImage.tsx
apps/web/src/annotate/CropOverlay.tsx
apps/web/src/annotate/Handles.tsx
apps/web/src/annotate/ImageEditor.tsx
apps/web/src/annotate/Inspector.tsx
apps/web/src/annotate/Stage.tsx
apps/web/src/annotate/TextOverlay.tsx
apps/web/src/annotate/Toolbar.tsx
apps/web/src/annotate/editVersion.ts
apps/web/src/annotate/history.test.ts
apps/web/src/annotate/history.ts
apps/web/src/annotate/index.ts
apps/web/src/annotate/saveLayer.test.ts
apps/web/src/annotate/saveLayer.ts
apps/web/src/annotate/store.test.ts
apps/web/src/annotate/store.ts
apps/web/src/annotate/testUtils.ts
apps/web/src/annotate/useCreateGesture.ts
apps/web/src/annotate/useEditor.ts
apps/web/src/annotate/useHotkeys.ts
apps/web/src/annotate/useImageAssets.ts
apps/web/src/annotate/useItemShapes.ts
apps/web/src/annotate/view.test.ts
apps/web/src/annotate/view.ts
apps/web/src/api.ts
apps/web/src/editor/Editor.tsx
apps/web/src/editor/EditorContext.ts
apps/web/src/editor/ImageView.tsx
apps/web/src/editor/RawView.tsx
apps/web/src/editor/Toolbar.tsx
apps/web/src/editor/editor.css
apps/web/src/editor/emitter.test.ts
apps/web/src/editor/emitter.ts
apps/web/src/editor/extensions.ts
apps/web/src/editor/imageInsert.test.ts
apps/web/src/editor/imageInsert.ts
apps/web/src/editor/link.ts
apps/web/src/editor/useDocSession.ts
apps/web/src/index.css
apps/web/src/main.tsx
apps/web/src/shell/Banner.tsx
apps/web/src/shell/ErrorBoundary.tsx
apps/web/src/shell/Sidebar.tsx
apps/web/src/shell/Toast.tsx
apps/web/src/shell/TopBar.tsx
apps/web/src/shell/useDocRoute.ts
apps/web/src/shell/useFileDropGuard.ts
apps/web/src/sync/SaveIndicator.tsx
apps/web/src/sync/docSync.test.ts
apps/web/src/sync/docSync.ts
apps/web/src/sync/docSyncEdge.test.ts
apps/web/src/sync/docSyncIdb.test.ts
apps/web/src/sync/drafts.ts
apps/web/src/sync/index.ts
apps/web/src/sync/lifecycle.test.ts
apps/web/src/sync/lifecycle.ts
apps/web/src/sync/loadDoc.test.ts
apps/web/src/sync/loadDoc.ts
apps/web/src/sync/loadDocIdb.test.ts
apps/web/src/sync/testUtils.ts
apps/web/src/sync/useSaveState.ts
apps/web/tsconfig.json
apps/web/vite.config.ts
packages/annotate/package.json
packages/annotate/src/compose.ts
packages/annotate/src/define.ts
packages/annotate/src/drawable.ts
packages/annotate/src/index.ts
packages/annotate/src/konva.ts
packages/annotate/src/layer.ts
packages/annotate/src/node-fonts.ts
packages/annotate/src/registry.ts
packages/annotate/src/tools/arrow.ts
packages/annotate/src/tools/blur.ts
packages/annotate/src/tools/common.ts
packages/annotate/src/tools/ellipse.ts
packages/annotate/src/tools/index.ts
packages/annotate/src/tools/rect.ts
packages/annotate/src/tools/text.ts
packages/annotate/tsconfig.json
packages/annotate/vitest.config.ts
packages/contracts/package.json
packages/contracts/src/index.ts
packages/contracts/tsconfig.json
packages/markdown/package.json
packages/markdown/src/blocks/blockquote.ts
packages/markdown/src/blocks/bulletList.ts
packages/markdown/src/blocks/codeBlock.ts
packages/markdown/src/blocks/doc.ts
packages/markdown/src/blocks/hardBreak.ts
packages/markdown/src/blocks/heading.ts
packages/markdown/src/blocks/horizontalRule.ts
packages/markdown/src/blocks/image.ts
packages/markdown/src/blocks/index.ts
packages/markdown/src/blocks/listItem.ts
packages/markdown/src/blocks/orderedList.ts
packages/markdown/src/blocks/paragraph.ts
packages/markdown/src/blocks/phrasing.ts
packages/markdown/src/blocks/rawInline.ts
packages/markdown/src/blocks/rawMarkdown.ts
packages/markdown/src/blocks/table.ts
packages/markdown/src/blocks/tableCell.ts
packages/markdown/src/blocks/tableHeader.ts
packages/markdown/src/blocks/tableRow.ts
packages/markdown/src/blocks/taskItem.ts
packages/markdown/src/blocks/taskList.ts
packages/markdown/src/blocks/text.ts
packages/markdown/src/codec.ts
packages/markdown/src/define.ts
packages/markdown/src/extensions.ts
packages/markdown/src/fidelity.ts
packages/markdown/src/frontmatter.ts
packages/markdown/src/index.ts
packages/markdown/src/marks/bold.ts
packages/markdown/src/marks/code.ts
packages/markdown/src/marks/index.ts
packages/markdown/src/marks/italic.ts
packages/markdown/src/marks/link.ts
packages/markdown/src/marks/strike.ts
packages/markdown/src/parse.ts
packages/markdown/src/util.ts
packages/markdown/tsconfig.json
packages/markdown/vitest.config.ts
~~~~
