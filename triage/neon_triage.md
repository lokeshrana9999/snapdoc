# Triage Report: Trupeer Take-Home (Markdown & Screenshot Editor)

## 1. Verdict

This take-home is testing **engineering judgment under print-layout and state-consistency traps**, not UI widget breadth: anyone can wire a markdown editor and `window.print()`, but almost every naive build breaks on round-trip fidelity, non-destructive coordinate mapping, Chromium PDF pagination, and concurrent exports. Because the next round is a live pairing session on this repo, clean modular boundaries matter as much as shipped polish.

**The 3 pass/fail deciders:**
1. **PDF layout & fidelity across all 3 samples:** zero split images (including the 1920×3740 tall capture), zero orphan headings, crisp 4K text, selectable copyable text, exact editor-to-PDF annotation alignment, and identical repeated exports.
2. **Non-destructive image editing that survives round-trip:** original pixels untouched, JSON edits re-openable/editable/resettable after reload, and transparency preserved on PNGs.
3. **Resilient async exports under load:** 10+ simultaneous exports complete cleanly from immutable snapshots without OOMing Chromium or blocking active editing.

---

## 2. Requirements Matrix

| Requirement | Priority | Difficulty | Main Risk | How to Verify |
| --- | --- | --- | --- | --- |
| One-command startup + preloaded 3 samples | P0 | S | Missing Chromium binary or broken relative `./images/` paths | Fresh clone → single command → all 3 samples open with images rendered |
| Single-surface inline markdown editor (headings, lists, links, blockquotes, inline/fenced code, tables, task lists) | P0 | M | Lossy markdown round-trip (tables, `ol start`, task lists, code languages) | Open all 3 samples → edit → reload → diff stored `.md` against expected |
| Image insert via upload, drag-drop, clipboard paste | P0 | S | Cursor position lost or large paste blocks UI | Upload PNG/JPG, drag file, paste screenshot → persists across reload |
| Markdown persisted in backend; reload never loses work | P0 | S | Debounced autosave race on rapid reload | Edit text, reload within 500ms, verify `beforeunload`/`flush` saved |
| In-place screenshot editor (shapes, text, blur, crop, undo/redo) | P0 | L | Coordinate drift between cropped view, zoomed canvas, and native pixels | Add shape + text + blur + crop → undo/redo → save → reopen → move/delete/reset crop |
| Non-destructive image + edit storage | P0 | M | Destructively baking crop/blur into original file or losing PNG alpha | Inspect disk: original untouched; reset crop restores full image; transparent PNG stays transparent |
| PDF: no split images, no orphan headings | P0 | M | Chromium ignores `break-after: avoid` on headings or clips tall images | Inspect every page boundary in PDFs of samples 01, 02, 03 |
| PDF: sharp hi-res images (4K) + selectable text | P0 | S | Canvas rasterization killing text selection, or downscaling 4K images | Copy text from PDF; zoom 400% on `delivery-logs-4k.png` log rows |
| PDF: pixel-exact annotations & crops | P0 | M | CSS `backdrop-filter` blur fails in PDF; font/coord drift vs Konva | Side-by-side compare editor vs PDF on Sample 03 (`INV-2026-0804` callout & redactions) |
| PDF: deterministic output | P0 | M | PDF metadata timestamps/IDs, font load race, async image decode | Export same doc twice → compare visual render + `sha256` after metadata normalization |
| Async export (keep editing while exporting) | P0 | M | Live edits mutating in-flight export | Trigger export → immediately edit doc → downloaded PDF matches pre-edit snapshot |
| 10+ concurrent exports without crash/degradation | P0 | M | Spawning 10 Chromium instances → OOM / event-loop starvation | Script fires 15 parallel `POST /exports` while editing → all 15 succeed, editor stays <50ms |
| **Bonus:** Local version history (text + image edits, inspect & revert) | P1 | M | Reverting text without reverting image edit layers (state skew) | Edit text + blur image → snapshot → edit again → revert → both text and blur restore |
| **Bonus:** Trupeer design language (`trupeer.ai`) | P2 | S | Spending 4 hours tweaking CSS before PDF edge cases work | Clean light surface, indigo/violet primary accent, crisp typography, generous whitespace |

---

## 3. Hard Cases from the Samples

