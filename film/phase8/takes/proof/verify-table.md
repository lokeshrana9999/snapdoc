# Verify (2026-12-13T18:50:57.169Z, 28.2 min)

| Suite | What | Result | Time |
| --- | --- | --- | --- |
| roundtrip | markdown <-> editor round trip | PASS | 15 s |
| flow | flow model, layout, scene and snapdoc-flow block | PASS | 9 s |
| compositor | image compositor goldens | PASS | 13 s |
| parity | editor vs compositor parity | PASS | 12 s |
| extend | new tool = one file + one index line | PASS | 4 s |
| unit | unit and API tests | PASS | 165 s |
| pdf | PDF structure on the samples | PASS | 172 s |
| pagination | pagination torture | PASS | 69 s |
| flow-pdf | process maps print as unclipped vector SVG | PASS | 13 s |
| determinism | identical exports | PASS | 177 s |
| load | 20 exports under editing load | FAIL | 46 s |
| chaos | kill Chromium, kill server, timeout | PASS | 44 s |
| e2e | browser end to end | PASS | 370 s |
| history | restore text + blur, then Undo (browser) | PASS | 32 s |
| redact | Suggest redactions 3/3 on sample 03, real OCR (browser) | PASS | 25 s |
| flow-editor | process map acceptance story, both motion preferences (browser) | PASS | 115 s |
| motion | Trace motion, reduced motion, keyboard, 1440/390 layout and 60 Hz frame times (browser) | PASS | 144 s |
| paper | export metadata snapshot, footer and bookmark destinations on the three samples | PASS | 23 s |
| product-docs | the in-product docs round-trip, seed into the list, open in the editor without errors, and export to PDFs that meet the print rules | PASS | 41 s |
| maintenance | screenshot swap keeps marks; opaque privacy masks flatten (browser) | PASS | 83 s |
| demo | the section 9 demo script end to end (browser) | PASS | 43 s |
| perf | perf budgets: no Shell/Editor render or list GET per save, no outline remount or heading walk while typing and moving the caret, keystroke and pan frame limits, outline thumbnails are the redacted composite (browser) | PASS | 80 s |

| Brief line | Proven by | Result |
| --- | --- | --- |
| Markdown: single-surface editor, formatting appears as you type | e2e, roundtrip | PASS |
| Markdown: headings, lists, links, quotes, inline and fenced code, tables | roundtrip, e2e | PASS |
| Markdown: insert images at the cursor by upload, drag or paste | unit, e2e | PASS |
| Markdown: persisted as markdown in the backend; reload never loses work | unit, e2e | PASS |
| Screenshots: click an image and edit it in place | e2e, parity | PASS |
| Screenshots: shapes, text, blur, crop with undo/redo | compositor, unit | PASS |
| Screenshots: non-destructive; annotations movable, crops resettable on reopen | unit, compositor | PASS |
| PDF: no screenshot split across pages; no orphaned heading | pdf, pagination | PASS |
| PDF: screenshots stay sharp, including large hi-res ones | pdf | PASS |
| PDF: text is selectable and copyable | pdf | PASS |
| PDF: annotations and crops in exactly the editor position | parity, pdf | PASS |
| PDF: repeated exports are identical | determinism | PASS |
| PDF: export is async (trigger, keep editing, download when ready) | unit, e2e, chaos | PASS |
| PDF: 10+ concurrent exports complete cleanly without degrading the editor | load, chaos | FAIL |
| Samples: the three provided documents open and export cleanly | pdf, pagination, determinism | PASS |
| Bonus: local version history, inspect and revert (text and images) | unit, history | PASS |
| Writing with AI: drafts at the caret, full summaries and explicit selection edits with checked review and streaming budgets (fake adapter) | unit, e2e, perf | PASS |
| Bonus: smart redaction suggests blur boxes (local OCR; 3/3 targets on sample 03) | unit, redact | PASS |
| Bonus: step numbers, spotlight, style presets, hotkeys V R O A T B C N S | compositor, parity, redact | PASS |
| Phase 7.5: process maps persist as snapdoc-flow markdown and print as vector SVG | flow, flow-pdf, roundtrip | PASS |
| Phase 7.5: edit a process map by hand, from steps or with AI review (fake); undo, save and reopen | flow, flow-editor, unit | PASS |
| Extensible: a new annotation tool is one file plus one index line | extend, parity | PASS |
| Craft: slash menu, outline, PDF bookmarks and "Page X of Y"; the demo script runs end to end | unit, pdf, demo | PASS |
| Phase 7.5: swap a screenshot and keep its marks; opaque privacy masks; frozen export metadata and bookmarks | maintenance, paper, unit | PASS |
| Responsive: typing, saving, caret moves and the slash menu do no render or scan they do not need; budgets fail CI on a regression | perf | PASS |
| snapdoc documents itself: product tour, architecture, decisions and code overview ship as seeded docs | product-docs | PASS |
| Phase 7.5: Trace design across the app; reduced motion, keyboard-only, 1440/390 layout and 60 Hz frame times | motion, e2e, flow-editor | PASS |
