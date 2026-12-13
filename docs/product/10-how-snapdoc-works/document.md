# How snapdoc works

Snapdoc is a document editor for screenshot-heavy guides. You write in a Markdown editor, mark up screenshots without changing the originals, hide sensitive text, use Claude through its CLI for optional drafts and edits, draw process maps, and export a PDF that comes out the same every time. This tour follows that order. Each step shows the real app, with numbered callouts drawn by snapdoc's own annotation tools.

## Write: the editor and the slash menu

The text lives in a plain `document.md` file on disk, and the editor (Tiptap) reads and writes it through a Markdown codec. A document you have not edited is never rewritten. Type `/` at the start of a block, or after a space, to open the slash menu. Keep typing to filter, use the arrow keys to move, and press Enter or Tab to run a row. Esc closes the menu. It never opens inside code.

The rows are Text, Heading 1 to 3, Bulleted list, Numbered list, Task list, Quote, Code block, Table, Divider, Image and Flow. Flow only appears on an empty top-level line. When AI is ready, `/ai` offers Write with AI in a plain top-level paragraph. The toolbar covers the same ground, plus Bold (Ctrl+B), Italic (Ctrl+I) and Link (Ctrl+K). You can also paste or drop an image straight into the text.

![Sample 01 open in the editor with the slash menu showing Write with AI](./images/editor-slash.png)

*The slash menu filtered to Write with AI.*

1. Write with AI, the single row for `/ai`. Enter or Tab opens the composer.
2. The outline rail. Every heading is an entry, clicking one jumps there, and the current section is highlighted as you scroll. At 1000 px wide and below it becomes an Outline button in the header.
3. The save indicator. It reads Saved, Saving…, Unsaved, Offline – retrying or Conflict.

Saving is automatic. The browser sends your text 400 ms after you stop typing (at most 2 s after the first unsent change) and keeps a draft in IndexedDB until the server acknowledges it. Each save carries the revision it was based on. If another tab saved first, your text is stored as a rejected version rather than overwriting or being lost.

## Screenshots and annotation

Click an image, or its Edit screenshot button, to open the full-screen screenshot editor. The original file is never modified. Your marks are a small JSON edit layer stored beside it: the image's sha256 and size, an optional crop, and the list of marks. Edits save as you go (Ctrl+S forces a save), and Done closes the editor.

| Tool | Key | What it does |
| --- | --- | --- |
| Select | V | Pick, move, resize and restyle marks; arrow keys nudge, Shift+arrows nudge by 10 px |
| Rectangle, Ellipse, Arrow, Text | R, O, A, T | Outline a region, point at it, or label it |
| Blur | B | Pixelates a region with a mosaic, or a solid box |
| Mask | M | An opaque, flat rectangle for privacy |
| Crop | C | Keeps part of the image; Apply, Reset crop or Cancel |
| Step number | N | Numbered callouts; each new one counts up from the highest on the image |
| Spotlight | S | Dims everything outside one box (55 % by default) |

Undo and Redo are Ctrl+Z and Ctrl+Shift+Z, and a crop is one undo step. Blur never goes finer than a block of `max(12, min(width, height) / 100)` pixels, because light pixelation of text can be reversed. Blur and Mask boxes snap outward to whole pixels so no fringe is left behind. A blur or mask that fails validation but still has a usable box is drawn as a solid box, so a bad layer hides more rather than less.

![The screenshot editor on the billing screen, with a rectangle, a step mark and a blurred area drawn](./images/annotator.png)

*The screenshot editor on sample 03's billing screen.*

1. The tool bar, with each tool's hotkey.
2. A step mark, numbered automatically.
3. A blurred area. The original pixels stay in the stored file, but exports flatten the image so they never reach the PDF.

## Redaction suggestions

Press Suggest redactions in the editor header and the server reads the original image with local OCR (tesseract.js, with its English data installed by npm). Nothing is fetched at run time or sent to another service. Patterns then look for email addresses, IBANs, card numbers (Luhn checked), tax IDs, keys or secrets, and phone numbers. The patterns only place boxes. OCR misreads single characters, so the matched text is never compared or returned: the response is a kind plus a box, padded and cached by the image's hash. The patterns lean towards matching: a false positive costs one click, a miss leaks data.

