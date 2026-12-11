# Review of part E (ai.e2e-suite.ts, harness.ts, README, verify.ts)

Reviewed read-only, no tests run (author's results taken as given). Files: `apps/server/test/e2e/ai.e2e-suite.ts`, diffs of `harness.ts`, `README.md`, `scripts/verify.ts`, `apps/server/src/app.ts`, `adapters/ai-fake.ts`, `apps/web/src/ai/AiChip.tsx`.

## Reach to a real agent: clean

- `app.ts:101-115` `selectAi`: an injected `ai` wins; with none injected, `AI_ADAPTER=claude` is ignored when `VITEST` or `NODE_ENV=test` is set, and an unset value gives `NoneAiAdapter` under tests. Every `buildApp` caller in tests (`harness.ts:76`, `helpers.ts`, `hardening.test.ts`, `chaos.proof-suite.ts`) runs inside vitest, so none can reach the CLI.
- `proof/support.ts:148` (child server) sets `AI_ADAPTER: 'none'` before `...env`; `verify.ts childEnv` now forces `none` unconditionally. Good.
- `harness.ts` change: `ai` is only spread when defined, so all existing `startE2E()` calls build exactly the same app as before. No existing suite altered.

## Findings

### F1 (should-fix) Undo/"byte-equal markdown" assertions are vacuous
`ai.e2e-suite.ts:225-226` (one-undo-step test), `:400-401` (steps + edit + Undo x2) and `:560` (demo path).
Each test ends with `waitForMarkdown(e2e, doc, m => m === <pre-AI markdown>)` / `lines(m).includes(<original line>)`. The stored markdown already equals the pre-AI state at that moment unless an autosave of the AI state happened to land in between. The whole accept, type, undo, undo sequence takes well under a second and `DEBOUNCE_MS` is 400 and is reset by every edit (`docSync.ts:74`), so on a fast run the AI state may never be saved at all. The poll then returns on its first iteration, and `expect(markdown).toBe(originalMarkdown)` proves nothing about undo restoring the document. Failure scenario: Undo restores the DOM (checked) but the editor's saved state differs, eg a stray empty list or a mark change that ProseMirror serialises differently; the suite stays green only if no save in between exposed it, and a regression that makes undo leave an `ol` in the stored doc after a save would still pass whenever the timing hides it. Also, `await saved(page)` (used elsewhere) would match a stale "Saved" badge.
Fix: add a barrier that makes the final wait meaningful. After Accept and before the first Ctrl+Z, `await waitForMarkdown(e2e, doc, m => m.includes('uno dos tres'))` (test at :199; `1. ` for the steps tests) so the AI state is stored; then undo; then the final `waitForMarkdown(... === original)` can only pass if the undo was saved. For the one-step undo test the barrier would sit after typing ` LAST`, which is fine because typing continues to persist.

### F2 (should-fix) The done-when line "AI_ADAPTER=none shows no AI UI" is tested only as "unset under vitest"
`:442-483`. The test deletes `AI_ADAPTER` and relies on the under-test default. That is the none path, but the literal done-when case (`AI_ADAPTER=none`, and the plan's "open the app without Claude installed", scenario 11) is not run. Failure scenario: a regression where `AI_ADAPTER=none` maps to something else, or where an adapter reporting `not_installed` leaves the AI button enabled, passes this suite.
Fix: boot a second server with `process.env.AI_ADAPTER = 'none'` (same try/finally) or `ai: null`, and add one case with `new FakeAiAdapter({ status: { available: false, reason: 'not_installed', provider: 'claude-cli' } })` asserting chip `data-state="not_installed"`, no `ai-button`, and that editing and saving still work. A real PDF export in that mode (scenario 11 says "exporting") is not covered anywhere; if the 90 s renderer cost is the reason, say so in the notes.

### F3 (should-fix) Scenario 10 (interrupted stream, partial text cannot be accepted) and the late result of scenario 6 are not in the browser suite
`FakeAiAdapter` can only reply whole, error, or hang (`ai-fake.ts:35`), and the stale test (`:229-254`) hangs forever, so no result ever arrives late. The assertion "nothing can be accepted" only shows the Accept button is absent in the stale card, not that a result arriving after the edit is dropped. Scenario 10 is unit-covered (`ai-http.test.ts:230`, `reviewController.test.ts:284`) but has no e2e. Failure scenario: a regression that applies a late `result` event to a stale review passes e2e (the fake never sends it).
Fix: add a `FakeReply` such as `{ text, then: 'hang' | 'close' }` or a `respond` that resolves after a delay (it can be async already: `respond` may return a Promise). A delayed reply released after the user typed gives "late result": release it, then assert no Accept and the document text unchanged. A reply that streams one chunk then ends without a `result` gives "interrupted": assert the `failed` card, no `ai-accept`, text unchanged. Minimal version without touching the fake: `respond` returns a Promise that the test resolves after typing.

### F4 (should-fix) README claim does not match the code
`README.md` ("The ordinary ... path is unchanged. `npm run verify` and the test suites inject the same recorded fake and never call a real agent."). `verify.ts` sets `AI_ADAPTER=none`, and most suites run with the default none adapter; only `ai.e2e-suite.ts` injects a `FakeAiAdapter`, and its main block uses a scripted `respond`, not the recorded fake (only the third block uses the default recorded one). Fix: "`npm run verify` and the test suites force AI off or inject a fake, and never call a real agent."

### F5 (should-fix) The README demo's "select the whole pasted paragraph" is not driven the way a user does it
Demo step 3, test `:547`. The test selects through `setBaseAndExtent` on the text node. A user will triple-click (or drag, or Shift+Arrow), which in Chrome can extend the focus into the next block; ProseMirror normalises triple-click to the textblock, but nothing in the suite checks that the documented gesture yields an eligible selection. Failure scenario: triple-click produces a selection the eligibility check calls "two blocks" and the README demo dead-ends with "Select text within one paragraph". Fix: in the demo test use `p.click({ clickCount: 3 })` (and, for the pasted paragraph that is last in the doc, also keep the DOM-selection helper for the other tests).

### F6 (nit) Fixed sleeps for negative assertions
`:193` (2500 ms), `:301`, `:322`, `:520`, `:581` (1500 to 2000 ms), `:470` (300 ms). Debounce is 400 ms, so 2.5 s is generous, and sleep-then-assert is the only way to prove "nothing was saved". The 300 ms one (`:470`) is different: it proves absence of a button after the status response, and React may not have rendered yet. Fix: wait for something that renders after the status (for example the toolbar, or `await page.waitForFunction(() => document.querySelector('[data-testid="ai-chip"]') === null)` is not enough either; better assert `data-testid="ai-button"` count 0 after `expect.poll` over 1 s, or rely on the status probe plus a `page.evaluate(() => new Promise(requestAnimationFrame))` x2).

### F7 (nit) Typing grouping on a loaded machine
`:215-222`. ` LAST` is five `keyboard.type` keystrokes; ProseMirror history groups typing within `newGroupDelay` (500 ms). A stall of over 500 ms between two keystrokes on a loaded Windows box splits the group, so the first Ctrl+Z removes only `T` and the test fails (loudly, not silently). Fix: type a single character (`' L'` still two) or assert by repeating Ctrl+Z until the text equals `...end.` with a bounded loop, then do the single final undo.

### F8 (nit) Coverage gaps against section 9, none blocking
- Scenario 3 "mixed" marks: only a link and a two-block selection are driven (`:404-439`); mixed marks are unit-covered only.
- Scenario 4 "Export": only the stored document is checked while staged (acknowledged in the notes).
- Scenario 5 "version count": there is no version-history API in this branch, so `rev` is the best available; fine.
- Scenario 7: the test checks that the run is aborted and no card remains, not that the newly mounted editor shows no decoration (`:267-269`). `openDoc` only changes the hash (`page.goto` to a hash URL does not reload), and `editor.waitFor` / `saved` return instantly on the still-mounted old editor, so the helper is not a barrier; the `until(fake.active === 0)` that follows is what makes the test valid, which is fine but fragile if the abort ever stops depending on the switch.
- Retry is not exercised (not in done-when).
- `watchErrors` only logs page errors (existing behaviour); the AI suite could fail on `pageerror`.

### F9 (nit) Default-off test claims more than it asserts
`:476-481` comment says Ctrl+J is "not swallowed"; the test only asserts that no menu opened. `defaultPrevented` is not checked. Also add an assertion that no request to `/api/ai/` other than `status` was made (`page.on('request')`), which is the real "no AI UI, no traffic" guarantee.

## Checked and fine

- Assertions read stored state, not just the DOM: Accept tests poll `e2e.getDoc` for the exact markdown line and re-check after reload; Discard, Cancel and staged tests compare `rev` and `markdown` to a baseline taken after the save settled; ineligible test asserts `fake.requests.length` unchanged.
- No `expect` inside callbacks that may never run; waits are Playwright `waitFor` with 20 s context timeouts or `until`, which throws on timeout (no silent timeouts). `afterEach` waits for `fake.active === 0` and fails otherwise.
- README env table matches `app.ts` (`AI_ADAPTER` values and unset behaviour, `AI_MAX_CONCURRENT` 1 to 4 default 2, `AI_MODEL`, `CLAUDE_BIN` at `ai-claude-cli.ts:118`); Ctrl+J is `Mod-j` (`suggestion.ts:111`, label in `AiMenu.tsx:130`); chip text "AI demo" and "Copy example paragraph" and the popover text match `AiChip.tsx`; the demo steps match the suite. "Only the selected text is sent" matches `AiRunRequestSchema` (`feature`, `selection`). The `AI_ADAPTER=fake` startup commands match `selectAi`.
- `verify.ts` BRIEF line is coherent with the suites it names.

## Verdict
Safe against reaching a real agent and the harness change is inert for existing suites, but three undo assertions are vacuous (F1) and the AI-off, interrupted/late-result and README accuracy points (F2 to F5) should be fixed before this part counts as proving the done-when.
