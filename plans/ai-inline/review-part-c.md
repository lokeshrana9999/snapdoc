# Review: part C (web AI client, status store, chip, TopBar)

Scope: `apps/web/src/ai/{aiClient,useAiStatus,AiChip,index}.ts(x)`, their three test files, and the `TopBar.tsx` diff. Read-only review; no tests were run (author's result taken: 51 tests green, web tsc clean). Checked against `packages/contracts/src/ai.ts`, `plans/ai-inline-plan.md` sections 1, 2, 6, 8, 9, and the server route `apps/server/src/routes/ai.ts` and guard for wire behaviour.

Result: no must-fix. The core transport contract (never throws, abort to `canceled`, EOF to `interrupted`, bad frame to `bad_output`, split UTF-8, reader released, listener removed) is correct on every path I traced. No untrusted text reaches HTML (no `innerHTML` or `dangerouslySetInnerHTML` anywhere in the part; `status.label`, `version`, `example` are React text nodes). Copy example only calls `navigator.clipboard.writeText`. The findings below are should-fix and nit.

## Findings

### 1. should-fix: status chip state is conveyed by dot colour alone, and the accessible name hides it
`AiChip.tsx:30-31, 38-44, 226` (and `:27`)
`TONE_STYLE.ready` and `TONE_STYLE.warn` are identical, both chips read "AI", and the only visible difference is a green versus amber dot that is `aria-hidden`. The button's `aria-label` is `AI status: AI` for both. Failure scenario: a colour-blind user, or a screen-reader user, cannot tell "ready" from "signed out" without opening the popover (WCAG 1.4.1 use of colour, 4.1.2 name/state). The chip is the only signal that setup is needed.
Fix: put the state in the name (`AI status: ready`, `AI status: sign-in needed`, `AI status: demo`, `AI status: unavailable`) via a `name` field on `ChipView`, and make signed-out visibly different in text or shape (for example label `AI · sign in`, or a different border style), not only colour.

### 2. should-fix: Escape handler is document-wide: steals focus and is not isolated from other Escape handlers
`AiChip.tsx:189-206` (`onKey`)
While the popover is open, any Escape anywhere on the page closes it, moves focus to the chip button, and the event keeps propagating. Failure scenarios: (a) the AI review card (part A, plan section 1 keyboard behaviour: Escape discards or cancels) or any other dialog also receives that Escape, so one keypress closes the popover and cancels an unrelated run or card; (b) if focus is in the editor, Escape yanks focus out of the document to the chip button and the next keystrokes go nowhere.
Fix: attach `onKeyDown` to the wrapper `div` (fires only when focus is inside the chip or popover), call `e.stopPropagation()` there, and keep the outside `pointerdown` listener for the mouse. Or, if a document listener is kept, restore focus only when `wrapper.contains(document.activeElement)` and skip when `e.defaultPrevented`.

### 3. should-fix: no client timeout on the status requests, so "checking" or "Checking…" can hang forever
`aiClient.ts:46-53`, `useAiStatus.ts:27-36`
`getAiStatus` and `refreshAiStatus` have no `AbortSignal`. A fetch that never settles (server stuck, proxy holding the socket) leaves `status === null` for the life of the tab (chip stuck at muted "AI", popover "Checking…" with no Retry) or `refreshing === true` forever (the Check again button stays disabled). Rendering is not blocked, so this is not a startup blocker, but the user is trapped without a retry path.
Fix: `signal: AbortSignal.timeout(20_000)` (server probes cap at about 10 s) on both calls; an aborted request is already mapped to `probe_failed` by `load`'s catch, which then shows Retry. Add a test with a never-settling fetch and fake timers.

### 4. should-fix: other parts cannot refresh the chip, so it can stay green after a live auth failure
`index.ts:3`, `useAiStatus.ts:46`
The barrel exports `useAiStatus` and the test helper but not `refreshAiStatusInStore` or `aiStatusStore`. Failure scenario: session signs out mid-use, a run ends with `not_logged_in` or `not_installed`, the server clears its cached ready (plan section 5), but the client store still says `ready`, so the chip stays green and the toolbar keeps offering AI until a page reload or until the user opens the popover (and there is no Check again button in the ready popover). `useAiStatus().refresh` exists, but only components that call the hook can use it, and nothing in the run path (part A) is told to.
Fix: export `refreshAiStatusInStore` (or a small `invalidateAiStatus()`) from the barrel and note in the part A brief that the review card calls it on `not_logged_in` and `not_installed` outcomes. Also consider a "Check again" in the ready popover.

### 5. should-fix (low): abort while reading a pre-stream error body is reported as the HTTP code, not `canceled`
`aiClient.ts:69-79, 128`
`preStreamError` swallows every `res.json()` failure, including the AbortError thrown when the caller aborts mid-body, then returns `{code:'busy'|'unavailable'|...}`. The stated rule is that abort always yields `canceled`. Window is small (error body is tiny), but the consumer (Cancel clicked just as a 429 lands) would show "AI is busy" for a run the user cancelled.
Fix: after `await preStreamError(res)` (or inside it after the try/catch), `if (signal.aborted) return canceled();`. Add a test with an error `Response` whose body stream rejects on abort.

### 6. nit: a failed refresh turns a healthy `ready` into `probe_failed` ("AI off")
`useAiStatus.ts:30-35, 46-50`
Any rejected refresh (offline blip, one 403) replaces the last good status with `PROBE_FAILED`. The user clicking "Check again" on a signed-out chip while the network flaps loses the sign-in hint, which is acceptable, but the same path from a `ready` state (only reachable via another part calling refresh, see 4) would disable AI for a transient error. Consider keeping the previous status and surfacing a separate `refreshError` flag when a refresh (not the first probe) fails. Low priority; current behaviour matches "failed probe becomes probe_failed" in the brief.

### 7. nit: popover is `role="dialog"` + `aria-haspopup="dialog"` but focus is never moved in or contained, and it stays open when focus leaves
`AiChip.tsx:223-245`
Opening leaves focus on the chip; a screen-reader user hears nothing about the new content. Tabbing past the last control leaves the popover open and floating over the editor. Either treat it as a disclosure (drop `role=dialog`/`aria-haspopup`, keep `aria-expanded`, keep `aria-controls`) or move focus to the first control on open and close on focus-out (`onBlur` with `relatedTarget` outside the wrapper).
Related nit: the "Check again" button is `disabled` while refreshing, which drops keyboard focus to `<body>`; when the refresh turns the status to `ready` the button disappears and focus is lost again. Use `aria-disabled` and a polite live region (`role="status"`) for "Checking…", "Copied", and the resulting state.

### 8. nit: no check that a 200 response is actually an event stream
`aiClient.ts:128-131`
A 200 `text/html` (SPA fallback if the proxy or route is missing, an old server) is read to EOF and reported as `interrupted` ("The response was interrupted. Try again."), which sends the user into a retry loop for a deploy problem. Check `res.headers.get('content-type')?.startsWith('text/event-stream')`; otherwise return `unavailable` (or `http_error`).

### 9. nit: unbounded reassembly buffer
`aiClient.ts:133-146`
`buffer` grows until a blank line arrives. The server caps output at 24 000 chars and the origin is local, so this is theoretical; a hard cap (say 256 KiB, then `bad_output`) is a one-liner and removes the question.

### 10. nit: chip flashes for opted-out installs
`AiChip.tsx:23`, `useAiStatus.ts`
With `AI_ADAPTER=none` the chip renders muted "AI" until the first `/api/ai/status` response, then disappears (plan: "No ... status chip"). It is the plan's own "Checking" row, so this is consistent, but a short render delay (about 300 ms) before showing the checking state would avoid a flash and a layout shift in the top bar for opted-out installs.

## Tests: what they do and do not cover

- `aiClient.test.ts` is good: byte-by-byte and arbitrary-size splitting (including multibyte), CRLF and comment frames, EOF, truncated frame, mid-stream body error, every status mapping with and without an API-error body, four abort timings, throwing listener. I verified the reader-released assertions are meaningful (the source `cancel` spy fires because the stream still has queued chunks or is open).
- Gaps: (a) the comment "Frames arriving after the abort are not delivered" is not tested, since no frame is pushed after `ac.abort()` (`aiClient.test.ts:245-246`); (b) no test for abort during the error-body read (finding 5); (c) no non-SSE 200 (finding 8); (d) no hung-status timeout (finding 3).
- `useAiStatus.test.ts` is sound (single probe, never blocks, stale-write guard, failure mapping). It does not test the hook itself (effect plus StrictMode double effect). The `started` guard covers it by inspection.
- `AiChip.test.tsx` tests only the pure `chipView` mapping and static markup of `PopoverBody`. Nothing exercises the component: `aria-expanded` toggling, Escape closing and returning focus, outside-click closing, closing when the status flips to `disabled`, the Copy button's success and "Copy failed" paths, or "renders nothing" at the component level. The web package has no jsdom or testing-library, so these belong in the planned `ai.e2e` (plan section 9) or need a small DOM test setup; they are currently unverified, as the author's notes say. Specific over-claim: the test named "demo shows the example, the copy button and the how-to, never a document edit control" (`AiChip.test.tsx:45`) asserts only positive strings and never asserts the absence of anything; rename it or assert there is no button other than copy. "Copy example never edits the document" is true by reading the code (only `navigator.clipboard.writeText`), not by test.

## Verified clean (no finding)

- Abort versus read: `stop` cancels the reader so a pending `read()` settles; `signal.aborted` is checked before `chunk.done`, so abort is never misread as EOF; abort before fetch, during fetch, between response and read, and after finish all behave.
- `finally` removes the abort listener and cancels the reader (rejections swallowed); no leak on any return path. Early `return canceled()` at line 103 is before the listener is added.
- Terminal handling: first `result` or `error` returns immediately; later frames in the same chunk are ignored; `onEvent` throwing is swallowed; `model` omitted when absent (matters for `exactOptionalPropertyTypes`).
- Store: sequence counter makes the newest request win; `started` guard gives one probe under StrictMode; failure never rejects.
- Contract and wire: header `x-snapdoc-ai: 1` and `Content-Type` sent; refresh POST has the header; `Cache-Control: no-store` on the status GET; server returns the cached status when refresh is called within 5 s (no 429), so the client's "any error becomes probe_failed" is not triggered by rapid clicks. Vite dev proxy: the server guard explicitly allows port 5173, and the Origin matches.
- TopBar: `<AiChip />` inside a `flex` header with `shrink-0`; no `overflow` on the header, so the absolute popover is not clipped. Only `App.tsx` renders `TopBar`; the server default under tests is `none`, so existing e2e headers lose the chip after the first response.

## Verdict

Ship after the should-fix items 1, 2, 3 and 4 (small, local changes); 5 is a one-line fix to take at the same time; the rest can follow. Fix first for those four, though none is a correctness break of the wire contract.
