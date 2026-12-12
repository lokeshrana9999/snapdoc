# Round two · the working proof

![Plate and Transit above Orbit and Proof](directions.png)

Scored after inspecting the opening compositions and sampled motion at the same desktop size. These are design judgments. Each column allows five points. “Transfer” asks how much survives an ordinary technical guide with no artwork.

| Study and replay | Identity | Reading | Motion explains state | Transfer | Total |
|---|---:|---:|---:|---:|---:|
| [Plate](../../../prototypes/r2/folio-plate.html) · [film](motion/folio-plate.webm) | 5 | 5 | 4 | 3 | 17 |
| [Transit](../../../prototypes/r2/folio-transit.html) · [film](motion/folio-transit.webm) | 5 | 3 | 5 | 2 | 15 |
| [Orbit](../../../prototypes/r2/relay-orbit.html) · [film](motion/relay-orbit.webm) | 5 | 4 | 4 | 3 | 16 |
| [Proof](../../../prototypes/r2/relay-proof.html) · [film](motion/relay-proof.webm) | 5 | 4 | 5 | 4 | 18 |

**Plate.** The moth gives a long essay a fixed point. The sheet comes to the passage without moving the words under review. The specimen takes a lot of room and its purpose weakens on files with no image. Keep continuous scrolling, the chapter index and the hand-off between margin and line.

**Transit.** The bus leaving for the next scene is the best single transition here. A route at the foot makes progress legible. Scene cuts interrupt normal range selection, search and reading across sections. Keep the poster craft and the active stop, leave the cuts to scripts.

**Orbit.** Light traveling across the dark surface explains where the next decision lies. The globe-like icons make a quiet, delightful map. Every new label needs an illustrator to sustain this level of specificity. Long labels and phone panning compete with the return arcs. Borrow the traveling point and branch pause.

**Proof.** Orange return wire, black terminal, yellow choice. Even a thumbnail tells the story. Stamps leave evidence of traversal after movement ends. The wipe can splice words, while an ordered stack obscures a general graph. Keep the ink, registration marks, mechanical feedback and explicit return. Use persistent whole-state comparison and the actual four-column grid.

## Decision

Build **Pressroom**. A two-colour print guide gives us a document, a proofing loop and a screenshot of the print settings in one story. Test the idea by covering the poster. The same black keylines, small numbered tabs, yellow selection, orange returns and solid shadows must still identify the app. Keep strong colour away from long-form body copy. Use the poster as sample document content. No cover feature in scope.

Run `node plans/astra/r2/capture.mjs` from the root to replay all studies. Pass a filename stem for one. Desktop captures include the opening and settled result, mobile uses touch and reduced motion. The films replay deterministic local actions. `python plans/astra/r2/frames.py` uses FFmpeg and Pillow to extract eight frames per film.

## Final inspection

| Open locally | Replay | Inspect |
|---|---|---|
| [Editor](../../../prototypes/final/shell.html) | [Revision, undo, slash, history and queue](motion/shell.webm) | [Review](shots/review.png) · [Slash](shots/slash.png) · [Phone](shots/shell-small.png) |
| [Diagram](../../../prototypes/final/flow.html) | [Generate, walk, change and source](motion/flow.webm) · [Direct manipulation](motion/manipulate.webm) | [Snap](shots/snap.png) · [Connect](shots/connect.png) · [Proposal](shots/proposal.png) · [Source](shots/source.png) |
| [Annotator](../../../prototypes/final/annotate.html) | [Step, spotlight, blur and scan](motion/annotate.webm) | [Before](shots/annotate.png) · [After](shots/annotate-after.png) |

Use Tighten on the sample paragraph or select words first. Press / for block options. In Flow select a step to reveal the connection port, or use Connect and choose endpoints. Use Space to select and Enter to edit. Generate accepts labels separated by arrows. Change demonstrates the prefilled proof revision or adds a named step. In Annotate use 1–5 to switch tools, Tab to the screenshot, arrows and Enter to place, Select next then Shift + arrows to resize. Done returns to the editor. Reload resets each study.

Run `node plans/astra/r2/gestures.mjs` for the extra pointer recording and detail stills. The [interaction checks](check.mjs) and [model checks](model-test.mjs) run directly with Node from the repository root. Chromium desktop and emulated touch passed. The physical laptop timing gate remains for production. These studies cover a subset of the editor and image tools. AI, history, saving, OCR and export jobs use temporary fixtures. The specimen has no cross-page persistence, secure redaction or production PDF pipeline.
