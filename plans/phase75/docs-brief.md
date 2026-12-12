# Docs brief: snapdoc documents itself, inside the product

The user asked for this (2026-12-12): "within the product create docs explaining how product works, its architecture, major technical decisions, a basic code overview (this might require inclusion of code blocks in the markdown)".

## What to make

Write the docs as **snapdoc documents**, authored with snapdoc's own features, that ship with the repo and appear in the app's document list on a fresh start.

1. **How snapdoc works.** A product tour for a Trupeer reviewer covering:
   - writing and the slash menu
   - screenshots and annotation (steps, spotlight, blur, crop)
   - redaction suggestions
   - inline AI
   - process maps
   - version history and restore
   - export and the PDF guarantees

   Use real annotated screenshots of the app: take them with Playwright, add them to the doc, and annotate them with snapdoc's own tools (step callouts, highlights).
2. **Architecture.**
   - The hexagonal layout: ports, the adapters behind each port, and how routes translate HTTP.
   - The packages and their responsibilities.
   - The request flow for save, export and AI.

   Include at least one `snapdoc-flow` process map, eg the export pipeline or the AI request path, so the doc uses the product's own diagram feature.
3. **Major technical decisions.** Sourced from `docs/DECISIONS.md` and `docs/ARCHITECTURE-REVIEW.md`, written for a reader: decision, alternatives, why, and tradeoff. Cover at least:
   - Tiptap with a markdown round trip
   - non-destructive image edits as a JSON layer
   - Playwright PDF in a worker with the export queue and dedupe
   - content-addressed versions
   - `AiPort` with the local `claude` CLI
   - local OCR for redaction
   - the fenced-JSON flow format
4. **Code overview.** A guided tour of the repo:
   - the folder map
   - one port and one adapter, as short TypeScript code blocks quoted from the real files with their paths
   - how a tool registers in `packages/annotate` (one file plus one index line)
   - how to add a verify suite
   - how to run, test and verify

   Code blocks must be real excerpts, kept short.

## How

- Read `plans/phase75/session-rules.md` and follow it, including the lead role with parallel Sonnet subagents. One subagent per doc works well; you do the screenshots, flows and final pass.
- Find out how the app seeds its sample docs today. If there's no seed mechanism, add one behind a port or reuse the import path, so a fresh clone shows these docs in the list on first start. Don't seed in tests unless asked.
- Each doc must open cleanly in the editor and export to PDF meeting every PDF rule: no split images, no orphan headings, selectable text, sharp images, process maps as vectors. Commit the exported PDFs under `docs/pdf/`.
- Add a verify check that the seeded docs exist, open, and export without errors.
- Link the docs from `README.md`.
- Progress file: `plans/phase75/progress-docs.md`. Gate, PR, self-merge and the final report all follow the rules file.