### Sample 01 (`01-sso-onboarding-guide`)
- **Relative `./images/*.png` paths & italic notes under images:** Naive asset URLs break if the editor expects `/api/assets/:id`. **Mitigation:** Rewrite `./images/<name>` on import/load to document-scoped asset IDs while keeping clean markdown paths (`![alt](assets/<assetId>.png)`) on disk.
- **Wide inline code in tables & long XML URIs (`http://schemas.xmlsoap.org/...`):** Overflows A4 width and clips horizontally in PDF. **Mitigation:** Apply `overflow-wrap: anywhere` on `td code` and `white-space: pre-wrap; word-break: break-word` inside `<pre><code>` for print CSS.
- **2560px screenshots near headings (`Step 1` → paragraph → image):** Heading + 2-line intro can strand at page bottom if the image pushes to page 2. **Mitigation:** Wrap `h2/h3` + its immediately following sibling block in a print-only grouping wrapper (see §4), rather than relying solely on `break-after: avoid`.

### Sample 02 (`02-webhook-delivery-runbook`)
- **Non-indented fenced bash blocks inside a numbered list (§5 `1.` … `2.` … `3.` … `4.`):** CommonMark splits these into separate `<ol start="2">`, `<ol start="3">` lists. Naive Tiptap/markdown serializers strip `start` and renumber everything to `1. 1. 1. 1.`. **Mitigation:** Preserve `orderedList.attrs.start` in both editor schema and markdown serializer.
- **45-line Go code block (§2) & long JSON strings (§1):** Putting `break-inside: avoid` on `<pre>` causes massive half-page blank gaps or clips blocks taller than one page. **Mitigation:** Allow `<pre>` to break across pages (`break-inside: auto; orphans: 4; widows: 4`), wrap long lines, and never clip overflow.
- **4K image (`delivery-logs-4k.png`, 3840×2160) & JPEG (`incident-alert-timeline.jpg`):** Naive pipelines convert everything to compressed JPEG or resize to 1200px wide, destroying dense log legibility, or assume all images are `.png`. **Mitigation:** Preserve original MIME/bytes when unedited; render edited composites at full native `naturalWidth × naturalHeight` lossless PNG; serve raw high-res images to Chromium without downscaling.
- **7-row, 5-column status table (§3):** Splitting mid-row slices text across pages. **Mitigation:** `thead { display: table-header-group; }` and `tr { break-inside: avoid; }` so tables split cleanly between rows with repeating headers.

### Sample 03 (`03-checkout-visual-audit`)
- **Tall image (`checkout-fullpage-tall.png`, 1920×3740, ratio 1:1.95):** Exceeds single-page height at full width; naive Chromium print splits it across 2 pages or clips the bottom (`Ref #CHK-TALL-BOTTOM-9921`). **Mitigation:** Scale-to-fit single-page printable height at full native resolution (detailed in §5).
- **Transparent PNG (`payment-state-diagram.png`, 1800×906):** Flattening annotations to JPEG or onto an opaque canvas fill ruins transparency. **Mitigation:** Always composite onto a transparent canvas and output PNG when the source has alpha (or for all edited composites).
- **GFM task lists (`- [x]` / `- [ ]`) at the bottom:** Omitted from the brief's feature bullet list, yet present in Sample 03. **Mitigation:** Include `@tiptap/extension-task-list` + `@tiptap/extension-task-item` and `remark-gfm` from milestone 1.
- **Redaction + alignment test (`billing-redaction-screen.png`):** Explicitly tests blur over IBAN/PAN/secret, pixel-aligned callout shapes/text, and reversible crop. **Mitigation:** Use one shared coordinate space (original native pixels) and one deterministic Canvas2D compositor for both editor preview and PDF export.

---

## 4. Architecture Recommendation

### Editor Framework: **Tiptap v2 (`@tiptap/react` 2.11 + ProseMirror) + explicit `remark` (`unified` 11 / `remark-gfm` 4) round-trip bridge**
- **Why:** Tiptap gives Typora/Notion-style inline input rules out of the box, first-class React `NodeView`s (essential for clickable annotated screenshots), mature GFM tables/task lists, and clean extension hooks for the live pairing round.
- **Round-trip fidelity:** Avoid `tiptap-markdown` (lags Tiptap, drops `ol start` and custom image attributes). Write a small, unit-tested ~220-line `mdast ↔ ProseMirror JSON` converter using `remark-parse` + `remark-gfm` + `remark-stringify` (plus `lowlight` for syntax highlighting).
- **Tradeoff:** More upfront serializer code than Milkdown/BlockNote, but 100% deterministic markdown output with zero framework magic hiding round-trip bugs.

