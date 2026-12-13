# Astra brief: rewrite the four product docs so they're intuitive

The owner asked for "a rewrite of all the product explaining docs to be more intuitive". You did the factual pass in phase 4. Now rewrite all four docs from scratch for a first-time reader.

The docs are snapdoc documents seeded into the app on first start:
- `docs/product/10-how-snapdoc-works/`
- `docs/product/11-architecture/`
- `docs/product/12-technical-decisions/`
- `docs/product/13-code-overview/`

Each folder holds a `document.md`, an `images/` folder and an `edits/*.json` file per screenshot (numbered callouts drawn with snapdoc's own annotation tools). The screenshots come from `apps/server/test/e2e/product-shots.e2e-suite.ts`; the PDFs live in `docs/pdf/`. `npm run test:product-docs` checks four things: markdown round-trips byte-identical, images and maps are valid, each PDF passes the print rules, and each doc opens cleanly in the editor. Read `plans/phase75/docs-brief.md` for the original intent, and plan section 10 for the outlines you proposed.

## who reads them, and how they should read

1. **10, How snapdoc works.** The reader is a process-doc writer opening snapdoc for the first time, and the doc is task-first. Open with a finished two-step guide, the result they'll make. Then walk them through making it from a blank page:
   - write with AI (Write here) and accept the draft;
   - add a screenshot and annotate it;
   - redact sensitive text;
   - draw a process map;
   - review a version in History;
   - export a PDF.

   Each step is a short instruction, a screenshot with numbered callouts, and one line on what happened. No feature catalogue and no internals. Keyboard shortcuts go in a small table at the end.
2. **11, Architecture.** The reader is an engineer evaluating the code. Lead with "What happens when I click Generate?" and "What happens when I press Export?", each traced through the layers with a `snapdoc-flow` map. Then explain ports and adapters using those two traces as the examples. Keep the package table short.
3. **12, Technical decisions.** The reader is a reviewer judging the trade-offs. Each decision follows the same format: the problem in one line, the options, the choice, why, and the cost accepted. Lead with the three that matter most:
   - AI only behind a reviewed card, with no ghost text;
   - deterministic PDF export;
   - local-first markdown on disk.

   Show one real example per decision where possible, eg an unsafe AI output refused and a valid draft accepted.
4. **13, Code overview.** The reader is a contributor making their first change. Start with "make your first change in 10 minutes": run the app, change one AI prompt, see the recorded fake reply, then run its tests. Then give the folder map, and one port and one adapter with real excerpts quoted from the code. Then how tools register, how to add a verify suite, and a configuration reference.

## style

Plain, calm, exact: the Trace voice in `plans/astra/design-system.md`.
- Short sentences, task first, show before you explain.
- No marketing words.
- Every claim matches the current code, so check it.
- Code excerpts are quoted from real files, with their paths.

## how

- Update `product-shots.e2e-suite.ts` and the `edits/*.json` callouts so the screenshots match the new walkthrough. Capture them from the real app with `AI_ADAPTER=fake`, then look at every screenshot with your image tool before you keep it.
- Regenerate the four PDFs into `docs/pdf/`, plus the in-app screenshots, the same way the docs PR did. Update the README docs table if titles change.
- Gate: `npm run typecheck`, `npm test`, `npm run build`, `npm run test:product-docs`, `npm run verify`. Record the runs in `plans/ai-writing/progress.md` and commit as `Docs rewrite: <summary>`.
- Everything in `plans/ai-writing/brief-sol.md` about fake-only AI, no weakened tests, no destructive git, and BLOCKED still applies.

Finish with a short report: what each doc now opens with, its screenshot count, the PDF paths, and the gate results.
