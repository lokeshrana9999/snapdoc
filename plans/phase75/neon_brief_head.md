# Planning request: split snapdoc phase 7.5 into phases and GitHub issues

Everything you need is inlined below. Do not read files or run commands; answer from this brief.

## Context

snapdoc is a take-home for Trupeer (enterprise software and process rollouts: turns recordings into training videos, process maps and live-updated SOPs). It is a local markdown + screenshot editor with PDF export. Stack: Node 24, strict TS, npm workspaces (`apps/web` React 19 + Tiptap 3, `apps/server` Fastify 5 + better-sqlite3 + Playwright PDF, `packages/markdown`, `packages/annotate`, `packages/contracts`). Hexagonal architecture: ports in the core, adapters behind them, routes only translate HTTP. `npm run verify` runs 14 suites; inline AI goes through `AiPort` with `claude` CLI / fake / none adapters.

Done and merged: phases 0–7 (editor, screenshot editor, PDF, export queue, inline AI, version history, OCR redaction suggestions, step/spotlight tools, slash menu, outline, PDF footer/bookmarks, Trupeer tokens). Open: phase 8 (#9, hardening and submission, due Mon 2026-12-14 15:00, ~3 h, comes after this work).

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

1. **Phase split (short rationale):** split phase 7.5 into 2–4 sequential phases named 7.5a, 7.5b, … sized so each is one session and one PR (3–4 h each), ordered so each phase leaves main shippable and demoable. Say what goes in each and why that order. Respect the dependency order in Astra's plan (model before persistence before editing block before AI; visual pass may be its own phase). Put Astra's "follow-up contracts" (screenshot swap keeping annotations, steps synced to screenshot markers, etc.) into a final optional phase or mark them stretch, ranked by value to a Trupeer process-doc customer.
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

