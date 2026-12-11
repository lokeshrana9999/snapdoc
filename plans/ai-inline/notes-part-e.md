# Part E notes: browser e2e for inline AI and the README demo (2026-12-12)

Files: new `apps/server/test/e2e/ai.e2e-suite.ts`; `apps/server/test/e2e/harness.ts` (optional `startE2E({ ai })`, passed to `buildApp`; every existing call is unchanged); `README.md` (section "Inline AI (optional)", before "Tests"); `scripts/verify.ts` (one BRIEF line, suites `unit`, `e2e`).

## Suite layout (15 tests, three servers, about 45 s)

1. Scripted fake (`FakeAiAdapter` with a `respond` keyed on feature + selection, `hang` switched by a flag): rewrite mid-sentence (Ctrl+J route, Original/Suggestion, Accept, DOM + markdown + reload), fix grammar on bold, Shorten then Discard (rev and markdown unchanged after 2.5 s), one-step undo, stale run (typing aborts, `The document changed`, no Accept, `fake.active` back to 0), document switch mid-run, Cancel and Esc, staged suggestion leaves the stored doc untouched, Turn into steps (preview `ol` with 5 `li`, Accept, markdown `1. ...` to `5. ...`, reload), steps + edit + Undo x2 (markdown byte-equal to the pre-AI paragraph state), ineligible selections (link, two blocks, collapsed) with every item disabled and `fake.requests.length` unchanged.
2. Default server (no `ai`, `AI_ADAPTER` removed from `process.env` around boot): no `ai-chip`, `ai-button` or `ai-card`, `/api/ai/status` is `provider: none`, Ctrl+J opens nothing, typing still saves.
3. Default `new FakeAiAdapter()`: chip `data-state=demo`, popover shows the example, Copy puts exactly `DEMO_EXAMPLE` on the clipboard and the document is untouched; the README demo path end to end (copy, paste, select, Turn into steps, Accept, Ctrl+Z restores the paragraph); non-example selection gives the demo-unmatched message, no Retry, no edit.

## How the tests drive the editor

- Each test appends its own paragraph at the end of a seed doc (one Enter after a paragraph, two after a list), so it owns the text. Selection is set with `Selection.setBaseAndExtent` on the paragraph's text nodes after focusing the editor; ProseMirror reads it back on `selectionchange`. The menu item click auto-waits until the item is enabled, so there is no race with that read.
- The accept leaves an inline replacement selected, so the undo test presses End before typing.
- Hang tests reset the flag in `afterEach` and wait for `fake.active === 0`, so no run leaks into the next test.
- Clipboard: the demo tests grant `clipboard-read`/`clipboard-write` to the context for the server origin.
- Not covered (by design): a real PDF export while a suggestion is staged (a staged suggestion is a decoration, never in the doc, so the stored markdown and `rev` equal the original while staged; the test asserts exactly that. Starting the real renderer would add up to 90 s).

## Runs (all from `apps/server`, e2e config, base `cec186b` plus uncommitted review fixes)

- `npx vitest run --config vitest.e2e.config.ts test/e2e/ai.e2e-suite.ts`: green 4 times (15 passed, 0 failed, 0 skipped, 40-44 s). Logs: `%LOCALAPPDATA%\Temp\ai-e2e-run1.log`, `ai-e2e-final1.log`, `ai-e2e-final2.log`.
- Full e2e `npx vitest run --config vitest.e2e.config.ts --reporter=verbose`: exit 0, 4 files, 21 passed, 0 failed, 0 skipped, 72.7 s. Log: `%LOCALAPPDATA%\Temp\ai-e2e-full-final.log` (driver script retries on "web build is stale" / parse errors because reviewers were editing product files during the runs).

## Product bugs found

None in behaviour: every acceptance scenario in the suite passes on the built app. One tooling hazard, seen twice while reviewers edited (both already fixed by the time of the green runs): a tool round trip turned ` ` / ` ` escapes in regex literals into RAW U+2028 / U+2029 characters, which makes the file unparseable ("Unterminated regular expression", vite:oxc) and takes every server test and e2e down.

- `apps/server/src/adapters/ai-claude-cli.ts` line 78, `.replace(/ /g, ...)` (04:45).
- `apps/server/src/services/ai-prompts.ts` line 77, `BAD_CONTROL` and line 79 `LIST_MARKER` character classes (04:49).

Check before merging: `grep -rP '\x{2028}|\x{2029}' apps packages --include=*.ts --include=*.tsx` (or the byte pattern `\xe2\x80\xa8`) must print nothing. Another hazard: the harness refuses a web build older than any file in `apps/web/src`, so rebuild right before running if product files are still changing.

## Review fixes (review-part-e.md), HEAD f848a52 plus these uncommitted edits

- F1: every undo sequence now has storage barriers. The AI result (and the typing after it) is waited for in the stored markdown before Ctrl+Z; each undo is then waited for in the stored markdown (`... end.`, `2. Enable single sign-on.`), and the last one must equal the pre-AI markdown. Same in the steps test and the demo path.
- F2: "switched off" is now `describe.each` over three servers: default (no `ai`, no `AI_ADAPTER`), `AI_ADAPTER=none` (env set only while the app is built), and an injected `NoneAiAdapter`. New describe for scenario 11: `FakeAiAdapter({ status: { available: false, reason: 'not_installed', provider: 'claude-cli' } })` -> chip `data-state=not_installed`, text "AI off", popover with install help, no `ai-button`, Ctrl+J not prevented, editing saves, no AI request but the status GET, `fake.requests` empty. A real PDF export is not run in that mode (renderer costs up to 90 s; export has its own suite and does not touch AI code).
- F3: `respond()` can now hold a reply (`late` mode, released by the test after the edit): the card goes stale, the released reply is dropped, no Accept, the document and stored markdown never receive the text. Interrupted: the fake cannot end a stream after a chunk without a terminal event, so the test uses the `{ error: 'interrupted' }` reply: failed card with "The response was interrupted. Try again.", Retry but no Accept, document untouched. The partial-chunk-then-close case stays covered by `ai-http.test.ts` and `reviewController.test.ts`. Note the late reply is also aborted server-side when the client aborts, so this proves the end-to-end drop, not the client-side guard alone.
- F4: README now says verify forces `AI_ADAPTER=none` and only the AI browser suite injects a fake.
- F5: the demo test selects the pasted paragraph with `click({ clickCount: 3 })` and waits for Turn into steps to be enabled before using it (the other tests keep the DOM-selection helper).
- F6: the 300 ms sleep is gone: wait for the status response to finish, then two animation frames. Also all off-state tests record `/api/ai/` requests and assert only `GET /api/ai/status` was made (F9) and that Ctrl+J's keydown was not default-prevented.
- F7: ` LAST` and ` (edited)` are typed with `keyboard.insertText` (one input event, one undo group).
- Not done (nits F8): mixed-mark selection in the browser, retry, failing on `pageerror`.

Runs: AI suite `npx vitest run --config vitest.e2e.config.ts test/e2e/ai.e2e-suite.ts --reporter=verbose` twice, exit 0, 20 passed / 0 failed / 0 skipped (57 s each), logs `ai-e2e-r2-1.log`, `ai-e2e-r2-2.log`; full e2e same command without the file: exit 0, 4 files, 26 passed / 0 failed / 0 skipped (87 s), log `ai-e2e-r2-full.log` (all under `%LOCALAPPDATA%\Temp`). `npm run typecheck` in `apps/server` clean.
