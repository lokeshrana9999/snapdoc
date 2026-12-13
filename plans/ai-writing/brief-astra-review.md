# Astra brief: review "Writing with AI", then fix what you find

Review the whole change on this branch (`git diff origin/main...HEAD`, excluding `plans/`) the way a demanding senior reviewer would, then fix every confirmed finding. You are the reviewer and the fixer. Everything in `plans/ai-writing/brief-sol.md` about gates, run records, fake-only AI, no weakened tests, no destructive git, and BLOCKED still applies.

## step 1: review (write it before fixing anything)

Write `plans/ai-writing/review.md` as you go, one finding per section:
- `file:line`
- what's wrong
- a concrete failure scenario
- severity: P0 is a bug or data loss, P1 a real UX or a11y defect, P2 polish

Check at least these:

1. **Correctness against `plan.md`.** Undo grouping, stale-draft invalidation, accept and insertion safety, markdown fidelity, prompt-injection handling, and size limits on both client and server.
2. **Hexagonal boundaries.** Routes only translate, services decide, AI only behind `AiPort`, and the fake recordings are deterministic.
3. **UX copy and states.** Seen by the owner in `apps/server/test/out/ai-writing-composer.png`, both of which must be fixed:
   - In **Write here** mode the composer shows "Add some document text before summarising." That's a summary-mode reason leaking into write mode. It should appear only in Summarise mode, or as the disabled Summarise option's reason.
   - "Enter an instruction." shows as a validation message before the user has typed anything. Show it only after a Generate attempt, or as the disabled button's accessible reason.

   Then check every other state the same way. Look at all `apps/server/test/out/ai-writing-*.png` with your image tool and judge them against the Trace design system in `plans/astra/design-system.md`: calm, exact, no noise.
4. **Accessibility.** Focus order, announcements, keyboard-only use, reduced motion, 44 px targets at 390 px.
5. **Performance.** Streaming must stay inside the budgets: no shell or editor renders during a stream. Also check the new codec worker's lifetime and error handling.
6. **Tests.** Real behaviour is asserted, not implementation details. Flag gaps, and any assertion that was loosened.

## step 2: fix

Fix every P0 and P1 finding, and P2 where it's cheap. Add or adjust tests so each fix is covered. Then:
- regenerate the `ai-writing-*.png` screenshots, and look at them again;
- run the full gate: `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`, `npm run test:motion`, `npm run test:perf:budgets`, `npm run test:product-docs`, `npm run verify`;
- commit as `AI writing review: <summary>`;
- record the run results in `progress.md`.

Mark each finding in `review.md` as fixed (with its commit), won't-fix (with the reason), or deferred.

Finish with a short report: findings by severity, what was fixed, gate results, and the screenshot paths.
