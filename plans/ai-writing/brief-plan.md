# Astra brief: rethink AI writing in snapdoc (plan only)

You are planning, not building. Write the plan to `plans/ai-writing/plan.md` in this repo, which is the current working directory. Append to it section by section as you go, so nothing is lost if the run stops. Do not edit any other file.

## the product

snapdoc is a local-first markdown and screenshot editor for process documentation: SOPs, onboarding guides, rollout runbooks. It sits alongside Trupeer (see `research/trupeer/verified.md`), whose customers write step-by-step software process docs. The stack:

- Web app: React 19 and Tiptap 3, in `apps/web`.
- Server: Fastify 5 and SQLite, in `apps/server`.
- Packages: `packages/markdown`, `packages/flow`, `packages/annotate` and `packages/contracts`.
- PDF export: Playwright.

The architecture is hexagonal (ports and adapters). AI runs only through `AiPort` (`apps/server/src/ports.ts`), with the adapters `claude` (the CLI), `fake` (recorded, used for tests and the demo) and `none`.

The design language is "Trace": serene, exact and calm. See `plans/astra/design-system.md` and the prototypes in `prototypes/final-r3/`.

## the problem (user, 2026-12-13)

> "no way to write with ai, just update or change. also should /ai even have the modification features. think of better behaviour here."

## what exists today (read these)

- **Features:** `rewrite`, `shorten`, `fix_grammar` and `steps`, all transforming text that already exists. They're defined in `packages/contracts/src/ai.ts`, with prompts in `apps/server/src/services/ai-prompts.ts` and the service in `apps/server/src/services/ai.ts`.
- **How you reach them:**
  - The toolbar AI button, or Ctrl+J on a selection: `apps/web/src/editor/ai/AiMenu.tsx`, plus `selection.ts`, `suggestion.ts`, `replacement.ts`, `reviewController.ts`, `useAiReview.ts`, `AiCard.tsx` and `AiCardHost.tsx`.
  - The slash menu since PR #33, where `/ai` lists the same four transforms on the current block: `apps/web/src/editor/slash/commands.ts`.
- **Review flow:** the original and the suggestion appear in a card; accepting replaces the text in one undo step.
- **Process maps:** `flowGenerate` and `flowChange` draft or change a `snapdoc-flow` map, with a proposal you review first. See `apps/web/src/editor/flow/*`.
- **Limits:** `apps/server/src/services/ai-limiter.ts`. AI never runs in tests except through the `fake` adapter. `npm run verify` forces `AI_ADAPTER=none`, and the AI browser suite injects `fake`.
- **Background:** `docs/DECISIONS.md`, `docs/ARCHITECTURE-REVIEW.md`, and the in-product docs in `docs/product/`.

## what to decide and plan

1. **The model of AI in this editor.** Generating new content and transforming content that exists are different jobs. Decide where each lives, and justify it in terms of a process-doc writer's work: opening a blank doc, writing step 4, describing a screenshot, adding a "before you begin" box, turning notes into steps, summarising a doc for a manager.
   - Should `/ai` (on an empty or partly written line) write new content from a prompt, with the transforms living only on a selection (bubble or Ctrl+J)?
   - Or something better? Choose and defend it.
2. **The generation features.** List exactly which ones ship, ranked; keep the list short and high-value. Candidates:
   - write from a prompt at the cursor;
   - continue writing from context;
   - draft the next step;
   - draft a section from a heading;
   - describe or caption a screenshot (consider OCR text that already exists, behind `OcrPort`);
   - "before you begin" or prerequisites;
   - summarise the doc;
   - turn a process map into steps, and steps into a map (one exists).

   For each: its input context (cursor block, surrounding sections, title, outline, OCR), its output shape (inline text, blocks, list, table, flow), and its size limits.
3. **The interaction.**
   - How you invoke it: `/ai` and its prompt box, an empty-line affordance, the keyboard.
   - What streams where: ghost text in place versus a card.
   - Accept, discard and retry, and editing the prompt after a result.
   - Undo grouping, and how a partly written result behaves if the user keeps typing.
   - Focus and keyboard rules, reduced motion, mobile.
   - Error and offline states: AI off, sign-in needed, rate limited, timeout.

   Describe it precisely enough that an implementer cannot guess wrong, and include an ASCII sketch for each state.
4. **Transforms.** Where rewrite, shorten, grammar and steps live after this change, whether `/ai` keeps any of them, and why. Keep one consistent review model across generation and transforms.
5. **Server and contracts.**
   - New `AiFeature` values and their request and response schemas in `packages/contracts`.
   - Prompt designs with versioning, following the existing `promptVersion` pattern.
   - Context assembly, with a token and character budget.
   - Prompt-injection stance: document text is data.
   - Streaming, and the limiter and queue.
   - `fake` adapter recordings, so tests and the demo are deterministic.

   Name every file to add or change, and keep it hexagonal: routes translate, services decide, the adapter is behind `AiPort`.
6. **Output safety and markdown fidelity.** Generated markdown must parse into the existing schema, with no raw HTML. Images and flows are never fabricated, except a flow through the existing flow path. Long output is chunked. The markdown round-trip suites must stay green.
7. **Performance.** PRs #34 and #35 just made editing fast, and `test:perf:budgets` runs in `npm run verify`. Streaming must update only the card or ghost-text region, at most once per frame, with no shell or editor re-renders. Add the perf budgets this needs.
8. **Tests.**
   - Unit tests per module.
   - **Playwright e2e scenarios** with `AI_ADAPTER=fake`, listed one by one with exact steps and assertions:
     - generate at the cursor;
     - accept, discard and retry;
     - keep typing during a stream;
     - undo;
     - AI off;
     - errors;
     - a transform on a selection;
     - keyboard-only;
     - reduced motion;
     - 390 px width.
   - Where they live: the existing `apps/server/test/e2e/*.e2e-suite.ts` pattern, run by `npm run verify`.
9. **Implementation phases** for one implementer (Sol), in order. Each phase lists its files, done criteria, and the exact gate commands: `npm run typecheck`, `npm test`, the relevant `test:*` e2e suite, `npm run verify`.
10. **Docs impact.** List every place in `docs/product/*`, `README.md` and `docs/DECISIONS.md` that the change makes stale. A later step rewrites all four product docs to be more intuitive, so add a short outline of how they should read for a first-time user: task-first, show before explain.

Be decisive. Where you reject an option, say why in one line. Finish `plan.md` with a ranked "ship list" and a "not now" list.