### Screenshot Editor & Non-Destructive Model: **Konva (`konva` 9.3 + `react-konva` 19) + shared Canvas2D compositor**
- **Data model (`AssetEditLayer` JSON):** All coordinates stored in **original-image native pixel space** (`0..naturalWidth`, `0..naturalHeight`) so viewport zoom, DPR, and crop never cause coordinate drift:
  ```ts
  interface AssetEditLayer {
    version: 1;
    crop: { x: number; y: number; width: number; height: number } | null; // native px
    annotations: Array<
      | { id: string; type: 'rect' | 'ellipse'; x: number; y: number; w: number; h: number; stroke: string; strokeWidth: number; fill?: string }
      | { id: string; type: 'arrow'; points: [number, number, number, number]; stroke: string; strokeWidth: number }
      | { id: string; type: 'text'; x: number; y: number; text: string; fontSize: number; color: string; bgColor?: string }
      | { id: string; type: 'blur'; x: number; y: number; w: number; h: number; strength: number } // deterministic mosaic/box blur
    >;
  }
  ```
- **Exact editor-to-PDF parity:** Never rely on CSS `backdrop-filter` in PDF (broken/inconsistent in Chromium print). Use a **single pure TypeScript `compositeImage(canvas, img, editLayer)` function** (Canvas2D: draw original → apply deterministic downscale-upscale pixelation/blur per `blur` region → draw shapes/arrows/text with a bundled webfont → extract `crop` rect to output canvas at 1:1 native pixels). Konva handles interactive editing/selection/undo-redo (immutable history stack in React/Zustand), while the document view and PDF export both consume the exact same composited output (baked via the shared compositor in Playwright/browser at native resolution, or cached PNG on save).
- **Tradeoff:** Baking edited PNGs at native resolution uses more RAM/disk than SVG overlays, but eliminates `backdrop-filter` failures and guarantees pixel-exact editor/PDF parity.

### Markdown Image & Edit References
- Store standard portable markdown: `![Alt text](./assets/<assetId>.png)` (keeping `samples/` import clean by copying original files into `data/docs/<docId>/assets/<assetId>.<ext>`).
- Keep the non-destructive `editLayer` JSON in SQLite (`assets` table keyed by `assetId`), **not** stuffed into markdown HTML/query strings. Markdown stays clean and human-readable; opening any doc resolves `assetId` → original image + `editLayer` JSON.
- **Tradeoff:** Copying raw `.md` alone won't carry annotations without its sidecar DB/JSON, which is fine for a local app and far cleaner than polluting markdown with base64 blobs.

### Backend + Storage: **Fastify 5 (`fastify` 5.2) + SQLite (`better-sqlite3` 11, WAL mode) + local disk**
- Canonical `.md` files live at `data/docs/<docId>/document.md` (written atomically via temp file + `rename`), original images at `data/docs/<docId>/assets/<assetId>.<ext>`, and cached PDFs at `data/exports/<jobId>.pdf`.
- SQLite stores `documents`, `assets` (original path, mime, width, height, `edit_layer_json`, `edit_hash`), `export_jobs`, and `versions` (for bonus).
- Single Fastify server serves `/api/*` and built Vite static assets (`@fastify/static`), started via one command (`npm start` or `npm run dev` with `concurrently`).
- **Tradeoff:** Local disk + SQLite doesn't scale horizontally, which is explicitly out of scope, and gives zero-config one-command startup with ACID job/version state.

### PDF Pipeline: **Playwright (`playwright` 1.49, Chromium) on a dedicated print HTML renderer**
- **Never** print the live Tiptap DOM. On export trigger, snapshot `{ markdown, assetsWithEditLayers }` immediately, render semantic print HTML via `unified` (`remark-parse` → `remark-gfm` → `remark-rehype` → `rehype-stringify`, plus `shiki` or `highlight.js` for code), and call `page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })`.
- **Pagination rules:**
  - **No orphan headings:** In a tiny `rehype` AST pass, wrap every `<h1>–<h4>` together with its immediately following sibling (paragraph, first list item, table header/small table, or image figure if it fits) inside `<div class="keep-with-next">` with `break-inside: avoid` (skipping the wrapper only if the following sibling is a giant code block or tall image, in which case attach `break-after: avoid` to the heading + short intro). This beats Chromium's flaky `break-after: avoid` alone.
  - **No split images:** `figure.doc-image { break-inside: avoid; page-break-inside: avoid; }` + `img { max-width: 100%; max-height: 255mm; width: auto; height: auto; display: block; margin: 0 auto; }`.
  - **Selectable text:** Pure HTML/CSS text with bundled self-hosted fonts (`Inter` + `JetBrains Mono`) — never rasterized.
  - **Sharp 4K images:** Embed full native-resolution PNG/JPEG (original bytes if unedited; native-pixel composited PNG if edited).