Suggestions are candidates, not marks. Each is a translucent dashed box with a Candidate chip, listed in a Suggested redactions panel. For each row you can tick it, Mask it, or Dismiss it. Mask selected and Mask all turn the chosen candidates into opaque Mask items. Whatever the count, that is one undo step, so one Ctrl+Z puts every candidate back. Candidates, ticks and dismissals live only in the editor; only accepted masks are saved in the layer. OCR is a helper, not a guarantee, so read the image before you export, and use the Mask tool (M) for anything it missed.

![The same billing screen with dashed redaction candidates over the IBAN, card number and key, and the suggestion list in the side panel](./images/redaction.png)

*Suggest redactions on the billing screen: candidates are dashed, masks are solid.*

1. A dashed candidate over a sensitive value.
2. The suggestion list, one row per candidate, each with Mask and Dismiss.
3. Mask all, which accepts every remaining candidate in one step.

## Writing with AI

Put the caret in a plain top-level paragraph and open AI in the toolbar, press Ctrl+J (Cmd+J on Mac), or confirm `/ai`. Write here inserts a short phrase at the caret in a paragraph with text, or drafts paragraphs, headings and lists on an empty line. At an empty line with existing prose elsewhere, choose Summarise document to request a summary of the whole eligible document. An oversized document needs a shorter selection and the Shorten action.

View text shows the fields before you generate. Write here sends nearby prose, title, preceding heading and cursor excerpts with your instruction. Summarise document sends the title, outline and eligible prose with your optional direction. Both exclude images, OCR, annotations, maps, code, tables and link destinations.

Select text first to get Rewrite, Shorten, Fix grammar or Turn into steps. The first three work within one paragraph or heading with uniform bold, italic or strikethrough marks, or plain text. Turn into steps takes one whole plain top-level paragraph. These actions send the selection only, and the menu explains when an action is unavailable.

The card streams a provisional reply, then shows Insert here for drafts or Original and Suggestion for selection edits. Stop clears the partial reply and keeps the request for Retry. Discard or Esc closes the card. Edit prompt returns a draft to the composer. Typing in the document makes the proposal stale. Accept applies it in one undo step, after which saving and export see it as ordinary Markdown.

![The AI card showing a proposed Verify access heading, two numbered steps and the Accept button](./images/ai-review.png)

*Reviewing the recorded sign-in checklist before inserting it (AI demo).*

1. The proposed heading and numbered steps under Insert here.
2. Accept, the only button that edits the document.

Behind the card, the server talks to an `AiPort`. Install the Claude CLI and run `claude auth login` to use the default adapter. It runs your signed-in `claude -p` once per request, with no tools, no settings and no saved session. The requested text goes through stdin to Claude for inference. The CLI's init event must report an empty tool list and no API key. Snapdoc stores no keys, and the default model is `haiku` unless `AI_MODEL` names another. `AI_ADAPTER` picks the adapter:

| `AI_ADAPTER` | Behaviour |
| --- | --- |
| `claude` | The local Claude CLI. This is the default outside tests. |
| `fake` | Recorded answers for writing prompts, a summary and selection actions, labelled AI demo. |
| `none` | Hides AI controls. `npm run verify` forces it, and browser and performance suites inject fakes to exercise AI. |

The AI chip shows readiness and setup help. In AI demo, Copy writing prompt copies Draft a sign-in check for an empty paragraph. To try the summary recording, open a document whose only prose is `Open Settings. Select Sign in.` and add an empty paragraph above it. Choose Summarise document and leave the direction blank.

## Process maps

Choose Flow in the slash menu on an empty line to open New process map. Start blank gives an empty map. From steps builds one offline from the first 12 numbered top-level headings. Generate sends an instruction to Claude to propose a map for review. Change map sends an instruction and the current graph. A map is stored as a fenced `snapdoc-flow` block of strict JSON, so the file stays valid Markdown. The contract is four columns by three rows, at most 12 nodes and 18 links, labels up to 32 characters (12 on a link), and four node kinds: start, step, decision and end. A block that breaks the contract, or comes from a newer snapdoc, is kept exactly as written and shown as code.

![A process map selected in the editor with its tool bar below it](./images/process-map.png)

*A process map being edited.*

1. The map. Click a node to select it and drag it to another grid cell.
2. The tool bar: Add node, Connect, Rename and Delete node, plus Source for the raw JSON. With AI available it also has a Change map box, whose result is reviewed and accepted like text.

