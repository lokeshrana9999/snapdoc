# Astra brief: take over implementing "Writing with AI"

You wrote `plans/ai-writing/plan.md`. Now you implement the rest of it yourself. Another agent (Sol) did the earlier phases and was stopped at a checkpoint.

Everything in `plans/ai-writing/brief-sol.md` applies to you as the implementer, so read it first. That covers the per-phase gates and commits, run records in `progress.md`, the Playwright suite and screenshots, fake-only AI, no weakened tests, no destructive git, and BLOCKED handling.

## where things stand

- `plans/ai-writing/progress.md` and `git log` show which phases are done and committed. Start at the first phase that has no commit with a green gate.
- `git status` may show uncommitted work from the stopped run. Review it against your plan: keep what's right, fix what isn't, and finish that phase. Never discard it wholesale (no `git checkout .` or `git reset`).
- Add a line `handed to Astra at <sha>` to `progress.md` before you continue.

Finish as `brief-sol.md` says, with a final report covering every phase, including the earlier ones.
