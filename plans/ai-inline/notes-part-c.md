# Part C notes: web AI client and status chip

Files: `apps/web/src/ai/{aiClient,useAiStatus,AiChip,index}.ts(x)`, tests `aiClient.test.ts`, `useAiStatus.test.ts`, `AiChip.test.tsx`; one-line integration in `apps/web/src/shell/TopBar.tsx` (`<AiChip />` between `children` and `SaveIndicator`; App.tsx untouched).

## aiClient
- `runAi` never throws. Order of precedence for an outcome: abort -> `canceled`; non-2xx -> mapped code + server `message`; frame that fails JSON/zod -> `bad_output`; terminal event; EOF or read error -> `interrupted`.
- Abort is handled twice: the signal goes to `fetch`, and an abort listener cancels the reader so a pending `read()` settles even when the body is not tied to the signal (test stubs). After every read the loop checks `signal.aborted` first, so an abort is never reported as EOF.
- Framing: split on `\r?\n\r?\n`, `data:` lines joined with `\n`, frames with no `data:` (comments, heartbeats) skipped. A trailing frame without its blank line is never parsed (EOF -> `interrupted`).
- After the first terminal event the reader is cancelled and later frames are never delivered. A throwing `onEvent` is swallowed so it cannot lose the outcome.
- `getAiStatus` (GET) and `refreshAiStatus` (POST with `x-snapdoc-ai: 1`) validate with `AiStatusSchema` and throw `ApiError` on non-2xx.

## useAiStatus
- Vanilla zustand store `aiStatusStore` (state `{status, refreshing}`), module level. `ensureAiStatus()` probes once; the hook calls it in an effect. Newest request wins (sequence counter), so a slow first probe cannot overwrite a refresh. Failures become `{available:false, reason:'probe_failed', provider:'claude-cli'}`.
- Hook returns `{ status, refresh, refreshing }` (`refreshing` is an extra field beyond the agreed shape; the chip uses it to disable Check again).
- Test helper: `__setAiStatusForTests(status | null)`; a status marks the store started (no probe), `null` resets it.

## AiChip
- `chipView(status)` pure mapping (exported for tests); `PopoverBody` exported for static-markup tests (zustand's server snapshot ignores setState, so the full chip cannot be static-rendered).
- Chip returns null for `provider === 'none'` or reason `disabled`. Popover: `role="dialog"`, `aria-label="AI status"`, closes on Escape (focus returns to the button) and on outside `pointerdown`.
- Demo "Copy example paragraph" only writes to the clipboard; it never touches the document. Clipboard failure shows "Copy failed".
- Test ids: `ai-chip`, `ai-chip-popover`, plus `ai-chip-example`, `ai-chip-copy-example`, `ai-chip-copy-command`, `ai-chip-refresh`. The chip also carries `data-state` = status reason or `checking`.

## Deviations / open points
- Not verified in a real browser (no e2e for the chip here; the e2e suite belongs to later work).
- "Sign in" button is the copy-command fallback only, as briefed.

## Review fixes (review-part-c.md items 1-5)
1. Chip: visible label for not_logged_in is "AI · sign in"; aria-label is "AI status: <name>" (checking, ready, demo, sign-in needed, not installed, unavailable), each distinct.
2. Escape handled by `onKeyDown` on the chip wrapper only (stopPropagation, focus back to the chip); no document keydown listener. Outside click still uses a document `pointerdown` listener.
3. Status GET and refresh use `AbortSignal.timeout(20_000)`; a hung request rejects and the store maps it to probe_failed.
4. `refreshAiStatusInStore` exported from `index.ts`.
5. `runAi` returns canceled if the signal aborted while a pre-stream error body was read.
Tests added: hung status calls (both), abort during error body, chip name/label distinctness.