This is the loop the tour follows, drawn as a map:

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"write","kind":"start","label":"Write text","x":100,"y":80},
    {"id":"shot","kind":"step","label":"Add a screenshot","x":300,"y":80},
    {"id":"mark","kind":"step","label":"Annotate it","x":500,"y":80},
    {"id":"secret","kind":"decision","label":"Sensitive text?","x":700,"y":80},
    {"id":"mask","kind":"step","label":"Mask it","x":700,"y":240},
    {"id":"export","kind":"end","label":"Export PDF","x":500,"y":240}
  ],
  "edges": [
    {"from":"write","to":"shot"},
    {"from":"shot","to":"mark"},
    {"from":"mark","to":"secret"},
    {"from":"secret","to":"mask","label":"Yes"},
    {"from":"secret","to":"export","label":"No"},
    {"from":"mask","to":"export"}
  ]
}
```

## Version history and restore

Every document keeps a history of both its text and its image edits. Versions are made in four ways: automatically after 60 seconds without changes (on the server, whichever client edited), automatically when you close the screenshot editor after changing something, by Save version in the drawer, and by every PDF export. A version is addressed by the hash of its text plus each drawn image and its layer, so saving twice with no change in between does not add a copy.

Open History to see the timeline on the left. The right side shows what restoring the selected version would change: a word-level text diff, the marks that would be restored, moved or removed on each image, and a Preview tab that draws the old version, images included, in a sandboxed read-only frame. Restore this version replaces the text and image edits together. In the same transaction, the server first records your current state as a version labelled before restore. A banner then offers Undo, which restores that version, so a restore is never destructive. If you have unsaved edits, the drawer asks first and saves them as a version before restoring.

Swap image works in the same way. It replaces a screenshot (PNG, JPEG or WebP) with a newer capture and carries the marks across. The Swap screenshot dialog shows the old image with its marks beside the new one with the marks placed, with Stretch, Fit and Fill placements. Nothing changes until Replace, and the banner then offers the same Undo.

![The History drawer with a list of versions, a diff of the selected one and the Restore button](./images/history.png)

*The History drawer on a document with several versions.*

1. The version list, newest first. Each row says how the version was made.
2. The changes (or the preview) for the selected version.
3. Restore this version.

## Export and the PDF guarantees

Export PDF is in the top bar. It queues a job and returns at once; the editor is never blocked. The Exports tray, bottom right, follows each job from Queued to Rendering to Ready, with a Download link, or Failed with Retry. Behind it, export first commits an export version (the text plus every image's layer), so what prints is frozen: later edits do not change a running or finished job. Chromium, driven by Playwright in a worker thread, renders it. Three jobs run at a time with a 60 s deadline each, and a job gets up to three attempts. Asking again for content that is already rendered returns the stored PDF ("from cache").

![The Export PDF button in the top bar and the Exports tray showing a finished PDF](./images/export.png)

*After an export: the tray lists the finished PDF.*

1. Export PDF, which queues the job.
2. The tray, with the PDF marked Ready and its Download link.

The PDF carries these guarantees, each enforced by a test in `apps/server/test`:

| Guarantee | How it holds | Proved by |
| --- | --- | --- |
| Byte-identical repeats | A post-step pins the dates and renumbers Chromium's tag ids; the metadata is frozen with the job | `proof/determinism.proof-suite.ts`: three forced exports and a fourth after a restart |
| No split images | `break-inside: avoid`; a figure and its caption are one unit, capped at 230 mm | `pdf/pagination.pdf-suite.ts`: 40 torture documents |
| No orphan headings | `break-after: avoid` on every heading | the same suite |
| Selectable text | Real text in bundled Inter, in reading order, process-map labels included | `pdf/samples.pdf-suite.ts`, with the text-order check in `pdf/check.ts` |
| Native-resolution images | A 3840 × 2160 image embeds at 3840 × 2160; an unedited JPEG embeds byte for byte; an edited image is flattened at its source size, or its crop size | `pdf/samples.pdf-suite.ts` |
| Vector maps | Process maps print as SVG, not pictures | `pdf/flow.pdf-suite.ts` |
| Footer with frozen metadata | `snapdoc · How snapdoc works · r7 · 3f2a9c1 · 12 Dec 2026 — Page 1 of 9`, plus an Owner, Version, Updated block under the title. Owner is `SNAPDOC_OWNER` (default Local workspace) | `pdf/paper.pdf-suite.ts` |
| Bookmarks | One per heading, titled from the heading's own text | `pdf/paper.pdf-suite.ts`, `outline-titles.test.ts` |

The other three documents in the list go deeper: the architecture, the technical decisions behind it, and a tour of the code.
