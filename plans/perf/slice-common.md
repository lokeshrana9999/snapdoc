# Rules for every perf slice agent (PR 2)

You are one of three agents working at the same time in the same working tree:
`C:\Users\lokes\Documents\Projects\personal\trupeer-assignment\.claude\worktrees\phase75a-flow-model-637450`, branch `claude/perf-surfaces`.

## Goal
User, 2026-12-13: "make it very responsive and fast". Remove render cycles and event cycles that do no useful work. Change nothing about behaviour or looks, except the bug fixes your brief names. Before you change a piece of code, read the finding that cites it, in full, in `plans/perf/astra-review.md` (`## F01.` … `## F90.`) and `plans/perf/neon-review.md` (`## 1.` … `## 24.` are N1 to N24). Both reviews are static and their costs are inferred, so check every claim against the real code before you act on it. If a finding is wrong or not worth it, skip it and say why.

`plans/perf/baseline.md` holds the measured costs (from `npm run test:perf`). `plans/perf/after-pr1.json` has the numbers after PR 1, which is already merged: editor core, outline and shell/save. `plans/perf/plan.md` is the overall plan; you do one slice of it.

## Boundaries
- Edit only the files your brief lists. Another agent owns the rest. If you need a change outside your files, write it down in your report rather than making it.
- Keep the `perfRender(...)` and `perfCount(...)` calls (from `apps/web/src/perf.ts`). Move one only if its function moves, and keep the same name.
- Honour both don't-bother lists:
  - no editor-extension rebuild
  - no Zustand replacement
  - no node-view comparators
  - no StrictMode change
  - no server change
- Do not commit, switch branches, stash, or run `git checkout`/`reset`. The lead commits.
- Do not run `npm run build`, `npm run test:perf`, any e2e or browser suite, or `npm run verify`. The tree is shared, so builds would collide. The lead runs them after integrating.
- Destructive actions: none. Never delete a user file. Never use codex-org.

## What to run
- `npx tsc --noEmit -p apps/web` (it must be clean).
- `npx vitest run <your test files>` from `apps/web`. Also run the existing tests next to the files you touch.
- Add a unit test for each fix wherever the logic can be tested without a browser. Examples: a pure function, a plugin state on a plain `EditorState`, a store.

## Notes to disk as you go
Append to `plans/perf/slice-<your letter>-notes.md` while you work, one line per finding: the finding id, then `done`, `skipped (why)` or `partial`, then what changed. Do not leave it for the end.

## Report (your final message)
1. Files changed.
2. Each finding: what changed, or why you skipped it.
3. Run records. For each run give the exact command, exit code, tests run and failed, failing test names, log path if any, `git rev-parse HEAD` and your uncommitted paths.
4. Risks: what could break, and which existing e2e suite would catch it.
5. Anything you needed outside your files.
