# In-product docs: rules for doc-writing agents (read first)

The lead writes this file. You write ONE snapdoc document (a folder under `docs/product/`) in snapdoc's own markdown. Read `plans/phase75/docs-brief.md` for the goal.

## The four docs (folder names under docs/product)

| Folder | Doc | Owner |
|---|---|---|
| `10-how-snapdoc-works` | How snapdoc works: a product tour with annotated screenshots | tour agent |
| `11-architecture` | Architecture: the hexagonal layout, the packages, the request flows, and at least one `snapdoc-flow` map | architecture agent |
| `12-technical-decisions` | Major technical decisions: decision, alternatives, why, tradeoff | decisions agent |
| `13-code-overview` | Code overview: folder map, one port and one adapter, a tool, a verify suite, how to run, test and verify | code agent |

The server seeds these folders beside the samples on first start (`extraSeedDirs` in `apps/server/src/index.ts`).

## Where your doc lives

- `docs/product/<id>/document.md`: you own this file. If your doc has annotated screenshots, you also own `docs/product/<id>/edits/*.json`.
- Images go in `docs/product/<id>/images/`. Reference them as `![alt](./images/<name>.png)`. Where it helps, put an italic caption on the next line; it prints inside the figure.
- Annotations: `docs/product/<id>/edits/<image file name>.json` is an `EditLayer` (`packages/contracts`): `{ "schema": 1, "source": { "sha256", "width", "height" }, "crop": null, "items": [...] }`. The server imports it as the image's edit layer the first time the doc loads (`importLayerSeeds` in `apps/server/src/services/docs.ts`).
  - Item shapes are in `packages/annotate/src/tools/*.ts`, eg `step {id, type: "step", at: {x, y}, n, size, color}` or `rect {id, type: "rect", box, style}`.
  - Coordinates are native image pixels.
- Never touch another doc's folder, the samples, or any source file.

## Writing rules

- **Audience:** a Trupeer reviewer with an engineering background, reading in the app or as a PDF.
- **Opening:** line 1 is an H1 title, then a one-paragraph summary of what the doc covers.
- **Style:** plain words and short paragraphs. Tables for lookups, numbered lists for procedures. No marketing words.
- **Accuracy:** every claim must be true of this repo today. Check paths, names and numbers in the code before writing them. Cite files as inline code paths, eg `apps/server/src/ports.ts`.
- **Code blocks:**
  - Real excerpts copied from the files, trimmed only with `// …` lines.
  - At most about 25 lines each, with a fenced language (`ts`, `json`, `bash`).
  - Name the file's path in the sentence before the block.
- **Process maps:** a fenced block with language `snapdoc-flow` holding one JSON object `{ "v": 1, "nodes": [...], "edges": [...] }`. The contract is in `packages/flow/src/model.ts`:
  - the grid is columns 0-3 and rows 0-2;
  - at most 12 nodes and 18 edges;
  - node labels at most 32 characters, edge labels at most 12;
  - ids look like `a_b`.

  Read `validate` there for the exact node fields.
- **Markdown:** snapdoc's codec must round-trip your doc byte for byte. Stay with CommonMark plus GFM tables, fenced code, images and `snapdoc-flow`. No raw HTML.
- **PDF rules:**
  - Never end a section with a heading; put a paragraph after every heading.
  - Images at most 230 mm tall, and no split images.
  - Avoid `#` comment lines inside code blocks; they read like headings to a skimmer.

## Checks you run

For each check, report the exact command, its exit code and the counts.

1. **Round trip, images, flows and edits:** `npx tsx scripts/check-product-docs.ts docs/product/<id>`. It checks that your doc starts with an H1 and round-trips through the codec unchanged, that every image exists, that every `snapdoc-flow` block is valid, and that every edits JSON is a valid layer matching its image's sha256 and size.
2. **Export:** `npm run test:product-docs` seeds the product docs, opens them and exports each to a PDF that meets the print rules (figures, text order, orphan headings, footers, one bookmark per heading). Another agent's doc may still be in progress; report your own doc's result.

Report:
- the files you changed;
- both checks (command, exit code, summary of the output);
- `git rev-parse HEAD`;
- any claim you could not verify.

Do not commit; the lead commits.

## Screenshot spec

The screenshot agent makes these images; the tour agent writes around them.

- **Location:** all in `docs/product/10-how-snapdoc-works/images/`.
- **Capture:** from the built app at 1400x900, device scale 1.
- **Layers:** each image has an edit layer in `docs/product/10-how-snapdoc-works/edits/<file>.json`, with numbered `step` callouts on the UI parts listed below, in that order.

| File | What is on screen | Step callouts |
|---|---|---|
| `editor-slash.png` | Sample 01 open, with the slash menu open on an empty line | 1 slash menu, 2 outline rail, 3 save indicator |
| `annotator.png` | The screenshot editor on sample 03's billing screen, with a rectangle, a step and a blur drawn | 1 tool bar, 2 the step mark, 3 the blurred area |
| `redaction.png` | The same screen with redaction suggestions listed (dashed candidates) | 1 a dashed candidate, 2 the suggestion list, 3 the Mask all button |
| `ai-review.png` | Inline AI (fake adapter) reviewing a Rewrite of a selected sentence | 1 the proposed text, 2 Accept |
| `process-map.png` | A `snapdoc-flow` process map being edited | 1 the map, 2 its tool bar |
| `history.png` | The History drawer with several versions | 1 the version list, 2 the diff or preview, 3 Restore |
| `export.png` | The export tray after a finished PDF export | 1 Export button, 2 the tray with the ready PDF |