- **Tradeoff:** Headless Chromium adds ~250MB binary footprint and ~400–800ms per render vs `pdfkit`/`typst`, but gives unmatched HTML/CSS/table/code fidelity and native browser Canvas2D compositing parity.

### Async Export Job Queue: **SQLite-persisted queue + in-process worker pool (concurrency = 3) + persistent Chromium reuse**
- `POST /api/docs/:id/exports` captures an immutable snapshot (markdown + asset edit layers), inserts a `queued` row in `export_jobs`, and returns `202 Accepted` `{ jobId }` in <15ms.
- A lightweight in-process pool runs `MAX_CONCURRENT = 3` workers sharing **1 persistent Playwright `Browser`** (restarted cleanly every 100 jobs or on crash). Each job opens an isolated `browser.newContext()` + `page`, renders PDF to disk, marks `completed`, and closes the context in `finally`.
- Frontend subscribes via **SSE (`GET /api/exports/:jobId/stream`)** with automatic fallback to `GET /api/exports/:jobId` polling and a persistent "Exports" tray showing all active/finished jobs.
- **Tradeoff:** No Redis/BullMQ infrastructure to manage for one-command start; 3 concurrent Chromium contexts saturate CPU efficiently without triggering OOM under 10–20 simultaneous requests, while keeping Fastify's event loop free for editor saves.

---

## 5. The Tall-Image Problem

`checkout-fullpage-tall.png` is **1920×3740 px** (aspect ratio `1 : 1.95`). On A4 (`210×297mm`) with `15mm` left/right and `14mm` top/bottom margins, the printable box is **`180mm × 269mm`** (`1 : 1.49`). At full `180mm` width, the image wants `351mm` height — **82mm taller than a page**.

### Options
1. **Scale-to-fit single-page printable height (Recommended):** Constrain every image figure to `max-height: 255mm; max-width: 100%; width: auto; height: auto; break-inside: avoid;`, centered horizontally, with the full native `1920×3740` bitmap embedded.
   - *Math for `1920×3740`:* At `255mm` height, width is **`131mm`** (73% of page width), and effective resolution is **`372 DPI`** (`1920px / 5.16in`). Every section—including `Ref #CHK-TALL-BOTTOM-9921`—is sharp, readable, and zoomable without splitting.
2. **Slice across pages with overlap + "Continued 1/2" markers:** Preserves full `180mm` width, but **literally splits the screenshot across pages**, risking an automatic fail against *"No screenshot split across pages"*, and risks slicing through a horizontal text line or annotation.
3. **Variable-height PDF page (`@page tall { size: 210mm 380mm; }`):** Keeps full width and avoids splitting, but mixed page sizes break standard printing, look jarring in PDF viewers, and Chromium's named `@page` switching interacts poorly with preceding headings/margins.

### Recommendation
**Use Option 1 (fit-to-page-height at full native resolution).** It strictly satisfies *"no screenshot split across pages"* and *"sharp hi-res"* with uniform A4 pages, and for the actual `1920×3740` sample it stays 73% wide at >350 DPI. Document a clear boundary in the submission note: for truly extreme aspect ratios (`height / width > 3.5`, where fit-to-height would shrink width below ~40% of the page), an opt-in "slice with overlap markers" export setting would be the next step.

---

## 6. Determinism

"Visually and structurally identical" across repeated exports fails in five predictable places. Pin every one of them:

