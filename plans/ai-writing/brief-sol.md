# Sol brief: implement "Writing with AI" and test it with Playwright

You're working in this git worktree (the current directory, branch `claude/ai-writing`), on Windows with PowerShell, Node 24, and npm workspaces. Dependencies are already installed.

## the job

Implement `plans/ai-writing/plan.md` (written by Astra) exactly, phase by phase, in order. Read the whole plan first, then the files it names before you change them. Also read `plans/phase75/session-rules.md` and keep to its architecture rules: hexagonal, routes only translate, services decide, adapters sit behind ports.

## how to work

1. **One phase at a time.** After each phase:
   - Run that phase's gate commands in order from the repo root, exactly as the plan lists them.
   - Fix failures and rerun until the gate is green.
   - Commit with message `AI writing phase N: <summary>`.
   - Append to `plans/ai-writing/progress.md`: the phase, the commit sha, and for each gate command the exact command, its exit code, and the tests run and failed.
2. **Playwright.**
   - Phase 3 adds `apps/server/test/e2e/ai-writing.e2e-suite.ts`, covering every browser acceptance case in plan section 8, run with `AI_ADAPTER=fake`.
   - Wire it into `npm run verify` the way the other e2e suites are wired.
   - Then run it at 1440 px and 390 px, and with reduced motion on and off, as the plan says.
   - Save a screenshot of each main state (composer, streaming, ready, transform review, an error) to `apps/server/test/out/ai-writing-*.png`. List the paths in `progress.md`.
3. **Never call a real AI.** Use only `AI_ADAPTER=fake` or `none`. No network access beyond what npm already installed.
4. **Never weaken a test or a perf budget to make it pass.** If the plan conflicts with an existing test, change the test only when the plan explicitly retires that behaviour (eg the four `/ai` slash rows). Record each such change in `progress.md` under "deviations", with the reason.
5. **No destructive actions:**
   - no `git push`;
   - no `git reset --hard` or force anything;
   - nothing deleted outside build or test output;
   - don't touch `data/`.

   If something seems to need one, write it under "deferred" in `progress.md` instead.
6. **When stuck,** after three honest attempts at one failure, write `BLOCKED: <what, the error, what you tried>` in `progress.md` and stop.
7. **Phase 4's doc updates are the factual pass only**, as the plan says. A full rewrite of the docs happens later, by someone else.

## finish

When phase 4's gate is green and committed, finish with a short report:
- the commits;
- per phase, the gate results (command, exit code, counts);
- the e2e scenarios and their pass counts;
- the screenshot paths;
- any deviations or deferred items;
- anything in the plan you couldn't do.
