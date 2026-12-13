# Code overview

## Make your first change in 10 minutes

Use Node 24 and npm 11. From the repository root, install dependencies with `npm install` if needed. Run these commands in PowerShell to keep the exercise in a separate workspace.

```powershell
$env:AI_ADAPTER = 'fake'
$env:DATA_DIR = '.tmp-data'
npm start
```

1. Open `http://127.0.0.1:3000`. Check for **AI demo**. Leave the server running while you edit.
2. In `apps/server/src/services/ai-prompts.ts`, find `WRITING_RULES.blocks`. Change `Use direct verbs.` to `Start each step with a verb.` Bump `PROMPT_VERSION` from `v3` to `v4`. Stop the server with Ctrl+C and run `npm start` again.
3. Open a sample and place the cursor on an empty paragraph. Press Ctrl+J, enter `Draft a sign-in check` and click **Generate**. Expect **Verify access**, then **Open Settings.** and **Select Sign in.** Discard the draft.
4. The reply stayed fixed because `apps/server/src/adapters/ai-fake.ts` matches the instruction. Check the new system wording in the prompt test. Run the command below in a second PowerShell window.

```powershell
$env:AI_ADAPTER = 'none'
npm test -w @snapdoc/server -- ai-prompts ai-flow ai-service
```

Expect the old wording and version checks to fail. Inspect the differences. Update the expected block instruction and version in `apps/server/test/ai-prompts.test.ts` and the version expectations in `ai-flow.test.ts` and `ai-service.test.ts` alongside it. Keep the other checks intact. Run the same command again.

## Find the code

| Directory | Start here |
| --- | --- |
| `apps/web/src/editor/ai` | `AiCard.tsx` displays the draft. `writingContext.ts` selects prose. `insertion.ts` prepares the edit. |
| `apps/server/src` | Follow `routes` to `services`. Open `app.ts` to see the dependencies each service receives. |
| `packages/contracts/src` | `ai.ts` defines request shapes and budgets. |
| `packages/markdown/src` | `writing.ts` checks the supported draft formats. |
| `packages/annotate/src` | Look under `tools` for each image mark. |
| `packages/flow/src` | Start with `model.ts` for graph limits. |
| `apps/server/test` | `e2e/ai-writing.e2e-suite.ts` exercises the card. `perf/perf-budgets.e2e-suite.ts` checks responsiveness. |

## Follow one dependency

A service that needs the time asks for a clock. Here is the port in `apps/server/src/ports.ts`.

```ts
export interface Clock {
  /** Return the current time. */
  now(): Date;
}
```

The production adapter in `apps/server/src/adapters/system.ts` is one line.

```ts
export const systemClock: Clock = { now: () => new Date() };
```

In `apps/server/src/app.ts`, `opts.clock ?? systemClock` lets a test supply a fixed time. The AI service uses the same pattern to accept a fake provider.

## Register an annotation tool

1. Read `packages/annotate/src/tools/mask.ts`. Give your new file an item schema and a `defineTool` definition with a unique type, order and hotkey. Keep coordinates in original image pixels.
2. Implement creation, movement and drawing. Both the editor and the export compositor call the drawing code.
3. Add one re-export to `packages/annotate/src/tools/index.ts`. The registry discovers tools through this file. The existing mask entry looks like this.

```ts
export { mask, type MaskItem } from './mask';
```

Run `npm run test:extend` to exercise registration with a temporary tool. Add a drawing test for your own tool as well.

## Add a verify suite

1. Put the test and an npm script in the owning workspace. Add a root script that calls it. Follow `test:product-docs` in both package files.
2. In `scripts/verify.ts`, add a unique id, command and description to `SUITES`. Reference the id in `BRIEF` under the behavior it proves.
3. Build the web app for browser tests. Run `npm run verify -- --only=product-docs` with your id in place of `product-docs`. Check `verify-logs` for the matching log.

Run `npm run typecheck`, `npm test`, `npm run build` and `npm run verify` before submitting. Verify sets AI to `none`. Browser and performance tests that need replies inject fakes.

## Configuration reference

Set these before starting the server. See `apps/server/src/index.ts`, `app.ts` and `config.ts`.

| Variable | Default and use |
| --- | --- |
| `DATA_DIR` | `data` relative to the repository root. Holds documents, SQLite and exports. |
| `HOST` and `PORT` | `127.0.0.1` and `3000`. |
| `AI_ADAPTER` | `claude` outside tests, `none` in tests. Use `fake` for recordings. |
| `AI_MODEL` | `haiku` unless overridden. |
| `AI_MAX_CONCURRENT` | Two active requests. Accepts 1 through 4. |
| `OCR_ADAPTER` | `tesseract` for local recognition. Also accepts `fake` or `none`. |
| `VERSION_IDLE_MS` | 60000 milliseconds of inactivity before an automatic version. |
| `SNAPDOC_OWNER` | `Local workspace` on the PDF. Up to 80 characters. |
| `EXPORT_CONCURRENCY` | Three simultaneous renders. Use a positive integer. |
| `SNAPDOC_WARM_RENDERER` | Set to `0` to skip warming the renderer at startup. |
