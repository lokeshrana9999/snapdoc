# Audit notes: snapdoc's four product docs

Walkthrough run on `http://127.0.0.1:3200` with `AI_ADAPTER=fake` and a throwaway `DATA_DIR`.

## Live app walkthrough observations

- First load opens `01-sso-onboarding-guide`. The header shows: `snapdoc`, breadcrumb `Documents / <title>`, `Documents` button, `Saved` indicator, AI status chip (`AI demo` with `AI_ADAPTER=fake`; `AI`, `AI · sign in`, or `AI off` with `claude`; hidden when `AI_ADAPTER=none`), `History`, and `Export PDF`.
- **Documents popover** (`Documents`): top row has `New guide`, `Rename`, `Delete`; below it, `Trash` appears when any guide is deleted (with `Restore <title>` buttons), followed by the list of live guides.
  - `New guide` creates a blank guide (`guide-<uuid>`) with an empty paragraph and navigates to it.
  - `Rename` opens an inline `Guide title` input + `Save title` / `Cancel` buttons, updating the first H1 heading via normal autosave.
  - `Delete` asks `Delete “<title>”? You can restore it from Documents.` with `Move to trash` / `Cancel`. Trashing navigates away to another live guide and keeps the guide's folder, images, and version history intact so `Restore <title>` brings it right back.
- **AI demo chip** (`AI demo`): opens a popover with two copyable recorded inputs:
  - Example paragraph (`Copy example paragraph`) for selection edits (`AI -> Turn into steps`, `Rewrite`, `Shorten`, `Fix grammar`).
  - Writing prompt `Draft a sign-in check` (`Copy writing prompt`) for empty-paragraph writing (`Write here`), plus instructions for `Summarise document`.
- **Writing with AI**:
  - Works from `/ai` -> `Write with AI`, `Ctrl+J`, or the toolbar `AI` button — only when the caret is in a plain top-level paragraph (NOT inside a table cell or list item). After accepting a numbered list, pressing `Enter` once stays inside the list (`3.`); pressing `Enter` twice exits to a plain paragraph.
  - Card opens with `Write here` and `Summarise document` tabs, instruction field, `View text` toggle, `Cancel`, and `Generate`.
  - Reviewing shows `Ready to review`, the proposed block under `INSERT HERE`, and `Accept`, `Discard`, `Retry`, `Edit prompt`.
  - Editing the document while a draft is open closes the draft with `Heads up` / `Document changed. Draft closed.` while keeping `Retry`, `Edit prompt`, and `Close`.
- **Screenshots & redaction**:
  - Insert via paste, drag-and-drop, `/image`, or the toolbar `Insert image` icon.
  - Clicking an image (or `Edit screenshot`) opens the modal editor (`Edit image <alt>`).
  - Top bar: `Undo` (`Ctrl+Z`), `Redo` (`Ctrl+Shift+Z`), zoom `-` / `+` / `Fit`, `Suggest redactions`, `Saved`, `Done`.
  - Bottom tool dock: `Select` (`V`), `Rectangle` (`R`), `Ellipse` (`O`), `Arrow` (`A`), `Text` (`T`), `Blur` (`B`), `Mask` (`M`), `Crop` (`C`), `Step number` (`N`), `Spotlight` (`S`).
  - Right inspector: `Suggested redactions` list (when scanned) with per-item `Mask` / `Dismiss` and `Mask all <n>`, plus `Style for new shapes` (`Classic`, `Highlight`, `Subtle`) and `Colour for new shapes`.
  - On `billing-redaction-screen.png`, local OCR flags 5 candidates (`Email address`, `IBAN`, `Key or secret`, `Tax ID`, `Key or secret`). `Mask all 5` places solid `#263638` opaque masks over each candidate in one undo step.
- **Process maps**:
  - `/flow` or `/map` opens the `Flow` slash item (`Process map`). Confirming opens the `New process map` card with `Start blank`, `From steps`, `Generate` (when AI is ready), and `Cancel`.
  - Selecting a map reveals its toolbar (`Add node`, `Connect`, `Rename`, `Delete node`, `Source`, and `Change map` when AI is ready).
- **Version history**:
  - `History` opens the `Version history` drawer with `+ Save version`, timeline entries (`You saved`, `Auto-save`, `Import`, `Export`, etc.), `Changes` (line diff + image edit diff), `Preview`, and `Restore this version`.
  - Restoring saves the current state first and shows an `Undo` banner.
- **Export PDF**:
  - `Export PDF` queues a background render. The bottom-right `Exports` button opens the tray showing status (`Queued` / `Rendering` / `Ready`), frozen revision hash, render time, page count, file size, and `Download` (which downloads `<exported title>.pdf`).

---

## Problems found in the current four docs

### 1. `10-how-snapdoc-works/document.md` (first-time writer)

