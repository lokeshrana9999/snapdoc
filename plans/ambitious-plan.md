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
