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
