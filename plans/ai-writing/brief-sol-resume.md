# Sol brief, resumed run

This continues an earlier run that was stopped at a checkpoint to switch accounts. Everything in `plans/ai-writing/brief-sol.md` still applies, so read it first, then `plans/ai-writing/plan.md`.

## where things stand

- `plans/ai-writing/progress.md` and `git log` record which phases are done and committed. Start at the first phase that has no commit and no green gate in `progress.md`.
- `git status` may show uncommitted changes from the stopped run, written mid-phase. Check them against the plan, keep what's correct, and finish that phase from there. Don't discard them wholesale: no `git checkout .`, no `git reset`.
- Add a line `resumed on a new account at <sha>` to `progress.md` before you continue.

Finish exactly as `brief-sol.md` says, with the final report covering all phases, including those done before the stop.
