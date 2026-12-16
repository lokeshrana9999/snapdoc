# Major technical decisions

Each decision below states the problem, the options weighed, the choice made, the evidence behind it, and the cost accepted. The most foundational decisions come first.

## Keep Markdown on disk, metadata in SQLite

- **Problem:** Writers need readable, portable files outside the app, while the server needs atomic revisions, history, and export queues.
- **Options:** Store everything in a hosted database, store ProseMirror JSON files, or keep plain Markdown on disk with SQLite for metadata.
- **Choice:** Keep `<doc>/document.md` and `<doc>/images/` on disk; store revisions, trash flags, edit layers, version manifests, and export jobs in `data/app.db`.
- **Why:** Any text editor or git diff can inspect or edit a guide directly. Hand edits on disk are reconciled on open as an `import` version, and concurrent tab saves against a stale revision return HTTP 409 while preserving the rejected draft as a `conflict` version.
- **Cost accepted:** The server must coordinate atomic file writes ([`FsDocFiles`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/fs-doc-files.ts#L10)) with SQLite transactions. Copying `document.md` alone leaves out images, edit layers, and version history.

Opening a guide reconciles the file with SQLite, which is what makes hand edits safe:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"open","kind":"start","label":"Open a guide","x":100,"y":80},
    {"id":"read","kind":"step","label":"Read the file bytes","x":300,"y":80},
    {"id":"known","kind":"decision","label":"Known to app.db?","x":500,"y":80},
    {"id":"first","kind":"step","label":"Insert row, rev 1, import","x":700,"y":80},
    {"id":"serve","kind":"end","label":"Serve text and revision","x":100,"y":240},
    {"id":"bump","kind":"step","label":"Revision + 1","x":300,"y":240},
    {"id":"match","kind":"decision","label":"SHA-256 matches row?","x":500,"y":240},
    {"id":"import","kind":"step","label":"Version: edited on disk","x":300,"y":400}
  ],
  "edges": [
    {"from":"open","to":"read"},
    {"from":"read","to":"known"},
    {"from":"known","to":"first","label":"No"},
    {"from":"known","to":"match","label":"Yes"},
    {"from":"first","to":"serve"},
    {"from":"match","to":"serve","label":"Yes"},
    {"from":"match","to":"import","label":"No"},
    {"from":"import","to":"bump"},
    {"from":"bump","to":"serve"}
  ]
}
```

## Round-trip rich text through Markdown

- **Problem:** Writers want a single-surface rich editor, but editing one heading must not reformat the rest of the Markdown file.
- **Options:** A plain text editor with split preview, HTML storage, or Tiptap paired with a custom Markdown codec.
- **Choice:** Use Tiptap on the client and convert through our own `mdast` <-> ProseMirror codec ([`packages/markdown`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/codec.ts#L135)), preserving unsupported syntax verbatim in raw blocks.
- **Why:** Writers edit headings, lists, tables, images, and maps directly in one surface. `npm run test:roundtrip` proves byte-identical round-trips across all 3 sample documents and 44 fixtures, and [`scripts/check-product-docs.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/scripts/check-product-docs.ts#L31-L37) enforces the same on all 4 product docs.
- **Cost accepted:** Every new block or mark requires explicit encode/decode rules in [`packages/markdown/src/blocks/`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/blocks) or [`marks/`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/marks). Features like AI writing intentionally restrict output to a small, verifiable Markdown subset.

