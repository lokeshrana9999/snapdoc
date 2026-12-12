# test:perf baseline

Measured at `8d6c04b` (origin/main + the perf harness and counters, no fix) with `npm run build && npm run test:perf`, headless Chromium 1400x900, on the dev machine. Raw numbers: `plans/perf/baseline.json`.

How to read it:
- `render:X` counts component renders during the action. A production build has no StrictMode double render.
- `tr:*` counts ProseMirror transactions. `headingsOf`, `decorations:codeLanguage` and `serialise` count calls.
- `key` is keydown to the frame after it. Frame times are rAF deltas and are capped at vsync (16.7 ms), so only spikes show.
- Datasets: `apps/server/test/perf/datasets.ts`, which has 100 headings and about 2,000 blocks, 50 screenshots, 10 maps, and 200 annotation items.

## Headline costs

- Typing 200 characters mid-doc: 37 renders each of Shell, Editor, Toolbar and ExportTray, 434 Outline renders, 635 `headingsOf` calls and 275 code-language decoration rebuilds.
- Typing 60 characters above the headings: 5,940 outline rows remounted, every row on every key.
- 100 caret moves (selection only): 106 `headingsOf` calls and 101 decoration rebuilds.
- Slash menu hover: 25 meta transactions for 26 hovers.
- One save: 4 Shell renders and 5 Editor renders, plus a list `GET /api/docs` after the PUT.
- Annotation: 30 EditorStage renders for 30 zoom steps and 41 for a 41-step slider drag.
- Map instruction: 38 FlowCanvas renders for 38 characters typed.
- Cold load: 1,462 KB of JS.

## All metrics

