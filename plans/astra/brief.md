# Brief: snapdoc phase 7.5 — AI flow diagrams + design overhaul (plan and prototypes)

You are the lead designer and planner. Your working directory is a git worktree of the snapdoc repo on branch `astra/flow-diagrams-design` (from main 6e57f87). You have full shell access: read any file you need yourself, run node/npm/Playwright, start the app.

## What snapdoc is

A local doc editor for the Trupeer take-home: markdown via Tiptap 3 plus a Konva screenshot annotator, server-side PDF export through Playwright. Node 24, strict TS, npm workspaces: `apps/web` (React 19, Vite), `apps/server` (Fastify 5, better-sqlite3), `packages/markdown`, `packages/annotate` (tool registry, one file per tool), `packages/contracts`. Built so far: markdown editor, screenshot editor (arrow, rect, text, blur, step callouts, spotlight, presets), PDF export with queue, version history, OCR redaction suggestions, inline AI through the local `claude` CLI behind `AiPort` (`apps/server/src/ports.ts`), slash menu, outline, Trupeer colour/radius tokens (phase 7).

Read before designing: `README.md`, `docs/DECISIONS.md`, `docs/ARCHITECTURE-REVIEW.md`, `plans/ambitious-plan.md`, `plans/ai-inline-plan.md`, `apps/server/src/ports.ts`, the web editor under `apps/web/src`, the annotate registry under `packages/annotate`. Run the app (`npm install` if needed, then `npm run dev`; use `AI_ADAPTER=fake`) and take Playwright screenshots of the current UI into `plans/astra/current/` so your critique is grounded in what it looks like today.

## The two asks (from the user)

1. **AI flow diagrams, editable inside the markdown.** The user describes a flow ("signup with email verification and a retry") and AI generates a flow diagram that lives as a block in the document. It must stay editable within the markdown: as text source and visually (move/add/connect/relabel nodes), round-tripping through the saved markdown file, and exporting crisply to PDF. Also: "AI, change this diagram" edits on an existing one. Decide the source format (Mermaid, a custom DSL, JSON in a fenced block, …) and justify it.
2. **Design every little visual element, then fold it into an overall design overhaul that makes the app look way cooler.** Icons, toolbar, chips, buttons, menus, slash menu, outline, history drawer, export tray, AI review card, banners, empty/loading/error states, cursors and handles in the image editor, the step-callout and spotlight looks, the diagram node/edge styles, PDF typography. One coherent design system (tokens, type scale, motion, iconography). Keep a thread of Trupeer's identity (phase 7 tokens) but push well past "neat".

## Delegation (the user wants this)

You may run up to **2 other Astras at a time** via codex-org to delegate work or build prototypes. The user explicitly wants to lean on the creativity of individual Astras: give each an open, inspiring brief (goal, constraints, where to write), not a prescription, and pick or combine the coolest results. Suggested split, yours to change: one Astra explores bold visual directions for the overhaul; another prototypes the diagram editing interaction. Run them like this (prompt in a file, not inline):

```
codex-org run -m gpt-6.3-astra --sandbox danger-full-access -C <this worktree> - -- -c approval_policy=never < plans/astra/sub-<name>-prompt.md > plans/astra/sub-<name>-out.md
```

Never more than 2 sub-Astras alive at once. Sub-Astras may not delegate further. Tell each sub-Astra where to write and that it writes its findings to disk as it goes.

## Deliverables (write to disk as you go, not at the end)

- `plans/astra/log.md` — append a line per step: what you did, what you delegated, what came back, which direction won and why.
- `plans/astra/design-system.md` — tokens (colour, type, spacing, radii, shadow, motion), component specs for every element listed above, iconography rules.
- `prototypes/` — standalone HTML/CSS/JS prototypes openable in a browser with no build step: at least (a) the overhauled editor shell with the doc, toolbar, slash menu, outline and AI card; (b) the flow-diagram block: generate, edit visually, edit source, AI-change. SVG for icons and UI elements. Take Playwright screenshots of every prototype into `plans/astra/shots/` and look at them; iterate until they look great.
- `plans/astra/phase75-plan.md` — the build plan Claude sessions will implement: scope, the diagram format decision, architecture in ports-and-adapters terms (e.g. a diagram model in a package, AI generation through the existing `AiPort`, a fake adapter for tests, renderer used by both the editor and the PDF), slices in build order each with a done-when line, tests and new `npm run verify` suites, risks, what to cut if time runs short. Phase 8 (submission, due Mon 2026-12-14 15:00) comes after, so size this to ~1 day of build.

## Rules

- Planning and prototypes only: do not change code under `apps/` or `packages/`, do not commit, push, or open PRs. The user approves the plan before anything is built.
- Nothing destructive (no deleting files you did not create, no git history changes).
- Final answer: a short summary with the paths of the plan, design system, prototypes and screenshots, the winning direction and why, and the sub-Astra runs you made.