One trip through the codec. Anything it does not understand passes through untouched:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"md","kind":"start","label":"document.md","x":100,"y":80},
    {"id":"parse","kind":"step","label":"Parse to mdast","x":300,"y":80},
    {"id":"topm","kind":"step","label":"mdast to ProseMirror","x":500,"y":80},
    {"id":"known","kind":"decision","label":"Syntax supported?","x":700,"y":80},
    {"id":"stringify","kind":"step","label":"Stringify Markdown","x":100,"y":240},
    {"id":"back","kind":"step","label":"ProseMirror to mdast","x":300,"y":240},
    {"id":"edit","kind":"step","label":"Edit in Tiptap","x":500,"y":240},
    {"id":"raw","kind":"step","label":"Keep verbatim raw block","x":700,"y":240},
    {"id":"same","kind":"decision","label":"Byte-identical in CI?","x":100,"y":400},
    {"id":"ship","kind":"end","label":"Safe to save","x":300,"y":400},
    {"id":"fail","kind":"end","label":"test:roundtrip fails","x":500,"y":400}
  ],
  "edges": [
    {"from":"md","to":"parse"},
    {"from":"parse","to":"topm"},
    {"from":"topm","to":"known"},
    {"from":"known","to":"edit","label":"Yes"},
    {"from":"known","to":"raw","label":"No"},
    {"from":"raw","to":"edit"},
    {"from":"edit","to":"back"},
    {"from":"back","to":"stringify"},
    {"from":"stringify","to":"same"},
    {"from":"same","to":"ship","label":"Yes"},
    {"from":"same","to":"fail","label":"No"}
  ]
}
```

## Store screenshot edits separately from originals

- **Problem:** A writer often needs to reposition a callout, adjust a mask, undo a crop, or swap an updated screenshot without starting over.
- **Options:** Burn annotations into the PNG on save, duplicate the image on every edit, or store vector instructions in a JSON layer.
- **Choice:** Keep original images untouched under `images/` and store crop + annotation items in a validated [`EditLayer`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/contracts/src/index.ts#L145) JSON blob referenced by SHA-256. Share one tool registry and [`compose()`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src/compose.ts#L101) renderer ([`packages/annotate`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/annotate/src)) between the browser editor and the PDF compositor.
- **Why:** Moving a callout updates coordinates in JSON; swapping a screenshot preserves existing marks; Konva-vs-compositor parity tests verify zero pixel drift between screen and PDF; opaque `mask` items snap outward to whole pixels and fail closed on export.
- **Cost accepted:** The original image file on disk still contains unredacted pixels. Writers must check and share the flattened PDF rather than the raw image folder.

The same edit layer feeds both renderers through one `compose()`, and a parity test holds them to zero pixel drift:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"png","kind":"start","label":"Original PNG, never changed","x":100,"y":80},
    {"id":"layer","kind":"start","label":"EditLayer JSON by SHA-256","x":300,"y":80},
    {"id":"figure","kind":"end","label":"Flattened figure in the PDF","x":700,"y":80},
    {"id":"konva","kind":"step","label":"Konva stage on screen","x":100,"y":240},
    {"id":"compose","kind":"decision","label":"compose() + tool registry","x":300,"y":240},
    {"id":"pdf","kind":"step","label":"PDF compositor","x":500,"y":240},
    {"id":"mask","kind":"decision","label":"Every mask opaque?","x":700,"y":240},
    {"id":"parity","kind":"step","label":"Parity test: 0 pixels apart","x":300,"y":400},
    {"id":"closed","kind":"end","label":"Export fails closed","x":700,"y":400}
  ],
  "edges": [
    {"from":"png","to":"compose"},
    {"from":"layer","to":"compose"},
    {"from":"compose","to":"konva"},
    {"from":"compose","to":"pdf"},
    {"from":"pdf","to":"mask"},
    {"from":"mask","to":"figure","label":"Yes"},
    {"from":"mask","to":"closed","label":"No"},
    {"from":"konva","to":"parity"},
    {"from":"pdf","to":"parity"}
  ]
}
```

## Make PDF exports deterministic and asynchronous

