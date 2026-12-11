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
