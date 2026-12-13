# Neon brief: take over the usability fixes and finish them

You're continuing work another agent (Astra) started and was stopped from at a checkpoint. You're working in the git worktree in your current directory, on branch `claude/usability-fixes`. Dependencies are installed.

## read these first

1. `plans/usability/brief-astra-fix.md` is the task. Fix the 13 findings (O1, O2, B1–B11) in `plans/ai-writing/usability-findings.md`, each covered by a test in `apps/server/test/e2e/usability.e2e-suite.ts` or a unit test.
2. `plans/ai-writing/brief-sol.md` has the implementer rules:
   - gates, and a run record for every test run;
   - fake-only AI in tests;
   - no weakened tests or budgets;
   - no `git push`, `reset --hard`, force or `checkout .`;
   - don't touch `data/`;
   - `BLOCKED:` after three attempts.
3. `plans/usability/progress.md` records what Astra did and its test runs, with the commit each ran on. Also read `git log --oneline origin/main..HEAD` and `git status`.

## where things stand

Astra committed the fixes for all 13 findings in several `Usability:` commits and regenerated the docs and PDFs. It was in the final gate when it was stopped.
- In the last full `npm run test:e2e` it recorded, 1 test failed (116 passed).
- Earlier usability-suite runs had 1 failing test too.
- Uncommitted work may exist: review it, keep what's right, finish it. Never discard it wholesale.

Add a line `handed to Neon at <sha>` to `progress.md` before you start.

## what to do

1. Find the failing e2e test from the logs named in `progress.md` (or by running the suite), then fix the cause, not the test.
2. Check each finding in `usability-findings.md` has a status (fixed with its commit, won't fix, or deferred with a reason) and a covering test. Finish any that are missing.
3. Run the full gate, in this order:
   - `npm run typecheck`
   - `npm test`
   - `npm run build`
   - `npm run test:e2e`
   - `npm run test:flow-editor`
   - `npm run test:motion`
   - `npm run test:perf:budgets`
   - `npm run test:product-docs`
   - `npm run verify`

   Record each run in `progress.md`: command, exit code, passed, failed, commit, log path. If a gate fails, fix and rerun only what the fix touches, then rerun `verify` last.
4. Commit as `Usability: <summary>`.

## final reply

Give:
- per finding: status, commit and test name;
- the full gate table;
- anything deferred, and anything you changed from Astra's approach, with the reason.
