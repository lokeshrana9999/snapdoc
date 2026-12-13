# Astra brief: fix the usability findings

`plans/ai-writing/usability-findings.md` lists 13 issues found by using snapdoc in a browser:
- O1 and O2 come from the owner;
- B1 to B11 come from a blind tester;
- each issue has a retest note or follow-ups.

Their screenshots are in `plans/usability/shots/` (same file names as the paths in the findings file).

Fix all 13. You may read and change the code now. The rules for an implementer in `plans/ai-writing/brief-sol.md` apply:
- gates and run records;
- fake-only AI in tests;
- no weakened tests or budgets;
- no destructive git, and don't touch `data/`;
- `BLOCKED:` after three attempts.

The design rules in `plans/ai-writing/plan.md` (the review card, one undo step, no ghost text) and the Trace design system in `plans/astra/design-system.md` still apply.

## per finding

1. **Reproduce it first** in a failing Playwright test, in `apps/server/test/e2e/usability.e2e-suite.ts`. Add it to whichever e2e runner fits.
   - Where a finding depends on real model output (O1, B6, B8, B11), reproduce the cause with a fake recording or a unit test on the prompt, parser or validator.
2. **Fix the cause** and make the test pass.
3. **Record it** in `plans/usability/progress.md`: the finding id, the cause in one line, the fix, and the test name.

## direction on the harder ones

- **O1 (AI timed out, intermittent with the real Claude CLI).** The tester saw HTTP 200 then ERR_ABORTED on a run that still worked.
  - Find out whether the client aborts or drops the stream, whether the server's first-byte timeout (20 s) is too tight for a cold CLI start, and whether a dropped stream is reported as a timeout.
  - Make the message true, and make a retry after a timeout likely to succeed.
  - Also fix the error card overlapping the screenshot below the caret.
- **O2 and B4 (any inline formatting or a link blocks AI).** A normal paragraph with bold, italic, inline code or a link must allow Rewrite, Shorten and Fix grammar, and Write here at a plain caret.
  - Keep inline marks through the round trip, eg send inline markdown and accept only inline markdown back, validated.
  - If a mark can't be kept safely, say in the menu exactly what is in the way and offer the nearest working action.
  - Turn into steps may stay plain-only, but its reason must say so plainly.
- **B1 (no way to create, rename or delete a guide).** Add create (a blank guide), rename and delete to the Documents menu.
  - Delete asks for confirmation in the app and can be undone, or moves the guide somewhere recoverable.
  - Server-side changes go through the existing service and ports, with tests.
- **B2 (the guide mentions AI demo but there's no switch).** Make the app and the docs agree.
  - Prefer a visible demo option that uses the recorded fake replies, if it fits the hexagonal design cheaply.
  - Otherwise fix the doc text in `docs/product/10-how-snapdoc-works/document.md`.
- **B5 (typing anywhere throws the prompt away).** Keep the instruction when a draft is closed as stale, and offer Retry and Edit prompt.
- **B6, B8, B11 (bad model output).** Tighten the prompts and validators:
  - no bracket placeholders like `[confirm]`, and the right spacing at the insertion point;
  - Summarise must not invent missing content;
  - Shorten must not return something longer, so reject it or say it's already short.

  Bump the prompt versions and update the recordings.
- **B3:** in a table cell, explain why `/ai` and `/map` aren't available instead of showing "No matching blocks". Also match "map" to Flow.
- **B7, B9, B10.**
  - B7: no 404 when an image has no edits yet.
  - B9: name the PDF download after the current title.
  - B10: add a fit-to-view or scroll cue to the process map on a phone.

## finish

If the docs' behaviour text or screenshots change, update `docs/product/*` and regenerate them, so `test:product-docs` stays green.

Run the gate: `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`, `npm run test:flow-editor`, `npm run test:motion`, `npm run test:perf:budgets`, `npm run test:product-docs`, `npm run verify`. Report every run as `brief-sol.md` says.

Commit in logical pieces as `Usability: <summary>`. In the findings file, mark each finding as **fixed** (with its commit), or **won't fix** or **deferred** (with a reason).

Final report: per finding, its status, commit and test name; then the gate results, and anything deferred.
