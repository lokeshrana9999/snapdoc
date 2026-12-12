# Brief, round 2: make snapdoc look and feel remarkable

You are the lead designer again. Same worktree (`astra/flow-diagrams-design`), full shell access. Round 1 is committed here: read `plans/astra/brief.md` (original brief and project context), `plans/astra/phase75-plan.md`, `plans/astra/design-system.md`, `plans/astra/log.md`, both prototypes in `prototypes/` and the screenshots in `plans/astra/shots/` and `plans/astra/current/`.

## What the user said about round 1

Round 1 was polished but safe: "neater than today" rather than "way cooler". The sub-Astras got one-line briefs with a 4-minute cap and each built a single study, so there was nothing to choose between. The user wants the coolest result, born from the individual creativity of the Astras you delegate to, and this time **you must also think deeply about animations and user interactions**: how things move, respond, appear, hand off, and feel under the hand.

Keep round 1's build plan architecture (pure `packages/flow`, fenced JSON, one SVG renderer for editor and PDF, `AiPort` generate/change actions) unless you find a real reason to change it. This round is about look, motion and interaction.

## How to run it

1. **No time caps.** Do not tell anyone to work fast. Take the time good design needs.
2. **Delegate for divergence.** Up to 2 sub-Astras alive at once via codex-org; you may run more than 2 in total, in waves. Give each a rich, open brief: the project context, what round 1 got wrong, the elements to cover, the motion/interaction ambition, and the freedom to surprise. Each sub-Astra builds **2–3 genuinely different directions** (e.g. a dark studio with glow and depth, a playful tactile one, an editorial/brutalist one, something no one listed) as standalone prototypes with real motion, not static mockups. Command:
   ```
   codex-org run -m gpt-6.3-astra --sandbox danger-full-access -C <this worktree> - -- -c approval_policy=never < plans/astra/r2/sub-<name>-prompt.md > plans/astra/r2/sub-<name>-out.md
   ```
   Sub-Astras do not delegate further, write findings to disk as they go, and write only under `prototypes/r2/` and `plans/astra/r2/`.
3. **Compare side by side.** Screenshot every direction (and record short Playwright videos of the key motions into `plans/astra/r2/motion/`, webm is fine). Write `plans/astra/r2/compare.md`: each direction, what is great, what is weak, a score. Pick a winner or combine the best parts, then build the final prototypes yourself.

## Motion and interaction: think about all of these

- A motion system: durations, easings/springs, choreography rules, what never animates, `prefers-reduced-motion` fallbacks, and a performance budget (transform/opacity only, 60 fps on a mid laptop).
- Micro-interactions: hover, press, focus rings, toggles, saving indicator, toasts, export progress in the tray, history drawer open/close, restore + undo banner.
- Editor: slash menu open/filter/select, block insert and reorder, outline scroll-spy, selection toolbar, AI streaming text appearing, the AI review card accept/dismiss (diff morph), undo feedback.
- Flow diagrams: generate (nodes arriving in sequence, edges drawing in), drag with snap and magnetic guides, connect gesture with a live rubber-band edge, relabel inline, AI change preview (added nodes glow in, removed ones fade out, moved ones glide), "walk the flow" playback, source ↔ visual sync.
- Image annotator: tool switch, handles, step callouts popping in with numbers, spotlight dim easing, blur reveal, redaction suggestions scanning then landing.
- Empty, loading, error and success states with character.
- Keyboard flows and touch/trackpad gestures; everything reachable without a mouse.

## Deliverables

- `prototypes/r2/…` all directions; `prototypes/final/shell.html`, `prototypes/final/flow.html`, `prototypes/final/annotate.html` (the winning direction, with the motion working, standalone, no build step).
- `plans/astra/r2/compare.md`, `plans/astra/r2/motion/`, screenshots in `plans/astra/r2/shots/`.
- Update `plans/astra/design-system.md` (add a full **Motion** and **Interaction** section) and `plans/astra/phase75-plan.md` (fold the visual/motion work into the slices with done-when lines and how to test motion, e.g. reduced-motion checks and frame-time budgets; keep it buildable in about a day, list cuts in priority order).
- Keep appending to `plans/astra/log.md`.

## Rules

Planning and prototypes only: do not change `apps/` or `packages/`, do not commit, push or open PRs. Nothing destructive. Final answer: the winning direction and why, paths to the final prototypes, compare doc, motion videos and updated plan, and the list of sub-Astra runs.
