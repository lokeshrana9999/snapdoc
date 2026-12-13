# Major technical decisions

## Review AI text before insertion

**Problem** A streamed reply can look useful before an unsafe final line arrives.

**Options** Ghost text, direct insertion or a review card.

**Choice** Keep the draft in a card until validation finishes and the writer clicks Accept.

**Why** A writer can read the complete change and undo it in one step. The browser test rejects `![unsafe](/unsafe-image.png)` without fetching the image. The recorded `Verify access` draft passes and inserts two numbered steps.

**Cost** An extra click for even a few words. If the document changes under the draft, the writer may need to try again.

## Make PDF output deterministic

**Problem** Two copies of the same revision need to agree down to the bytes.

**Options** Browser print, a custom PDF layout engine or a controlled Chromium render.

**Choice** Freeze the version and print metadata. Queue matching requests together and print with Playwright in a worker. Normalize timestamps and tag identifiers.

**Why** Chromium handles text layout and vector maps. Stable bytes make a cached copy reusable. Change the printed owner and the cache key changes too.

**Cost** Chromium needs memory and startup time. The team maintains a PDF post-processing pass and tests repeated renders.

## Keep Markdown on disk

**Problem** Writers need to read their work outside the app.

**Options** A hosted database, editor JSON or local Markdown files.

**Choice** Keep `document.md` beside images and edit layers. Use SQLite for revisions and history.

**Why** A text editor can open the current guide. If two tabs save different drafts against one revision, the second draft becomes a conflict version.

**Cost** The server must coordinate file writes with database updates. A copy of the Markdown file alone leaves out images and history.

## Round-trip rich text through Markdown

**Problem** Editing a heading should leave the rest of the file readable.

**Options** A raw text area, HTML storage or Tiptap with a Markdown codec.

**Choice** Use Tiptap for editing and test the supported Markdown through both conversions.

**Why** Writers can edit lists visually. All four guides must survive a read and write byte for byte.

**Cost** Every new block needs conversion rules. A writing suggestion with a table falls outside the accepted subset.

## Store marks separately

**Problem** A reviewer may need to move a mask or undo a crop.

**Options** Overwrite the PNG, keep image copies or save drawing instructions.

**Choice** Keep the original and a JSON layer with its dimensions, hash, crop and marks.

**Why** Moving a step changes a coordinate. The editor and PDF compositor share the tool drawing code.

**Cost** The source still exposes private pixels. Share the flattened PDF after checking the masks.

## Save versions by content

**Problem** Many versions of one guide share the same text or marks.

**Options** Full folder copies, chains of differences or manifests pointing to hashed content.

**Choice** Record a manifest and reuse unchanged blobs by hash.

**Why** Changing one mask can reuse the text. Restore records the current state first, so Undo can bring it back.

**Cost** A version depends on the content it references. Cleanup has to preserve anything still in use.

## Put Claude behind a port

**Problem** Writing, transformations and maps all need a provider that tests can replace.

**Options** Call a hosted API directly, embed CLI calls in routes or inject an adapter.

**Choice** Give the service an `AiPort`. Run Claude in a scratch directory with tools disabled. Tests can inject recorded replies.

**Why** The same request checks run for a demo and a live draft. Unexpected tools in the CLI startup event cause `isolation_failed`.

**Cost** Live use requires an installed, signed-in CLI. The selected context goes to the provider. A recording cannot judge prompt quality.

## Find sensitive text locally

**Problem** A screenshot can contain the very secrets the writer needs to hide.

**Options** Manual inspection, hosted OCR or local recognition with review.

**Choice** Run Tesseract locally. Return candidate boxes and kinds without the matched text. Let the writer apply masks.

**Why** An account number can be flagged as an IBAN without copying its value into the suggestions list.

**Cost** Recognition takes time and can miss text. The writer still checks the whole image.

## Store the map inside the guide

**Problem** A diagram needs to remain editable when its Markdown file moves.

**Options** A bitmap, a separate graph file or a fenced JSON block.

**Choice** Store nodes and edges in a versioned `snapdoc-flow` fence.

**Why** A reviewer can see a changed label in a text diff. An unsupported graph remains visible as code.

**Cost** The grid fits at most 12 nodes and 18 links. Longer processes need several maps.