| scenario | metric | value |
|---|---|---:|
| type 200 chars mid-doc | render:Shell | 37 |
| type 200 chars mid-doc | render:Editor | 37 |
| type 200 chars mid-doc | render:Toolbar | 37 |
| type 200 chars mid-doc | render:Outline | 434 |
| type 200 chars mid-doc | render:ExportTray | 37 |
| type 200 chars mid-doc | tr:doc | 200 |
| type 200 chars mid-doc | tr:selection | 1 |
| type 200 chars mid-doc | headingsOf | 635 |
| type 200 chars mid-doc | decorations:codeLanguage | 275 |
| type 200 chars mid-doc | serialise | 10 |
| type 200 chars mid-doc | key p50 ms | 27.9 |
| type 200 chars mid-doc | key p95 ms | 33.8 |
| type 200 chars mid-doc | key max ms | 132.4 |
| type above the headings | render:Shell | 13 |
| type above the headings | render:Editor | 13 |
| type above the headings | render:Toolbar | 13 |
| type above the headings | render:Outline | 130 |
| type above the headings | render:ExportTray | 13 |
| type above the headings | tr:doc | 60 |
| type above the headings | headingsOf | 190 |
| type above the headings | decorations:codeLanguage | 86 |
| type above the headings | serialise | 4 |
| type above the headings | key p50 ms | 33.6 |
| type above the headings | key p95 ms | 55.8 |
| type above the headings | key max ms | 153.9 |
| type above the headings | outline rows mounted | 5940 |
| scroll the long doc | render:Outline | 27 |
| scroll the long doc | headingsOf | 27 |
| scroll the long doc | scroll frame p95 ms | 16.8 |
| scroll the long doc | scroll frame max ms | 16.8 |
| caret moves (100 x ArrowDown, 30 ms apart) | render:Toolbar | 14 |
| caret moves (100 x ArrowDown, 30 ms apart) | render:Outline | 5 |
| caret moves (100 x ArrowDown, 30 ms apart) | tr:selection | 101 |
| caret moves (100 x ArrowDown, 30 ms apart) | headingsOf | 106 |
| caret moves (100 x ArrowDown, 30 ms apart) | decorations:codeLanguage | 101 |
| caret moves (100 x ArrowDown, 30 ms apart) | key p50 ms | 16.7 |
| caret moves (100 x ArrowDown, 30 ms apart) | key p95 ms | 24 |
| caret moves (100 x ArrowDown, 30 ms apart) | key max ms | 63.7 |
| slash menu: open and hover every row | render:Shell | 4 |
| slash menu: open and hover every row | render:Editor | 5 |
| slash menu: open and hover every row | render:Toolbar | 4 |
| slash menu: open and hover every row | render:Outline | 6 |
| slash menu: open and hover every row | render:ExportTray | 4 |
| slash menu: open and hover every row | tr:doc | 1 |
| slash menu: open and hover every row | tr:meta | 25 |
| slash menu: open and hover every row | headingsOf | 32 |
| slash menu: open and hover every row | decorations:codeLanguage | 34 |
| slash menu: open and hover every row | serialise | 1 |
| slash menu: open and hover every row | key p50 ms | 57.4 |
| slash menu: open and hover every row | key p95 ms | 57.4 |
| slash menu: open and hover every row | key max ms | 57.4 |
| slash menu: open and hover every row | rows hovered | 26 |
| one save cycle (5 chars, wait for Saved) | render:Shell | 4 |
| one save cycle (5 chars, wait for Saved) | render:Editor | 5 |
| one save cycle (5 chars, wait for Saved) | render:Toolbar | 4 |
| one save cycle (5 chars, wait for Saved) | render:Outline | 14 |
| one save cycle (5 chars, wait for Saved) | render:ExportTray | 4 |
| one save cycle (5 chars, wait for Saved) | tr:doc | 5 |
| one save cycle (5 chars, wait for Saved) | tr:selection | 1 |
| one save cycle (5 chars, wait for Saved) | headingsOf | 20 |
| one save cycle (5 chars, wait for Saved) | decorations:codeLanguage | 14 |
| one save cycle (5 chars, wait for Saved) | serialise | 1 |
| one save cycle (5 chars, wait for Saved) | key p50 ms | 43.5 |
| one save cycle (5 chars, wait for Saved) | key p95 ms | 68.3 |
| one save cycle (5 chars, wait for Saved) | key max ms | 68.3 |
| one save cycle (5 chars, wait for Saved) | PUT doc | 1 |
| one save cycle (5 chars, wait for Saved) | GET /api/docs (list) | 1 |
| one save cycle (5 chars, wait for Saved) | api requests | 2 |
| annotation: pan, zoom, slider | pan frame p95 ms | 16.7 |
| annotation: pan, zoom, slider | pan frame max ms | 16.8 |
| annotation: pan, zoom, slider | zoom frame p95 ms | 16.7 |
| annotation: pan, zoom, slider | zoom frame max ms | 16.8 |
| annotation: pan, zoom, slider | slider frame p95 ms | 16.7 |
| annotation: pan, zoom, slider | slider frame max ms | 33.4 |
| annotation: pan, zoom, slider | slider frames over 16.7 ms | 1 |
| annotation: pan, zoom, slider | EditorStage renders: zoom | 30 |
| annotation: pan, zoom, slider | EditorStage renders: slider | 41 |
| map: type an instruction, drag a node | FlowCanvas renders: typing | 38 |
| map: type an instruction, drag a node | typing key p95 ms | 17.2 |
| map: type an instruction, drag a node | drag frame p95 ms | 16.8 |
| map: type an instruction, drag a node | drag frame max ms | 16.8 |
| map: type an instruction, drag a node | FlowCanvas renders: drag | 4 |
| History: open, switch 4 versions | render:Shell | 1 |
| History: open, switch 4 versions | render:Editor | 2 |
| History: open, switch 4 versions | render:Toolbar | 1 |
| History: open, switch 4 versions | render:Outline | 1 |
| History: open, switch 4 versions | render:HistoryDrawer | 17 |
| History: open, switch 4 versions | render:ExportTray | 1 |
| History: open, switch 4 versions | headingsOf | 1 |
| History: open, switch 4 versions | decorations:codeLanguage | 2 |
| History: open, switch 4 versions | open ms | 438 |
| History: open, switch 4 versions | switch p50 ms | 157 |
| History: open, switch 4 versions | switch max ms | 424 |
| export tray: export once, then type with it collapsed | render:Shell | 8 |
| export tray: export once, then type with it collapsed | render:Editor | 8 |
| export tray: export once, then type with it collapsed | render:Toolbar | 8 |
| export tray: export once, then type with it collapsed | render:Outline | 88 |
| export tray: export once, then type with it collapsed | render:ExportTray | 8 |
| export tray: export once, then type with it collapsed | tr:doc | 40 |
| export tray: export once, then type with it collapsed | headingsOf | 128 |
| export tray: export once, then type with it collapsed | decorations:codeLanguage | 56 |
| export tray: export once, then type with it collapsed | serialise | 3 |
| export tray: export once, then type with it collapsed | key p50 ms | 32.8 |
| export tray: export once, then type with it collapsed | key p95 ms | 46.3 |
| export tray: export once, then type with it collapsed | key max ms | 92.6 |
| export tray: export once, then type with it collapsed | rows in DOM while collapsed | 1 |
| cold load (long doc) | editor visible ms | 1011 |
| cold load (long doc) | initial JS KB | 1462 |
| cold load (long doc) | render:Shell | 4 |
| cold load (long doc) | render:Editor | 1 |
| cold load (long doc) | render:Toolbar | 1 |
| cold load (long doc) | render:Outline | 2 |
| cold load (long doc) | render:ExportTray | 3 |
| cold load (long doc) | headingsOf | 2 |
| cold load (long doc) | decorations:codeLanguage | 7 |