| Source of Drift | Why It Varies | How to Pin |
| --- | --- | --- |
| **PDF metadata & trailer `/ID`** | Chromium writes current `CreationDate`/`ModDate` and sometimes a fresh `/ID` on every `page.pdf()` call | Post-process the PDF buffer with **`pdf-lib` 1.17** (or strip/pin `CreationDate`/`ModDate` to a fixed epoch `2026-01-01T00:00:00Z` and set deterministic metadata/title); verify with a test that diffs structural/visual output + normalized hash |
| **Webfont loading races** | Fallback system font renders on cold start, webfont on warm start | Self-host `Inter` & `JetBrains Mono` WOFF2 locally (zero external CDN), preload in `<head>`, and `await page.evaluate(() => document.fonts.ready)` before `page.pdf()` |
| **Async image decoding** | Large 4K/tall PNGs still decoding when PDF snapshot fires | `await page.evaluate(() => Promise.all([...document.images].map(i => i.decode())))` after `load` |
| **Canvas/annotation rendering & blur** | Non-deterministic blur filters, anti-aliasing across viewport sizes, or random IDs | Fixed virtual viewport (`1280×900`, `deviceScaleFactor: 2`), deterministic integer-kernel pixelation/box-blur in the shared Canvas2D compositor, sort annotations strictly by array index, zero CSS transitions/animations (`* { animation: none !important; transition: none !important; }`) |
| **Dynamic content leaking into HTML** | Timestamps, random export job IDs, or non-deterministic CSS class hashes | Render print HTML purely from `(markdown, sortedAssets, fixedThemeCss)` with zero runtime timestamps or random UUIDs in the DOM |

---

## 7. Version History Bonus

**Verdict: Worth doing (~1.5–2 hours)** if designed into the schema on Day 1. The brief explicitly labels it **"high signal"**, and it naturally complements the snapshot model you already need for async PDF exports.