- **Problem:** PDF generation is slow enough to block editing, yet repeated exports of the same revision must produce byte-identical files that can be safely cached.
- **Options:** Browser `window.print()`, a custom PDF layout engine, or queued Playwright/Chromium renders in a worker thread with post-processing.
- **Choice:** Freeze an immutable `export` version and print metadata on [`POST /api/exports`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/routes/exports.ts#L34-L40), deduplicate and cache by SHA-256 key, render in a worker thread ([`WorkerRenderer`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/worker-renderer.ts#L32-L123)), and normalize timestamps, Skia tag IDs, and outline titles in [`pdf/postprocess.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/pdf/postprocess.ts#L280-L380).
- **Why:** Chromium gives accurate typography, pagination control, and crisp vector SVG for process maps without freezing the Fastify event loop. Deterministic bytes make cache reuse safe; changing `SNAPDOC_OWNER` or any text/layer changes the cache key automatically.
- **Cost accepted:** Chromium uses memory and startup time, and the team maintains the PDF post-processing pass and determinism test suites (`test:determinism`, `test:pagination`, `test:load`, `test:chaos`).

Determinism is what makes the cache safe. Any input that changes the PDF changes the key, so stale reuse cannot happen:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"click","kind":"start","label":"Click Export PDF","x":100,"y":80},
    {"id":"freeze","kind":"step","label":"Freeze manifest + metadata","x":300,"y":80},
    {"id":"key","kind":"step","label":"SHA-256 cache key","x":500,"y":80},
    {"id":"have","kind":"decision","label":"PDF for this key exists?","x":700,"y":80},
    {"id":"atomic","kind":"step","label":"Write <key>.pdf atomically","x":100,"y":240},
    {"id":"norm","kind":"step","label":"Normalize dates, tags, outline","x":300,"y":240},
    {"id":"print","kind":"step","label":"Chromium prints in a worker","x":500,"y":240},
    {"id":"reuse","kind":"end","label":"Reuse the bytes instantly","x":700,"y":240},
    {"id":"same","kind":"end","label":"Same input, same bytes","x":100,"y":400},
    {"id":"change","kind":"start","label":"Text, layer or owner changes","x":500,"y":400}
  ],
  "edges": [
    {"from":"click","to":"freeze"},
    {"from":"freeze","to":"key"},
    {"from":"key","to":"have"},
    {"from":"have","to":"reuse","label":"Yes"},
    {"from":"have","to":"print","label":"No"},
    {"from":"print","to":"norm"},
    {"from":"norm","to":"atomic"},
    {"from":"atomic","to":"same"},
    {"from":"change","to":"key","label":"New key"}
  ]
}
```

## Review AI drafts in a card before insertion

- **Problem:** A streamed model reply can look helpful at first and then end with unsafe Markdown, HTML, images, or broken structure.
- **Options:** Inline ghost text, direct insertion into the document while streaming, or a staging review card.
- **Choice:** Stream provisional text inside [`AiCard`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/editor/ai/AiCard.tsx), validate the complete output on both server ([`packages/markdown/src/writing.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/markdown/src/writing.ts#L9-L45)) and client ([`apps/web/src/editor/ai/insertion.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/web/src/editor/ai/insertion.ts#L86-L98)), and insert only when the writer clicks **Accept**.
- **Why:** Unaccepted text never touches autosave, history, or exports. [`ai-writing.e2e-suite.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/test/e2e/ai-writing.e2e-suite.ts#L524-L526) verifies that unsafe replies like `![unsafe](/unsafe-image.png)` are rejected before any image fetch occurs, and accepted edits always undo in one step.
- **Cost accepted:** Even a two-word inline suggestion requires clicking **Accept**. Editing the document while a card is open marks the draft stale and closes it (keeping **Retry** and **Edit prompt**).

A draft has to pass four checks before it can touch the document, and the writer has the last word:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"gen","kind":"start","label":"Generate","x":100,"y":80},
    {"id":"stream","kind":"step","label":"Stream provisional text","x":300,"y":80},
    {"id":"server","kind":"decision","label":"Server validator passes?","x":500,"y":80},
    {"id":"moved","kind":"decision","label":"Doc edited meanwhile?","x":700,"y":80},
    {"id":"history","kind":"end","label":"Autosave, history, exports","x":100,"y":240},
    {"id":"tx","kind":"step","label":"One undoable transaction","x":300,"y":240},
    {"id":"accept","kind":"decision","label":"Writer clicks Accept?","x":500,"y":240},
    {"id":"client","kind":"decision","label":"Schema + worker round-trip?","x":700,"y":240},
    {"id":"discard","kind":"end","label":"Discard: zero edits","x":300,"y":400},
    {"id":"rejected","kind":"end","label":"Rejected: nothing inserted","x":500,"y":400},
    {"id":"stale","kind":"end","label":"Stale: Retry or Edit prompt","x":700,"y":400}
  ],
  "edges": [
    {"from":"gen","to":"stream"},
    {"from":"stream","to":"server"},
    {"from":"server","to":"moved","label":"Yes"},
    {"from":"server","to":"rejected","label":"No"},
    {"from":"moved","to":"stale","label":"Yes"},
    {"from":"moved","to":"client","label":"No"},
    {"from":"client","to":"accept","label":"Yes"},
    {"from":"client","to":"rejected","label":"No"},
    {"from":"accept","to":"tx","label":"Yes"},
    {"from":"accept","to":"discard","label":"No"},
    {"from":"tx","to":"history"}
  ]
}
```

## Put Claude CLI behind a port

- **Problem:** Writing, selection edits, and process-map generation all need an AI provider that never stores API keys in snapdoc and can be swapped out in tests and demos.
- **Options:** Call a hosted HTTP API with stored keys, invoke the CLI inside route handlers, or define an `AiPort` interface with interchangeable adapters.
- **Choice:** Route every AI feature through `AiPort` ([`apps/server/src/ports.ts`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L405-L416)). In production, [`ClaudeCliAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-claude-cli.ts#L359-L632) spawns the user's signed-in `claude -p` in an empty scratch directory with `--tools ""`, stripped credential env vars, and JSON on stdin. Tests and demo mode use [`FakeAiAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-fake.ts#L264) or [`NoneAiAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-none.ts#L5).
- **Why:** Guard checks, rate limits, timeouts, and SSE streaming run identically in tests, demos, and production. If the CLI startup event reports any tool or an API key source other than `none`, the adapter aborts with [`isolation_failed`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ai-claude-cli.ts#L252).
- **Cost accepted:** Live AI requires an installed, signed-in Claude CLI and sends the projected text context to Claude. Recorded fixtures verify plumbing and safety, not live prose quality.

What `ClaudeCliAdapter` does on every run. Isolation is checked from the CLI's own startup event, not assumed:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"run","kind":"start","label":"AiPort.run()","x":100,"y":80},
    {"id":"spawn","kind":"step","label":"Spawn claude -p in empty dir","x":300,"y":80},
    {"id":"strip","kind":"step","label":"No tools, API keys stripped","x":500,"y":80},
    {"id":"stdin","kind":"step","label":"Payload as JSON on stdin","x":700,"y":80},
    {"id":"deltas","kind":"end","label":"Text deltas, then result","x":100,"y":240},
    {"id":"line","kind":"decision","label":"Tool use or malformed line?","x":300,"y":240},
    {"id":"read","kind":"step","label":"Read stream-json lines","x":500,"y":240},
    {"id":"init","kind":"decision","label":"init: no tools, no API key?","x":700,"y":240},
    {"id":"bad","kind":"end","label":"bad_output","x":300,"y":400},
    {"id":"iso","kind":"end","label":"isolation_failed","x":700,"y":400}
  ],
  "edges": [
    {"from":"run","to":"spawn"},
    {"from":"spawn","to":"strip"},
    {"from":"strip","to":"stdin"},
    {"from":"stdin","to":"init"},
    {"from":"init","to":"read","label":"Yes"},
    {"from":"init","to":"iso","label":"No"},
    {"from":"read","to":"line"},
    {"from":"line","to":"bad","label":"Yes"},
    {"from":"line","to":"deltas","label":"No"}
  ]
}
```

## Save versions by content hash

- **Problem:** Autosaves, manual checkpoints, and exports create many versions of a guide that mostly share unchanged text or images.
- **Options:** Copy the entire document folder per version, store delta chains, or store immutable manifests referencing content-addressed blobs.
- **Choice:** Store a canonical manifest per version (Markdown SHA-256 plus every image's original SHA-256 and edit-layer SHA-256) in SQLite and deduplicate blobs by hash.
- **Why:** History and PDF export share the exact same manifest format. Editing one annotation reuses the Markdown blob; identical consecutive states are never stored twice; restoring a version records the current state first so **Undo** is safe.
- **Cost accepted:** Version rows depend on referenced blobs and original image files remaining intact, so any future garbage collection must trace live manifests before deleting blobs.

Three triggers feed one manifest format, and restore is itself a recorded change:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"idle","kind":"start","label":"Idle 60 s after edits","x":100,"y":80},
    {"id":"restore","kind":"start","label":"Restore this version","x":300,"y":80},
    {"id":"snap","kind":"step","label":"Snapshot current state first","x":500,"y":80},
    {"id":"apply","kind":"end","label":"Apply old version, Undo ready","x":700,"y":80},
    {"id":"manual","kind":"start","label":"Save version","x":100,"y":240},
    {"id":"hash","kind":"step","label":"Hash text, images, layers","x":300,"y":240},
    {"id":"dup","kind":"decision","label":"Same as latest version?","x":500,"y":240},
    {"id":"row","kind":"step","label":"Insert manifest row","x":700,"y":240},
    {"id":"export","kind":"start","label":"Export PDF","x":100,"y":400},
    {"id":"skip","kind":"end","label":"Reuse the newest version","x":500,"y":400},
    {"id":"blobs","kind":"end","label":"Blobs shared by hash","x":700,"y":400}
  ],
  "edges": [
    {"from":"idle","to":"hash"},
    {"from":"manual","to":"hash"},
    {"from":"export","to":"hash"},
    {"from":"hash","to":"dup"},
    {"from":"dup","to":"skip","label":"Yes"},
    {"from":"dup","to":"row","label":"No"},
    {"from":"row","to":"blobs"},
    {"from":"restore","to":"snap"},
    {"from":"snap","to":"apply"}
  ]
}
```

## Run OCR locally and return only boxes

- **Problem:** Screenshots often hold the exact emails, IBANs, tax IDs, and secret keys that must never leave the user's machine.
- **Options:** Manual redaction only, cloud OCR APIs, or local OCR behind [`OcrPort`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/ports.ts#L447-L453) that returns only candidate coordinates and categories.
- **Choice:** Run `tesseract.js` in a local worker thread ([`TesseractOcrAdapter`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/adapters/ocr-tesseract.ts#L53)) with bundled English training data (`@tesseract.js-data/eng`), match patterns in [`services/redact/`](https://github.com/lokeshrana9999/snapdoc/tree/c7e77c87efceb2a9d33e67af6304b505088706ce/apps/server/src/services/redact), cache by image SHA-256, and send only `{ kind, box }` candidates to the browser.
- **Why:** No screenshot pixels or recognized strings leave the machine, and the UI flags an IBAN or secret without echoing its raw value into the inspector list. Nothing is masked until the writer clicks **Mask** or **Mask all**.
- **Cost accepted:** The first scan warms the worker (~0.5 s) and a 2560x1440 capture takes ~2.5 s. OCR can miss text or misread low-contrast fields, so the writer still inspects the full screenshot.

Pixels and recognized text stay inside the server. Only boxes and categories cross to the browser:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"click","kind":"start","label":"Suggest redactions","x":100,"y":80},
    {"id":"cache","kind":"decision","label":"Cached for image SHA-256?","x":300,"y":80},
    {"id":"worker","kind":"step","label":"tesseract.js local worker","x":500,"y":80},
    {"id":"match","kind":"step","label":"Match emails, IBANs, secrets","x":700,"y":80},
    {"id":"none","kind":"end","label":"Nothing masked","x":300,"y":240},
    {"id":"reuse","kind":"step","label":"Reuse cached OCR result","x":500,"y":240},
    {"id":"send","kind":"step","label":"Send only { kind, box }","x":700,"y":240},
    {"id":"masked","kind":"end","label":"Mask items added","x":100,"y":400},
    {"id":"decide","kind":"decision","label":"Writer clicks Mask?","x":300,"y":400},
    {"id":"list","kind":"step","label":"Inspector lists candidates","x":500,"y":400}
  ],
  "edges": [
    {"from":"click","to":"cache"},
    {"from":"cache","to":"worker","label":"No"},
    {"from":"cache","to":"reuse","label":"Yes"},
    {"from":"worker","to":"match"},
    {"from":"match","to":"send"},
    {"from":"reuse","to":"send"},
    {"from":"send","to":"list"},
    {"from":"list","to":"decide"},
    {"from":"decide","to":"masked","label":"Yes"},
    {"from":"decide","to":"none","label":"No"}
  ]
}
```

## Store process maps inside the Markdown file

- **Problem:** Process diagrams need to travel with the guide, stay editable without external tools, and diff cleanly in version control.
- **Options:** Export static PNGs, store sidecar diagram files, or embed a versioned JSON block in Markdown.
- **Choice:** Store nodes and edges inside a fenced `snapdoc-flow` JSON block validated by [`packages/flow`](https://github.com/lokeshrana9999/snapdoc/blob/c7e77c87efceb2a9d33e67af6304b505088706ce/packages/flow/src/model.ts#L180), rendered interactively in the editor and as vector SVG in PDFs.
- **Why:** Moving or copying `document.md` preserves every diagram, text diffs show exact label and link changes, and an invalid or future-version block falls back safely to readable code without data loss.
- **Cost accepted:** The fixed 4x3 grid caps each map at 12 nodes and 18 edges; longer workflows must be split across multiple maps.

This document is its own example: every diagram here is a fenced block that went through this path.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"fence","kind":"start","label":"snapdoc-flow fence in .md","x":100,"y":80},
    {"id":"valid","kind":"decision","label":"Valid JSON, v1, in limits?","x":300,"y":80},
    {"id":"grid","kind":"step","label":"Place nodes on 4x3 grid","x":500,"y":80},
    {"id":"route","kind":"step","label":"Route links through gutters","x":700,"y":80},
    {"id":"serialize","kind":"step","label":"Canonical serialize","x":100,"y":240},
    {"id":"code","kind":"step","label":"Render as a code block","x":300,"y":240},
    {"id":"svg","kind":"end","label":"Vector SVG in the PDF","x":500,"y":240},
    {"id":"canvas","kind":"end","label":"Interactive canvas","x":700,"y":240},
    {"id":"edit","kind":"start","label":"Edit on the canvas","x":100,"y":400},
    {"id":"kept","kind":"end","label":"Source kept, no data loss","x":300,"y":400}
  ],
  "edges": [
    {"from":"fence","to":"valid"},
    {"from":"valid","to":"grid","label":"Yes"},
    {"from":"valid","to":"code","label":"No"},
    {"from":"grid","to":"route"},
    {"from":"route","to":"canvas"},
    {"from":"route","to":"svg"},
    {"from":"code","to":"kept"},
    {"from":"edit","to":"serialize"},
    {"from":"serialize","to":"fence"}
  ]
}
```
