# Brief, round 3: the process-doc editor a Trupeer customer would love

You are the lead designer again. Same worktree (`astra/flow-diagrams-design`), full shell access. Rounds 1 and 2 are committed here (read `plans/astra/log.md`, `plans/astra/r2/compare.md`, `plans/astra/design-system.md`, `plans/astra/phase75-plan.md`, `prototypes/final/`). Project context is in `plans/astra/brief.md`; the assignment is `assignment/ASSIGNMENT.md`; the three real sample docs Trupeer sent are in `assignment/samples/` (SSO onboarding guide, webhook delivery runbook with a 4k log screenshot, checkout visual audit with a very tall screenshot).

## Why a round 3

Round 2 (Pressroom) was bold but aimed at the wrong reader: public, editorial, blog-style writing with poster art and huge serif type. Snapdoc is a take-home for **Trupeer**, and it should feel like it belongs to Trupeer's world. Read `research/trupeer/verified.md` (checked against trupeer.ai) and `research/trupeer/neon_report.md` (broader research, partly unverified) first. In short:

- Trupeer sells **enterprise software and process rollouts**: "Software & Process Rollouts. Delivered." It turns operational know-how (screen recordings) into AI-led training videos, **process maps**, and **live-updated documents** (SOPs, manuals, job aids, process guides, test cases, GxP docs) "for people and AI agents".
- Buyers: enablement, IT, L&D, customer success, solutions consulting at large companies (Genpact Workday rollout to 140,000 employees, Zuora, Gainsight, Welltower).
- Paid tiers gate the screenshot editor and version history (Scale) and automatic PII blur (Enterprise). Exports: PDF, Word, Markdown.
- Weak spots customers feel: last-mile editing of generated docs, docs drifting as the software changes, PDF layout shifting on export, redaction friction.

So snapdoc is **the last-mile editor for a process doc**: the place an enablement or ops person finishes, maintains and ships an SOP or runbook made of steps, annotated screenshots, code/logs, tables and a process map.

## The user's direction for this round (verbatim intent)

"Astra still doesn't have to constrain itself by design conventions of existing tools. It's true that we don't want to go into hero direction etc. but still make it look and feel **serene and intuitive and exquisite**."

So: no hero art, no poster type, no magazine layout, no blog. But also do not settle for a generic three-pane SaaS clone. Invent. Calm, quiet confidence; precision; everything where the hand expects it; delight that shows up in craft and motion, not in decoration. Trupeer's indigo/violet can be a thread, not a cage.

## Content and features the prototypes must show

Use the real samples (or close adaptations of them) as the document content, not invented stories.

1. **Process map from the steps:** a flow diagram generated from the doc's numbered steps or a prompt, living as a block in the markdown, editable visually and as source, AI "change this map", walk-through playback. Keep round 1/2's architecture (pure `packages/flow`, fenced JSON, one SVG renderer for editor and PDF, `AiPort` actions).
2. **Steps linked to screenshots:** numbered callouts on a screenshot stay in sync with the doc's step headings.
3. **Keeping docs current:** swap an outdated screenshot and keep its annotations; see what changed in version history (text diff and image-edit summary).
4. **Redaction:** sensitive-text suggestions (email, IBAN, card, keys) on screenshots, accept one or all.
5. **A finished SOP:** export to a PDF with brand, owner, version, date, page footer and bookmarks; the export tray with progress; the PDF preview itself should look exquisite.
6. The existing basics, restyled: slash menu, outline, inline AI (rewrite, shorten, fix grammar, turn into steps) with its review card, history drawer, image annotator tools (arrow, rect, text, blur, crop, step, spotlight).

## Motion and interaction

Carry round 2's motion thinking forward (motion system, reduced-motion, transform/opacity budget, micro-interactions, AI streaming, review morph, diagram generate/drag/connect/change/walk, annotator stamps/spotlight/scan), retuned for serenity: unhurried, soft, purposeful, never showy.

## How to run it

- **No time caps.** Take the time good design needs.
- **Delegate for divergence:** up to 2 sub-Astras alive at once via codex-org, waves allowed. Give each a rich, open brief: everything above, the research files, the samples, what rounds 1 and 2 got wrong, and real freedom to break conventions. Each builds **2–3 genuinely different directions** with working motion. Command:
  ```
  codex-org run -m gpt-6.3-astra --sandbox danger-full-access -C <this worktree> - -- -c approval_policy=never < plans/astra/r3/sub-<name>-prompt.md > plans/astra/r3/sub-<name>-out.md
  ```
  Sub-Astras do not delegate further, write findings to disk as they go, and write only under `prototypes/r3/` and `plans/astra/r3/`.
- **Compare side by side:** screenshots in `plans/astra/r3/shots/`, motion videos in `plans/astra/r3/motion/`, scores and reasoning in `plans/astra/r3/compare.md`. Score each direction on: serenity, intuitiveness, exquisite craft, fit for a Trupeer process-doc customer, originality, buildability in about a day. Pick or combine, then build the finals yourself.

## Deliverables

- `prototypes/r3/…` all directions; finals in `prototypes/final-r3/`: `editor.html` (process doc with steps, screenshots, slash, AI, history), `flow.html` (process map), `annotate.html` (screenshot editor with redaction and screenshot swap), `pdf.html` (what the exported SOP looks like). Standalone, no build step.
- Update `plans/astra/design-system.md` and `plans/astra/phase75-plan.md` for the round-3 direction (slices with done-when lines, motion tests, cuts in priority order, about a day of build). Keep a short "what changed from round 2" section at the top of each.
- Keep appending to `plans/astra/log.md`.

## Rules

Planning and prototypes only: do not change `apps/` or `packages/`, do not commit, push or open PRs. Nothing destructive. Final answer: the winning direction and why, paths to finals, compare doc, motion videos, the updated plan, and the list of sub-Astra runs.