**Cheap, complete design (covers text + all image edits):**
- Table `doc_versions (id, doc_id, label, content_md, asset_edits_json, content_hash, created_at)` where `asset_edits_json` is a JSON map `{ [assetId]: AssetEditLayer }` of every referenced image's current edit layer. Original image files on disk are immutable and never deleted (only soft-unreferenced), so old versions always render cleanly.
- **When to snapshot:** automatically on meaningful boundaries (explicit "Save checkpoint", on closing the screenshot editor with changes, on idle after 60s of text edits, and right before every revert) — deduplicated by `sha256(content_md + canonical(asset_edits_json))` so no spam versions accumulate.
- **Inspect & revert UI:** Slide-over History drawer listing timestamps + short diff summary (`+12 / -3 lines, 1 image edited`), click a version to preview read-only rendered doc (with that version's image edits composited!), and a **"Restore this version"** button that writes both `document.md` and `assets.edit_layer_json` atomically in one SQLite transaction and records a new `"Restored from vN"` version (so revert is itself reversible).

---

## 8. Build Plan (~12 Focused Hours / 1–1.5 Days)

| Milestone | Scope | Est. | Done-Check |
| --- | --- | --- | --- |
| **M1: Repo, Backend & Sample Seed (P0)** | Monorepo (`client/`, `server/`, `shared/`), Fastify + SQLite WAL, sample importer loading `samples/01–03` on first boot, one-command `npm start` & `npm run dev`. | 1.5h | One command boots app; `GET /api/docs` returns all 3 samples with valid image URLs. |
| **M2: Markdown Editor + Round-Trip (P0)** | Tiptap v2 inline editor (headings, lists, `ol start`, task lists, tables, blockquotes, fenced code, links), custom `remark` round-trip serializer, image upload/drop/paste, debounced + `beforeunload` autosave. | 2.5h | Open all 3 samples, edit, reload → zero data loss; unit tests pass for round-trip on all 3 sample `.md` files. |
| **M3: Non-Destructive Screenshot Editor (P0)** | Shared `compositeImage()` Canvas2D module + Konva modal triggered by clicking any image; tools: rect/ellipse/arrow, text, blur, crop, undo/redo, reset crop; persists `AssetEditLayer` JSON. | 3h | Annotate + blur + crop Sample 03 #3, reload, reopen editor → every annotation moves/deletes, crop resets cleanly, Sample 03 #2 keeps PNG alpha. |
| **M4: Deterministic PDF Pipeline + Print Rules (P0)** | Dedicated print HTML renderer (`remark` + `shiki`/`hljs` + `keep-with-next` rehype pass), Playwright `page.pdf()`, self-hosted fonts, `fonts.ready` + `img.decode()`, `pdf-lib` metadata pinning, tall-image scaling. | 2.5h | Export all 3 samples (including edited Sample 03): visually inspect every page for no split images, no orphan headings, sharp 4K, selectable text, exact annotation alignment, and identical repeat export. |
| **M5: Async Export Queue + Load Test (P0)** | SQLite job table, persistent Playwright browser with 3-slot worker pool, snapshot-at-trigger, SSE + polling status UI tray, automated 15-concurrent-export stress script. | 1.5h | Fire 15 concurrent exports across all 3 samples while editing → 15/15 complete cleanly, zero crashes, editor stays responsive. |
| **M6: Version History + Trupeer Polish (P1/P2)** | `doc_versions` snapshots (text + image edits), History slide-over with read-only preview + atomic revert; clean Trupeer-inspired styling (crisp light UI, indigo accents, tight toolbar). | 2h | Edit text + blur image → revert to prior version → both restore cleanly; UI feels like a cohesive daily tool. |

**Cut list if time runs short (cut in this order):**
1. Trupeer visual polish beyond clean Tailwind defaults (P2).
2. Fancy diff highlighting inside Version History (keep snapshot list + full preview + revert).
3. Extra shape types (keep rect + arrow; drop ellipse if pressed).
4. **Never cut:** M1–M5, round-trip unit tests, tall-image handling, determinism pinning, or the 15-concurrent-export load script.

---

## 9. Top 5 Risks & Unknowns

1. **Konva ↔ Canvas2D annotation drift (especially text baseline, line-height, and crop offset):**
   - *Spike first (20 min):* Build the shared `compositeImage()` Canvas2D renderer before Konva, draw a known test fixture (`rect` + `text` + `blur` + `crop`) on a 2560×1440 image, and verify Konva's overlay aligns within 1px before wiring UI controls.
2. **Chromium `break-after: avoid` failing to prevent orphan headings in PDF:**
   - *Mitigation:* Don't trust `break-after: avoid` alone; implement the `rehype` `<div class="keep-with-next">` wrapper around `h2/h3` + next sibling block and verify visually on all 3 samples (especially Sample 02).
3. **Markdown round-trip corruption on Sample 02 (`ol start`) and Sample 03 (task lists):**
   - *Mitigation:* Write a Vitest round-trip test (`md → ProseMirror JSON → md → ProseMirror JSON`) against all 3 sample files in M2 so every serializer regression is caught immediately.
4. **Chromium memory growth / zombie processes under 10+ concurrent exports with 4K images:**
   - *Mitigation:* Cap concurrency at 3 `BrowserContext`s on 1 shared `Browser`, always `context.close()` in `finally`, recycle browser every 100 jobs, and run a 15-parallel-export benchmark in M5 measuring RSS peak.
5. **Playwright Chromium download breaking one-command start on reviewer's machine:**
   - *Mitigation:* Add a `postinstall` or pre-start check (`npx playwright install chromium` guarded by existence check) and document Node version (`.nvmrc` / `engines`) so `npm install && npm start` works cold on macOS/Linux/Windows.

---

## 10. Submission Note Skeleton

```markdown
# Trupeer Take-Home — Architecture & Engineering Notes

## 1. Quick Start & Verification
- One-command boot instructions, Node version, and URL.
- How to run the verification suite (markdown round-trip tests, determinism check, 15-concurrent-export stress test).

## 2. Key Architectural Decisions & Tradeoffs
- **Editor & Markdown Round-Trip:** Why Tiptap v2 + explicit `remark` bridge over split preview / `tiptap-markdown`; how `ol start`, tables, and task lists are preserved.
- **Non-Destructive Screenshot Model & Parity:** Native-pixel JSON edit layer + shared Canvas2D compositor (and why CSS `backdrop-filter` was rejected for PDF blur).
- **PDF Layout & Hard Cases:** Dedicated print HTML pipeline vs live DOM printing; heading-orphan grouping; 4K sharpness; transparent PNG preservation.
- **Handling Very Tall Screenshots (`1920×3740`):** Fit-to-page-height math (73% width, ~370 DPI) vs slicing / variable page sizes, and the threshold for extreme aspect ratios.
- **Determinism:** How fonts, image decoding, rendering order, and PDF metadata/trailer IDs (`pdf-lib`) are pinned.
- **Async Export Queue & Concurrency:** Snapshot-at-trigger semantics, SQLite queue, bounded Playwright worker pool (`N=3`), browser reuse & recycling.
- **Version History (if shipped):** Unified text + image-edit snapshot model and atomic revert.

## 3. What Doesn't Work Yet / Known Limitations
- Extreme aspect-ratio screenshots (`height/width > 3.5`) shrinking too narrow without an opt-in slice mode.
- Local single-node SQLite/filesystem queue (no distributed workers or multi-user CRDT/OT).
- Specific editor/annotation edge cases (e.g., rotated text, freehand drawing, offline external image URLs).

## 4. What's Next (With Another Day)
- Concrete prioritized list (e.g., opt-in tiled slicing for ultra-tall captures, visual diff in version history, Playwright visual regression CI check on PDF pages).
```
