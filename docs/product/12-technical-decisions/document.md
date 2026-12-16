# Major technical decisions

Each decision below states the problem, the options weighed, the choice made, the evidence behind it, and the cost accepted. The most foundational decisions come first.

## Keep Markdown on disk, metadata in SQLite

- **Problem:** Writers need readable, portable files outside the app, while the server needs atomic revisions, history, and export queues.
- **Options:** Store everything in a hosted database, store ProseMirror JSON files, or keep plain Markdown on disk with SQLite for metadata.
- **Choice:** Keep `<doc>/document.md` and `<doc>/images/` on disk; store revisions, trash flags, edit layers, version manifests, and export jobs in `data/app.db`.
- **Why:** Any text editor or git diff can inspect or edit a guide directly. Hand edits on disk are reconciled on open as an `import` version, and concurrent tab saves against a stale revision return HTTP 409 while preserving the rejected draft as a `conflict` version.
- **Cost accepted:** The server must coordinate atomic file writes ([`FsDocFiles`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/fs-doc-files.ts#L10)) with SQLite transactions. Copying `document.md` alone leaves out images, edit layers, and version history.

## Round-trip rich text through Markdown

- **Problem:** Writers want a single-surface rich editor, but editing one heading must not reformat the rest of the Markdown file.
- **Options:** A plain text editor with split preview, HTML storage, or Tiptap paired with a custom Markdown codec.
- **Choice:** Use Tiptap on the client and convert through our own `mdast` <-> ProseMirror codec ([`packages/markdown`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/codec.ts#L135)), preserving unsupported syntax verbatim in raw blocks.
- **Why:** Writers edit headings, lists, tables, images, and maps directly in one surface. `npm run test:roundtrip` proves byte-identical round-trips across all 3 sample documents and 44 fixtures, and [`scripts/check-product-docs.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/scripts/check-product-docs.ts#L31-L37) enforces the same on all 4 product docs.
- **Cost accepted:** Every new block or mark requires explicit encode/decode rules in [`packages/markdown/src/blocks/`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/blocks) or [`marks/`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/marks). Features like AI writing intentionally restrict output to a small, verifiable Markdown subset.

## Store screenshot edits separately from originals

- **Problem:** A writer often needs to reposition a callout, adjust a mask, undo a crop, or swap an updated screenshot without starting over.
- **Options:** Burn annotations into the PNG on save, duplicate the image on every edit, or store vector instructions in a JSON layer.
- **Choice:** Keep original images untouched under `images/` and store crop + annotation items in a validated [`EditLayer`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/contracts/src/index.ts#L145) JSON blob referenced by SHA-256. Share one tool registry and [`compose()`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src/compose.ts#L101) renderer ([`packages/annotate`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src)) between the browser editor and the PDF compositor.
- **Why:** Moving a callout updates coordinates in JSON; swapping a screenshot preserves existing marks; Konva-vs-compositor parity tests verify zero pixel drift between screen and PDF; opaque `mask` items snap outward to whole pixels and fail closed on export.
- **Cost accepted:** The original image file on disk still contains unredacted pixels. Writers must check and share the flattened PDF rather than the raw image folder.

## Make PDF exports deterministic and asynchronous

- **Problem:** PDF generation is slow enough to block editing, yet repeated exports of the same revision must produce byte-identical files that can be safely cached.
- **Options:** Browser `window.print()`, a custom PDF layout engine, or queued Playwright/Chromium renders in a worker thread with post-processing.
- **Choice:** Freeze an immutable `export` version and print metadata on [`POST /api/exports`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/routes/exports.ts#L34-L40), deduplicate and cache by SHA-256 key, render in a worker thread ([`WorkerRenderer`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/worker-renderer.ts#L32-L123)), and normalize timestamps, Skia tag IDs, and outline titles in [`pdf/postprocess.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/pdf/postprocess.ts#L280-L380).
- **Why:** Chromium gives accurate typography, pagination control, and crisp vector SVG for process maps without freezing the Fastify event loop. Deterministic bytes make cache reuse safe; changing `SNAPDOC_OWNER` or any text/layer changes the cache key automatically.
- **Cost accepted:** Chromium uses memory and startup time, and the team maintains the PDF post-processing pass and determinism test suites (`test:determinism`, `test:pagination`, `test:load`, `test:chaos`).

## Review AI drafts in a card before insertion

- **Problem:** A streamed model reply can look helpful at first and then end with unsafe Markdown, HTML, images, or broken structure.
- **Options:** Inline ghost text, direct insertion into the document while streaming, or a staging review card.
- **Choice:** Stream provisional text inside [`AiCard`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/editor/ai/AiCard.tsx), validate the complete output on both server ([`packages/markdown/src/writing.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/writing.ts#L9-L45)) and client ([`apps/web/src/editor/ai/insertion.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/editor/ai/insertion.ts#L86-L98)), and insert only when the writer clicks **Accept**.
- **Why:** Unaccepted text never touches autosave, history, or exports. [`ai-writing.e2e-suite.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test/e2e/ai-writing.e2e-suite.ts#L524-L526) verifies that unsafe replies like `![unsafe](/unsafe-image.png)` are rejected before any image fetch occurs, and accepted edits always undo in one step.
- **Cost accepted:** Even a two-word inline suggestion requires clicking **Accept**. Editing the document while a card is open marks the draft stale and closes it (keeping **Retry** and **Edit prompt**).

## Put Claude CLI behind a port

- **Problem:** Writing, selection edits, and process-map generation all need an AI provider that never stores API keys in snapdoc and can be swapped out in tests and demos.
- **Options:** Call a hosted HTTP API with stored keys, invoke the CLI inside route handlers, or define an `AiPort` interface with interchangeable adapters.
- **Choice:** Route every AI feature through `AiPort` ([`apps/server/src/ports.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L405-L416)). In production, [`ClaudeCliAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-claude-cli.ts#L359-L632) spawns the user's signed-in `claude -p` in an empty scratch directory with `--tools ""`, stripped credential env vars, and JSON on stdin. Tests and demo mode use [`FakeAiAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-fake.ts#L264) or [`NoneAiAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-none.ts#L5).
- **Why:** Guard checks, rate limits, timeouts, and SSE streaming run identically in tests, demos, and production. If the CLI startup event reports any tool or an API key source other than `none`, the adapter aborts with [`isolation_failed`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-claude-cli.ts#L252).
- **Cost accepted:** Live AI requires an installed, signed-in Claude CLI and sends the projected text context to Claude. Recorded fixtures verify plumbing and safety, not live prose quality.

## Save versions by content hash

- **Problem:** Autosaves, manual checkpoints, and exports create many versions of a guide that mostly share unchanged text or images.
- **Options:** Copy the entire document folder per version, store delta chains, or store immutable manifests referencing content-addressed blobs.
- **Choice:** Store a canonical manifest per version (Markdown SHA-256 plus every image's original SHA-256 and edit-layer SHA-256) in SQLite and deduplicate blobs by hash.
- **Why:** History and PDF export share the exact same manifest format. Editing one annotation reuses the Markdown blob; identical consecutive states are never stored twice; restoring a version records the current state first so **Undo** is safe.
- **Cost accepted:** Version rows depend on referenced blobs and original image files remaining intact, so any future garbage collection must trace live manifests before deleting blobs.

## Run OCR locally and return only boxes

- **Problem:** Screenshots often hold the exact emails, IBANs, tax IDs, and secret keys that must never leave the user's machine.
- **Options:** Manual redaction only, cloud OCR APIs, or local OCR behind [`OcrPort`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L447-L453) that returns only candidate coordinates and categories.
- **Choice:** Run `tesseract.js` in a local worker thread ([`TesseractOcrAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ocr-tesseract.ts#L53)) with bundled English training data (`@tesseract.js-data/eng`), match patterns in [`services/redact/`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/redact), cache by image SHA-256, and send only `{ kind, box }` candidates to the browser.
- **Why:** No screenshot pixels or recognized strings leave the machine, and the UI flags an IBAN or secret without echoing its raw value into the inspector list. Nothing is masked until the writer clicks **Mask** or **Mask all**.
- **Cost accepted:** The first scan warms the worker (~0.5 s) and a 2560x1440 capture takes ~2.5 s. OCR can miss text or misread low-contrast fields, so the writer still inspects the full screenshot.

## Store process maps inside the Markdown file

- **Problem:** Process diagrams need to travel with the guide, stay editable without external tools, and diff cleanly in version control.
- **Options:** Export static PNGs, store sidecar diagram files, or embed a versioned JSON block in Markdown.
- **Choice:** Store nodes and edges inside a fenced `snapdoc-flow` JSON block validated by [`packages/flow`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/flow/src/model.ts#L180), rendered interactively in the editor and as vector SVG in PDFs.
- **Why:** Moving or copying `document.md` preserves every diagram, text diffs show exact label and link changes, and an invalid or future-version block falls back safely to readable code without data loss.
- **Cost accepted:** The fixed 4x3 grid caps each map at 12 nodes and 18 edges; longer workflows must be split across multiple maps.
