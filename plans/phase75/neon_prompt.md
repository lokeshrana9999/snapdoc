# Planning request: split snapdoc phase 7.5 into phases and GitHub issues

Everything you need is inlined below. Do not read files or run commands; answer from this brief.

## Context

snapdoc is a take-home for Trupeer (enterprise software and process rollouts: turns recordings into training videos, process maps and live-updated SOPs). It is a local markdown + screenshot editor with PDF export. Stack: Node 24, strict TS, npm workspaces (`apps/web` React 19 + Tiptap 3, `apps/server` Fastify 5 + better-sqlite3 + Playwright PDF, `packages/markdown`, `packages/annotate`, `packages/contracts`). Hexagonal architecture: ports in the core, adapters behind them, routes only translate HTTP. `npm run verify` runs 14 suites; inline AI goes through `AiPort` with `claude` CLI / fake / none adapters.

Done and merged: phases 0â€“7 (editor, screenshot editor, PDF, export queue, inline AI, version history, OCR redaction suggestions, step/spotlight tools, slash menu, outline, PDF footer/bookmarks, Trupeer tokens). Open: phase 8 (#9, hardening and submission, due Mon 2026-12-14 15:00, ~3 h, comes after this work).

Phase 7.5 is new: AI flow diagrams (process maps) editable inside markdown, plus a design overhaul in the "Trace" direction, both designed by Astra over three rounds. Astra's build plan, design system and design comparison are inlined below.

Each phase is built by one detached Claude Code session, one after another; each phase ends in one PR that must pass typecheck, `npm test` and `npm run verify`. Existing issue style (copy it):

```
**Schedule:** <when>, ~N h, P1

Goal: <one line>. <plan reference>.

- [ ] <deliverable>
- [ ] <deliverable>

Done when: <observable check>.

---
Source: <plan files>
```

## What to produce

1. **Phase split (short rationale):** split phase 7.5 into 2â€“4 sequential phases named 7.5a, 7.5b, â€¦ sized so each is one session and one PR (3â€“4 h each), ordered so each phase leaves main shippable and demoable. Say what goes in each and why that order. Respect the dependency order in Astra's plan (model before persistence before editing block before AI; visual pass may be its own phase). Put Astra's "follow-up contracts" (screenshot swap keeping annotations, steps synced to screenshot markers, etc.) into a final optional phase or mark them stretch, ranked by value to a Trupeer process-doc customer.
2. **Issues:** one issue per phase in the style above, with concrete deliverable checkboxes taken from Astra's slices (keep file and module names exact), a "Done when" line that a Playwright suite can check, the new verify suite name(s), and the motion/reduced-motion checks that belong to it. Add a "Design refs" line pointing at the prototype files (`prototypes/final-r3/editor.html`, `flow.html`, `annotate.html`, `pdf.html`) and `plans/astra/design-system.md`. Source line: `plans/astra/phase75-plan.md`.
3. **Schedule and risk:** a timeline from now (Sat 2026-12-12 evening, IST) to the phase 8 deadline (Mon 2026-12-14 15:00) including phase 8's ~3 h, and the top 3 risks with what to cut first if time runs short.

## Output format (strict, it will be parsed)

Write the rationale, schedule and risks as normal markdown first. Then each issue exactly like this, nothing between blocks:

```
=== ISSUE ===
TITLE: Phase 7.5a: <title>
LABELS: phase, P1
BODY:
<issue body markdown>
=== END ===
```

---



## Inlined: plans/astra/phase75-plan.md

# Snapdoc 7.5 · Maintain a rollout guide

## What changed from round 2

Use the supplied SSO rollout as the acceptance case. Generate the map from numbered headings. Follow a step from prose to a marked capture to the same page on paper. Spend the visual pass on reading, privacy review and export confidence. Preserve the existing model, ports and gates.

Proposed for approval against 6e57f87. Budget one eight-hour build day on Sun 13 Dec. Freeze that evening. Reserve Monday for phase 8, clean install, demo, submission before 15:00 on 14 Dec. The standalone HTML studies simulate behaviour locally. This document governs production scope.

## Acceptance story

Open the SSO sample. In an empty root paragraph choose /flow → From steps. Inspect the three headings in order, then ask for a failed pilot branch back to attribute mapping. Reject once, retry, accept. Drag, rename, add and connect a correction, change a label in Source. Save and reopen. Undo one further map change. With AI off, construct the same branch by hand. Mask the token and recovery contact with existing tools. Start two exports and continue typing. Compare both saved snapshots, including diagram labels and mask placement.

## File contract

Reserve only the exact info string snapdoc-flow with no metadata. One fenced JSON object per diagram, UTF-8. Example saved block follows.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"join","kind":"start","label":"Configure IdP","x":100,"y":80},
    {"id":"mail","kind":"step","label":"Map claims","x":300,"y":80},
    {"id":"ok","kind":"decision","label":"Pilot passed?","x":500,"y":80},
    {"id":"home","kind":"end","label":"Enforce SSO","x":700,"y":80},
    {"id":"retry","kind":"step","label":"Review claims","x":500,"y":240}
  ],
  "edges": [
    {"from":"join","to":"mail"},
    {"from":"mail","to":"ok"},
    {"from":"ok","to":"home","label":"Yes"},
    {"from":"ok","to":"retry","label":"No"},
    {"from":"retry","to":"mail"}
  ]
}
```

Mermaid is a better portable preview in other readers, but its automatic placement cannot own exact manual coordinates without extra state. A line grammar would need escaping, diagnostics and another parser for AI. JSON is verbose but gives Claude, visual edits, history and disk one inspectable value. Generic readers show code. No companion files, SQLite migration, graph runtime, remote fonts or arbitrary SVG.

Use strict closed objects. Cap body at 8 KiB UTF-8 before parsing, 1–12 nodes, 0–18 edges. IDs unique ASCII [a-z][a-z0-9_]{0,23}, kinds as above, single-line plain labels 1–32 code points (edge 1–12). No controls. Directed pair is edge identity. Reject dangling, duplicate and self edges. Cycles and isolated nodes are legal. Use integer centre coordinates on an 800 × 480 sheet, four columns by three rows, centres 100+200c, 80+160r. Drag snaps to vacant cell, occupied drop returns with feedback. This deliberate constraint keeps every export readable. Preserve array order, serialize in example key order with LF and one record per line. Keep original body unchanged through unrelated edits, canonicalize on explicit graph change. Respect existing document normalization. Invalid or future versions remain editable as raw source, print as escaped code, never silently drop fields. Block visual and AI writes until valid.

## Build sequence and handoffs

1. **Model and scene · 80 min.** Add packages/flow exporting pure parse, validate, serialize, place and scene functions. No React, CLI or browser imports. Return a typed tree of allowlisted SVG primitives and text that both renderers consume. Draw direct neighbour links, route long and return links along the nearest free row/column gutter with deterministic ties by edge order. Arrowheads are paths, avoiding cross-block marker IDs. Wrap labels on two explicit lines, measure against bundled Inter in browser tests, reject overflow on Apply. Trim empty outer rows only. No physics, time or random layout. Done when example → model → bytes stabilizes and repeated scene output matches including retry. Emit stable node IDs, directed pair keys and ordered straight runs for optional edge reveals. Keep the final path available on frame zero. Done when switching motion off changes no geometry.

2. **Persistence and paper · 70 min.** Add blocks/flow.ts in packages/markdown and register before codeBlock in blocks/index.ts with a disjoint match on code.lang and meta (exclude the reserved case in codeBlock). Use a block atom with source attr and fromPM returning mdast code. Leave codec.ts alone. Bind through editor/extensions.ts VIEWS like RawBlockView. In markdown/src/print/index.ts handle code before Shiki, delegate all other cases to defaultHandlers.code. Map scene to HAST svg inside figure, escaped text nodes, viewBox, width 100%, break-inside avoid, accessible title and description. No innerHTML. Keep the Renderer port, worker snapshot and font readiness. Bump PRINT_PIPELINE_VERSION from 2 in playwright-renderer.ts to invalidate old cache. Done when two diagrams, unknown versions and normal fences survive load/save and a page-boundary PDF shows unclipped vector text. Apply the paper palette in the print adapter. Omit overlays, transitions, ports, playheads and focus effects. Done when printing during a preview uses the saved snapshot and needs no animation delay.

3. **Manual block · 105 min.** Add Flow to editor/slash/commands.ts with diagram alias. Restrict insertion to empty root line. Open a local draft with Start blank or Generate. Use a mapped placeholder like imageInsert, remove on cancel. React NodeView renders scene, overlays controls only while focused. Select, drag with pointer capture and inverse SVG transform, double-click or Enter to rename, + to add at first vacant cell, Connect then choose target, click edge to label/delete, Delete node removes incident edges with confirmation. Escape cancels gesture. Tab to nodes, arrows move by cell. Source textarea edits a draft, Apply validates and replaces, Cancel discards. Stop PM handling inside inputs. One history-isolated transaction per committed action, none per pointermove. Resolve getPos and compare original source before dispatch. Read-only versions hide tools. Done when disk reopen, Undo/Redo and version restore preserve positions and nearby prose. Reuse one focus treatment and one small enter/exit helper for slash and Source. Show the snapped cell and live connection endpoint on one frame callback, commit on release only. Include tap source then destination and keyboard equivalents. Done when pointer cancellation, Escape and occupied drops leave bytes and undo depth unchanged, focus follows the selected node and invalid Apply keeps the draft.

4. **AI and steps · 90 min.** Collect numbered root headings in document order. Show the twelve-step limit before submit. Strip prefixes and omit images, logs and body. Offer a deterministic sequence offline. For a prompt or changes use AiPort. Extend contracts/src/ai.ts and route schema with flowGenerate and flowChange discriminants, instruction (1–500 chars) and validated current graph for change only. Keep existing selection actions intact. In services/ai.ts branch before selection checks, cap envelope separately, reuse guard, limiter, abort, SSE, timeout and AiPort.stream. ai-prompts.ts owns static instructions and one JSON stdin envelope. Send only prompt and this graph. Ask for complete logical nodes and edges with stable IDs, no coordinates. Validate final JSON only, retain surviving IDs’ positions locally and allocate new ones in array order. Never apply streamed fragments. Keep 24k global ceiling and smaller graph cap. No raw input in logs. Existing Claude adapter isolation stays. Extend fake fixtures with retry, support branch, bad graph, slow and busy. none hides AI, manual block stays. Done when review toggles Original/Proposed, states additions/removals, Accept commits once and Discard leaves bytes unchanged. Abort on navigation or restore, invalidate stale targets on edits, show Retry with draft intact. Reuse existing text review and abort semantics. After validation, compare stable keys and use a bounded opacity entrance for additions with explicit text counts. Keep Original accessible by click or key. Done when a rapid compare, decline, retry and accept cycle leaves no stale highlights or delayed writes under either motion preference.

5. **Visual pass · 85 min.** Follow design-system.md. First shared CSS variables, focus, icons and button variants, then shell, editor menus, review, drawer and tray. Reskin existing annotate toolbar and handles via shared tokens, preserve registry order and hotkeys. Keep existing saved annotation rendering stable. Done when the three current screenshot scenarios and both prototype scenarios pass keyboard and narrow-width checks. Budget 20 min for shared states, 25 for document and menu styling, 20 for review, history and export feedback, 20 for the existing image tools. Reuse existing document imagery. Done when save and queue states are announced once, a restored version has a recovery path, and OCR boxes stay distinct from applied marks even with all animation disabled.

6. **Gate · 50 min.** Run focused suites throughout, reserve final window for npm run verify, inspect artifacts and record failing seeds. Done when gates below are green and a teammate can perform the acceptance story offline with fake. Spend the first 15 min on the motion checks below, then 35 on verification and handoff. Start slow suites in the preceding slice. Done when traces, stills, failures and any deferred polish are listed with the gate result.

## Verification contract

Add root npm scripts and corresponding suite IDs to scripts/verify.ts and the coverage table. Keep global AI_ADAPTER=none, inject fake only inside fixtures. Use temp data dirs and no live Claude.

| Suite | Required assertions |
|---|---|
| test:flow → flow | Vitest model and codec fixtures. Canonical bytes, noncanonical fixed point, malformed and future source, fence metadata, ordinary code, Unicode, cyclic and disconnected graphs, capacity, malicious HTML as literal text, stable ordering and occupied cells. |
| test:flow-editor → flow-editor | Playwright acceptance story plus mouse and keyboard, invalid Apply, Esc, generation cancellation, late response after switching docs, fake timeout/bad output, none, undo boundaries, autosave and restore. Capture 1440 and 390 layouts, check no page overflow or obscured selection. |
| test:flow-pdf → flow-pdf | Seed retry graph twice near page break. Compare SVG geometry and labels to editor scene, extract text, check no graph-sized raster image, no split or clipping, unknown version fallback, cold versus cached output and cache version change. |

Retain roundtrip, e2e, parity, compositor, history, pagination, determinism, chaos, typecheck and existing verify coverage. Check sample PDFs before changing print metrics. Run a fresh fake demo from README, record commands and screenshots. No new submission dependencies.

## Motion gate inside test:flow-editor

Run the same fixture twice with Playwright reducedMotion set to reduce and no-preference. Wait for state attributes and focused elements. Use the Web Animations API to pause a running entrance at half time for one diagnostic still, then finish it. Never make an assertion depend on a sleep. Under reduce assert zero running decorative animations, immediate final positions and the same accessible names, text counts, graph bytes and undo depth. Toggle the OS preference mid-preview. Exercise touch via hasTouch, keyboard only via Tab, Enter, arrows and Escape, and check focus after closing every layer. Verify the existing editor and annotator smoke paths under reduce too.

On a representative unplugged midrange laptop at 60 Hz, production build, 1440 × 960, no recorder, warm fonts and discard one warmup. Record three 10 s traces of drag across a full sheet, preview reversal, drawer and OCR. Sample requestAnimationFrame deltas only during active work. Target 60 fps, p95 ≤18 ms, <1% intervals over 33.4 ms and zero motion tasks >50 ms. Inspect style, layout, paint and compositing in DevTools. Fail repeated regressions on hardware, log CI timings as diagnostics. Drop glow and stagger first. Video captured at reduced frame rate is evidence of choreography only.

## Scope and cuts

[Editor](../../prototypes/final-r3/editor.html) · [Map](../../prototypes/final-r3/flow.html) · [Capture](../../prototypes/final-r3/annotate.html) · [Paper](../../prototypes/final-r3/pdf.html)

480 minutes assumes existing persistence, history, annotation, AI and export infrastructure. At minute 150 require a vector block on paper. At 345 require reopen and fake AI review. Start cutting at the first missed checkpoint, in order.

1. Leave the prototype-only maintenance extensions for after submission. These include persistent step identities, screenshot replacement, automatic detection of new sensitive types, image change summaries and new PDF metadata and bookmarks. Retain manual masks, existing versions and export jobs.
2. Drop animated walkthrough and staged generation. Keep the entire static map and explicit review.
3. Drop scan movement, stamp bounce and streaming choreography. Preserve visible progress and reduced motion.
4. Limit drawer, outline and tool changes to shared styles. Preserve selection and focus restoration.
5. Remove prompt presets and keyboard shortcuts with equivalent visible commands. Protect manual editing, invalid source recovery, both AiPort actions, history isolation and print parity. Report any failed gate.

## Follow-up contracts

- **Links.** Bind a stamp to a stable heading ID in versioned document metadata. Derive its ordinal on render in both adapters. Done when reorder, deletion, undo and restore yield matching numbers or an explicit unlinked state. Never guess by heading text.
- **Refresh.** Store a new immutable asset, reproject normalized marks against uncropped pixels, preview old and new and require confirmation after aspect changes. Record old/new hashes and edit counts in the same revision. Done when cancel leaves bytes unchanged and restore brings back both image and edits.
- **Privacy.** Detect locally, retain boxes and types only. Accept creates opaque masks in one undo group. Done when rejected candidates never print, exported image extraction cannot recover covered pixels and the 4K log and tall checkout remain inspectable.
- **Paper.** Snapshot brand, owner, revision and explicit date with the job. Generate bookmarks from heading destinations after pagination. Done when repeated exports have matching geometry, working destinations and identical footer text. Check the three supplied documents at page boundaries.


## Inlined: plans/astra/design-system.md

# Trace · Snapdoc design system

## What changed from round 2

Pressroom’s cover, serif scale, hard outlines and poster colours go away. The numbered step becomes the recurring visual element. Use it in the outline, beside the instruction, on the screenshot, inside the map and on paper. The same person should be able to fix a capture and verify the resulting SOP without learning a second layout.

[Editor](../../prototypes/final-r3/editor.html) · [Map](../../prototypes/final-r3/flow.html) · [Studio](../../prototypes/final-r3/annotate.html) · [PDF](../../prototypes/final-r3/pdf.html) · [Comparison](r3/compare.md)

![SSO guide at desktop width](r3/shots/editor.png)

## Reading surface

Start with one continuous Markdown editor. Reserve the central 760 px for writing at desktop size. At 1440 px use 58vw up to that cap. A 66 px sticky header keeps the workspace, local status, history and PDF action stable. Under it leave 55 px to the first title. Set the outline 4vw from the left, align its first control with the title, and key each 106 px capture thumbnail by heading ID. Never truncate a step number. Update the reading position at 55% viewport height. Keep focus and selection in the manuscript during scrolling.

Leave 30 px between screenshot and contextual note. Use one short rule to attach privacy or replacement actions to their own capture. No permanent inspector. At 1000 px fold notes under the capture, move the outline to a header popover in production and let the manuscript use 90% of the width. The study hides its thumbnail rail at this width. At 850 px drop breadcrumbs and secondary labels. Keep tap targets at least 44 px on touch. Allow internal pan on broad tables and diagrams. Preserve the full resolution underneath.

## Material and type

| Role | Value | Use |
|---|---|---|
| Ink | #202F32 / #394949 | Heading / reading text |
| Quiet | #637373 | Metadata on white |
| Action | #086C5E / #E6F4EF | Commit, selected step / tint |
| Proposal | #6551BF / #F2EFFF | AI and selected graph node |
| Caution | #946120 / #FFF9EF | Decisions and candidate fields |
| Paper | #FFFFFF / #E9EFED | Page / preview surround |
| Rule | #DFE6E3 | Hairline separating contexts |

Bundled Inter 400, 500, 600, 700. Title 32/40, tracking −1.35 px. Step 20/27, tracking −0.65 px. Body 15/26. Controls 13 medium. Metadata 12 regular. Code 13/21 monospace. Buttons 36 px tall on desktop with 9 px corners. Captures 12 px corners. Lift only an interactive capture, floating palette or overlay. Pair each status colour with a verb, label or icon. Use a 2 px violet focus ring, offset 3 px. Keep a visible caret in editable content.

## Finishing a procedure

- **Map.** Summarize the main path above step one. Give the full branch graph its own editing space. Use stable coordinates and shared SVG on paper. Number source steps, label checks and outcomes, reserve gaps for route labels. Source shows the complete fenced block. Validate on Apply and preserve invalid drafts. Walk the successful path by default. Expose Stop and keep manual navigation available.
- **Writing.** Slash opens at the insertion point in production. Offer heading, table, checklist, code, screenshot and map. Keep the current paragraph visible while reviewing rewrite, grammar, shortening or steps. Accept once, undo once. Escape restores selection. The study uses a centered dialog and an active paragraph.
- **History.** Pair a word-level deletion and insertion with an image thumbnail and counts of moved, retained or removed marks. Include time, version and author. Restoring should create a recoverable revision. Warn on unsaved local changes.
- **Studio.** Keep Arrow, Rect, Text, Blur, Crop, Step and Spotlight in a single order. Distinguish the numbered pin from the translucent candidate box and the opaque accepted mask. Offer one-field and whole-set acceptance. Keep mask geometry in original image space. Manual blur is cosmetic. Flatten redactions before publishing and exclude raw pixels. Show a replacement preview, keep drawings, reset recognition and require placement review.
- **Paper.** Freeze revision and metadata when the job starts. Leave the tray out of the typing path and announce ready once. On A4 use 16 mm side margins, an understated brand line, title, owner, version, explicit date, audience and anchored footer. Keep the map and figures whole. Include native heading bookmarks and a clickable on-screen index. The [sample](../../prototypes/final-r3/SSO-onboarding.pdf) uses Acme Cloud from the screenshots with illustrative metadata.

## Motion

| Event | Target | What stays stable |
|---|---|---|
| Button press / release | 110 / 180 ms, scale .98 → 1 | Hit area and focus ring |
| Popover, tray, step | 260–280 ms, opacity and 6 px rise | Text baseline after settling |
| AI review | Buffer words every 30–60 ms, 260 ms bounds transition | Original text, Discard and undo target |
| Map generation | 320 ms fade, 75 ms offsets capped at six | Validated geometry and wire endpoints |
| Drag / connect | One transform or preview path per frame | Saved graph until release |
| Change / walk | Compare by stable ID, 1550 ms per stop | Visible branch labels and stop action |
| Scan / stamp | 1250 ms single pass / 280 ms settle | Image position and field geometry |
| Spotlight / swap | 200–280 ms opacity | Uncropped coordinates |

Use cubic-bezier(.2,.75,.22,1) for entrances. Interrupt the previous transition on reversal. Animate transforms and opacity only for decoration. Restrict necessary SVG geometry writes to the active gesture. Keep shadows, filters, layout and large images static. Under reduced motion show complete content immediately, omit scans and stagger, use instant anchor jumps and retain deliberate playback with discrete states. Never wait on animation completion for a save. Check both preferences, touch, Escape and focus return against the [motion gates](phase75-plan.md).

The HTML studies use local fixtures, synthetic timing and page-local state. The production plan specifies the one-day subset and follow-up work.


## Inlined: plans/astra/r3/compare.md

# Round 3 · A guide that stays current

![Pair, Cutline, Replay and Trace in reading order](shots/directions.png)

**Trace wins.** Follow the reader’s eyes from the numbered outline to the step, then to the matching mark inside the capture. A small note alongside it can explain a change without shifting the text. Continuous prose also leaves room for a runbook’s log snippets and tables. Borrow Pair’s step selection and Cutline’s larger working area when editing a capture.

Scores are my design judgments after desktop inspection at 1440 × 940, out of five per criterion. Buildability assumes the existing Snapdoc editor and one day for the core interaction. No customer testing was performed.

| Study | Serenity | Intuitive | Craft | Trupeer fit | Originality | Buildability | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| [Pair](../../../prototypes/r3/reed-1.html) · [film](motion/reed-1.webm) |5|5|4|5|4|3|26|
| [Cutline](../../../prototypes/r3/reed-2.html) · [film](motion/reed-2.webm) |4|4|5|4|5|3|25|
| [Replay](../../../prototypes/r3/tide-1.html) · [film](motion/tide-1.webm) |3|4|4|5|5|2|23|
| [Trace](../../../prototypes/r3/tide-2.html) · [film](motion/tide-2.webm) |5|5|5|5|3|5|28|

- **Pair** holds the screen still while the highlighted instruction changes. The stamp makes two instructions on one capture easy to distinguish. Switching screens while selecting prose and translating this layout to paper both need extra work.
- **Cutline** makes excellent use of horizontal space. The thumbnail pointer makes a jump from billing to the state diagram easy to follow. One caption per screen leaves little room for nested steps, code and tables.
- **Replay** makes the move from a recording to an incident runbook tangible. The playhead competes with the real telemetry. A fabricated time axis would mislead someone opening plain Markdown. Reserve it for recordings with known timestamps.
- **Trace** keeps the page still when a suggestion is accepted and preserves landmarks during review. Its weak point is width. On compact screens put the note below the image. Use the full screenshot studio for small fields.

## Final inspection

[Editor](shots/editor.png) · [review](shots/review.png) · [slash](shots/slash.png) · [history](shots/history.png) · [export](shots/tray.png) · [map](shots/flow.png) · [studio](shots/annotate.png) · [paper](shots/pdf.png)

[Editor film](motion/editor.webm) · [Map film](motion/flow.webm) · [Capture film](motion/annotate.webm) · [PDF film](motion/pdf.webm) · [Three-page sample](../../../prototypes/final-r3/SSO-onboarding.pdf)

Open the HTML files directly from this checkout. Local scripts, fonts and assignment fixtures are required. Click a step number to move it. Use / for insertion and Edit with AI for paragraph review. Map prompts use comma-separated steps or an added review node. Try a vacant grid cell, then Connect and a destination. Screenshot swap accepts a local file. Undo returns to the original.

These are independent studies. AI, scan regions, history and job progress use fixtures. The studio opens on checkout to show all sensitive types. The SSO editor links to each respective capture. The editor strip summarizes the happy path. The map and printed sample share full SVG geometry. Edits are in memory per page. The PDF is a fixed example with flattened masks. Never use the prototype for confidential material.

Reproduce with [capture.mjs](capture.mjs) and a study stem, [finals.mjs](finals.mjs) for the four scripted journeys, [check.mjs](check.mjs) for viewport and motion checks, and [print.mjs](print.mjs) for Chromium output. Run from repository root with Node.

## Independent runs

Both used gpt-6.3-astra through codex-org. [Reed brief](sub-reed-prompt.md) · [notes](reed.md) · [result](sub-reed-out.md) · [Tide brief](sub-tide-prompt.md) · [notes](tide.md) · [result](sub-tide-out.md).