- **Confusing opening ("Verify the credit"):** Opens cold with two disembodied steps (`1. Open the invoice. 2. Find Credit Applied and check the amount.`) without explaining what they are or showing the finished guide the reader is about to make.
- **Guide lifecycle (New guide / Rename / Delete / Trash) buried and unillustrated:** Crammed into a single dense paragraph at the top instead of starting the walkthrough at `Documents -> New guide` and covering accidental deletion in a "Fix it" section.
- **Broken AI narrative and demo-mode whiplash:** Tells the reader to ask AI for "two steps to check an invoice", then interrupts mid-paragraph with `AI_ADAPTER=fake`, points to an engineering doc (`see Code overview` — leaking internals), shows a screenshot of `Verify access / Open Settings / Select Sign in`, and then tells the reader at the end of a long paragraph to manually overwrite the AI output. Never explains the `AI demo` chip's copy buttons or why AI won't open inside lists/tables.
- **No "Fix it" section:** Common hiccups (AI unavailable / turning on demo mode, draft closed after an edit, deleted a guide by mistake, `/ai` or `/map` inside a table) are scattered across unrelated sections or missing.
- **Screenshot defects & mismatches:**
  - `history.png` was captured on sample 02 (`02-webhook-delivery-runbook`), so the History list leaks `Imported as first opened · 1104 words · 0 of 4 images edited` and shows three extra versions (`Mark as reviewed`, `Add comparison`, `Add escalation`) that the text never mentions.
  - `export.png` uses a single giant synthetic black rectangle (`w: 950, h: 805`) covering the whole left card (clipping the `Account Owner` label) instead of realistic field-level masks produced by `Suggest redactions` + `Mask`.
  - No screenshot shows the finished guide up front, nor `Documents -> New guide` / `Trash`.
- **Incomplete Shortcuts table:** Lists only 5 keys (`Ctrl+J`, `R`, `N`, `M`, `Ctrl+Z`), omitting `/`, `Ctrl+B`/`Ctrl+I`/`Ctrl+K`, `Ctrl+Shift+Z`, `Esc`, and the other image tools (`V`, `O`, `A`, `T`, `B`, `C`, `S`).

### 2. `11-architecture/document.md` (evaluating engineer)

- **Ports and adapters barely explained:** Only 3 sentences and 3 rows (`AiPort`, `Renderer`, `DocFiles`), missing the other key ports directly involved in the two traces (`JobStore`, `ExportFiles`, `EventStream`, `VersionStore`, `MetaRepo`, `ImageFiles`). Does not explain how `apps/server/src/app.ts` wires production adapters vs test fakes through `BuildAppOptions`.
- **Inaccurate context-exclusion wording:** Says writing context omits "marks" — ambiguous because ProseMirror calls bold/italic "marks" (and `writingContext.ts` actually keeps text inside bold/italic/links while stripping inline `code` and link URLs, plus images/OCR/annotations/maps/tables).
- **Trace steps don't map cleanly to the flow diagram or source files:** The numbered prose groups 8 diagram nodes into 4 dense paragraphs without naming the key modules (`routes/ai.ts`, `ai-guard.ts`, `services/ai.ts`, `services/export.ts`, `services/export-queue.ts`, `adapters/worker-renderer.ts`) so an engineer cannot jump straight into the code.
- **Export diagram arrow layout:** The `Cached? -> Download` (`Yes`) edge spans diagonally across the middle of the 2-row flow; laying out the cached shortcut cleanly on row 1/row 2 avoids awkward crossing.
- **Package table is good and short**, just needs crisp, exact descriptions matching the code.

### 3. `12-technical-decisions/document.md` (reviewer judging trade-offs)

- **Wrong priority order:** Opens with AI review card before explaining the fundamental storage model (Markdown on disk + SQLite), the Tiptap/Markdown round-trip codec, and non-destructive image layers.
- **Flat, hard-to-scan layout:** 45 separate bold-prefixed paragraphs (5 paragraphs × 9 decisions) blur together on the page. Grouping the 5 fields (`Problem`, `Options`, `Choice`, `Why`, `Cost accepted`) cleanly under each heading makes every trade-off scannable at a glance.
- **Imprecise wording / missing verified details:**
  - Uses "marks" instead of "annotations and masks" / "edit layers" in "Store marks separately".
  - Says "All four guides must survive a read and write byte for byte" — omits that `test:roundtrip` verifies byte-identity across all 3 sample docs and 44 fixtures too (and `check-product-docs.ts` checks the 4 product docs).
  - Could sharpen the options and accepted costs across several decisions so a reviewer sees real alternatives and real trade-offs.

### 4. `13-code-overview/document.md` (first-time contributor)

- **Unrewarding, contradictory 10-minute exercise:** Step 1 says "Leave the server running while you edit", Step 2 tells you to stop the server and run `npm start` (full Vite rebuild!) after editing `ai-prompts.ts`, Step 3 has you click `Generate`, and Step 4 tells you **nothing visibly changed** because `ai-fake.ts` ignores the prompt wording — and then asks you to edit assertions across 3 test files (`ai-prompts.test.ts`, `ai-flow.test.ts`, `ai-service.test.ts`). Also assumes PowerShell-only syntax with no POSIX equivalent.
  - **Better 10-minute change:** Edit `DEFAULT_OWNER` in `apps/server/src/config.ts`, run the 1-second unit test `npm test -w @snapdoc/server -- export-meta` (red -> update 3 lines in `apps/server/test/export-meta.test.ts` -> green), restart the server (`npm start -w @snapdoc/server`, no web rebuild needed), click **Export PDF**, and see the new owner printed live on the downloaded PDF (proving the cache key invalidated too).
- **Trivial port/adapter example:** Quotes 1-line `Clock` / `systemClock` instead of a meaningful I/O port like `ExportFiles` (`apps/server/src/ports.ts`) and `FsExportFiles` (`apps/server/src/adapters/fs-export-files.ts`), which demonstrates atomic writes, input validation, and how `app.ts` injects it into `ExportQueue`.
- **Missing environment variable in configuration table:** `CLAUDE_BIN` (used in `apps/server/src/adapters/ai-claude-cli.ts` and documented in `README.md`) is missing from Doc 13's table.
- **Folder map can be clearer:** Currently mixes specific AI files into a generic repo table; organizing by `apps/` and `packages/` with exact entry-point paths makes navigation faster for any contributor (not just AI work).
