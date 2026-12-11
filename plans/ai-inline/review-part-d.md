# Review: part D (editor side of inline AI), 2026-12-12

Scope: `apps/web/src/editor/ai/*`, diffs to `Toolbar.tsx`, `Editor.tsx`, `extensions.ts`, `editor.css`. Read-only review; nothing was run. Author's results taken as given (`npx vitest run src/editor` 94 tests, tsc, build).

## Must-fix

### 1. must-fix: a tall review card pins itself to the viewport top, so Accept / Discard can become unreachable
`AiCard.tsx:62-65` (clamp) and `AiCard.tsx:117` (card has no `max-height` / overflow).
`place()` clamps `top` into `[scrollTop + 8, scrollTop + clientHeight - cardHeight - 8]`. When `cardHeight > clientHeight` the max is below the min, so `top = scrollTop + 8` on every call, and the scroll listener (`:82`) re-runs `place()` on every scroll. The card's top therefore follows the viewport, and its bottom edge (the Accept / Discard / Retry row) is always below the fold, however far the user scrolls. The card shows the full `state.original` and the full suggestion, with no height limit. Inline selections are allowed up to 12,000 characters; a selection of roughly 1,500 characters already makes Original + Suggestion taller than a 800 px viewport.
Failure scenario: select a long paragraph, Rewrite, wait for ready. The buttons are off-screen and keep running away when scrolled; Tab focus on Accept scrolls the container, the scroll handler re-pins the card, the button leaves the viewport again. Esc still discards, but there is no way to accept with the mouse.
Fix: give the card body a bounded, scrollable region (`max-height: min(60vh, ...)`, `overflow-y: auto` on the Original / Suggestion blocks, buttons outside the scroller), or put the action row first. Also clamp so that `card.offsetHeight` is never taller than `clientHeight - 2 * MARGIN`. Add a test or a manual check with a 12k selection.

## Should-fix

### 2. should-fix: not_logged_in / not_installed / unavailable run errors do not refresh the AI chip (not wired)
`useAiReview.ts:186-195` (error branch of `finish`); no use of `refreshAiStatusInStore` anywhere under `editor/ai/` (grep: it is only exported from `apps/web/src/ai/index.ts` and used in tests).
Failure scenario: Claude signs out mid-session. A run ends with `not_logged_in`; the card says "Sign in to Claude to continue." but the chip stays green and the AI button stays in the toolbar (the client store still says `ready`), and there is no refresh until reload or until the user opens the popover (the ready popover has no Check again). Same for `not_installed`, which falls to the generic "AI could not finish. Try again." with a Retry that cannot succeed. The HTTP 503 mapping `unavailable` (server cache says unavailable) has the same problem: the client keeps offering AI. This was recommended in review-part-c item 4.
Fix: in `finish`, for codes `not_logged_in`, `not_installed` and `unavailable`, call `void refreshAiStatusInStore()` (it never rejects). Give `not_installed` / `unavailable` their own message and set `canRetry: false` for them (add to `NO_RETRY`), since the chip, not Retry, is the way forward.

### 3. should-fix: the stale one-shot is wiped by any appended transaction, so a document change can go unreported by the plugin
`suggestion.ts:60-67` (`applySuggestion` resets `stale` on the next transaction with no meta) and `suggestion.ts:83-89` (the plugin view only sees `prevState` and the final state).
`EditorState.applyTransaction` runs every plugin's `apply` for each appended transaction, but `view.update(view, prevState)` runs once with the final state. If a document-changing transaction is followed in the same dispatch by any plugin-appended transaction, the second one finds `value.stale` set and returns `EMPTY`, so `after.stale` is null and `onStale` never fires. This editor has such a plugin: `@tiptap/extension-link` autolink (`appendTransaction`, `node_modules/@tiptap/extension-link/dist/index.js:55`) appends a mark step whenever the user types a space after a URL-like word; prosemirror-tables `fixTables` can too.
Failure scenario: a suggestion is staged (or a run is streaming); the user types `example.com ` elsewhere. The range is cleared (highlight vanishes) but the run is not aborted and the card still shows an enabled Accept. Safety holds only because of the identity checks in `finish` (`:196`) and `accept` (`:252`): clicking Accept then reports stale, and a streaming run is not cancelled until its result arrives (wasted run, and the message appears late). The plan says any document change aborts the run immediately.
Fix: make `stale` sticky (keep it until the next `set` / `clear` / `accept`, do not clear it on unrelated transactions); `view.update` already compares `after.stale !== before.stale`, so it fires once. Alternatively derive staleness in `view.update` from `prevState.doc !== view.state.doc && before.range && !after.range`. Update the "exactly once" test in `history.test.ts:70` and add one with an appended transaction (a test plugin whose `appendTransaction` adds a mark).

### 4. should-fix: after Retry the focused button unmounts, focus falls to `<body>`, and Esc stops working
`useAiReview.ts:266-276` (`retry` does not refocus), `Editor.tsx:119-133` (Esc is a keydown-capture on the scroll container, so it only fires when focus is inside it).
Failure scenario: a run ends `failed` or `ready`; the user clicks or keyboard-activates Retry. The card swaps to the `running` body, the Retry button is removed, and focus moves to `<body>`. Esc now does nothing (target is outside the scroll container), so "Esc cancels an active generation" fails; a keyboard user is also dropped at the top of the page's tab order. The same applies when focus is in the toolbar (Tab to the AI button, Esc).
Fix: call `editor.view.focus()` at the end of `launch` when it was started from the card (or focus the Cancel button), and/or register the Esc handler on `document` (capture) while `phase !== 'idle'`.

### 5. should-fix: Accept can pick up an autolink from the appended Link transaction, so the result differs from the preview and the dispatch is not one transaction
`replacement.ts:202-213` (`buildReplacementTransaction` does not set `preventAutolink`).
Link's autolink looks at the changed range of every doc-changing dispatch. Inline: select `see the docs ` (with the trailing space), Rewrite returns `visit docs.example.com`; the range ends in whitespace, autolink finds the last word and appends an `addMark(link)` transaction. Steps: the changed range spans several textblocks, so the `nodesInChangedRanges.length > 1` branch runs with no whitespace requirement and links the last word of the first step (`Go to portal.example.com.`). The preview shows plain text, the document gets a link mark the agent effectively chose, and the dispatch contains an appended doc-changing transaction. (prosemirror-history joins the appended step into the AI group, so one Ctrl+Z still reverts it; checked in `prosemirror-history/dist/index.js:266-285`.)
Fix: `tr.setMeta('preventAutolink', true)` in `buildReplacementTransaction` (the Link plugin honours it, `extension-link/dist/index.js:63-68`). Add a test using the real Link extension's plugin.

### 6. should-fix: a test that claims to prove autolink rejection is vacuous
`replacement.test.ts:219-227`. `expect('kind' in result || 'invalid' in result).toBe(true)` is true for every result the function can return, and the `if ('steps' in result)` branch only checks the input echo. If the check regressed and accepted a step that parses back as a link, the test still passes. GFM literal autolinks are enabled (`packages/markdown/src/parse.ts` uses remark-gfm).
Fix: assert `{ invalid: MSG_UNSAFE }` for `https://example.com` (and `www.example.com`), and a positive case for plain text that stays plain.

### 7. should-fix: no automated test covers the run lifecycle, which carries acceptance scenarios 6, 7 and 10
`useAiReview.ts` has no test (no jsdom). Untested: late result after a doc change is dropped; `retire` aborts the controller; unmount / editor change aborts and clears; Retry after stale; the plugin view's `onStale` callback (`suggestion.ts:83-89`) is never executed by any test (`history.test.ts` only reads plugin state); `accept()` with a changed doc. The e2e part may cover some, but nothing at this level fails if `session.current?.runId !== runId` guards regress. Cheapest fix: extract the session transitions (start, finish, stale, accept, retire) into a plain function/class taking an `{ getDoc, dispatch, runAi }` port and test it in Node with a fake editor and a controllable `runAi` promise; plus one test that builds a real `Editor` plugin set (Link, tables, history) and asserts `onStale` fires for typing next to a URL (item 3).

## Nits

### 8. nit: `accept()` drops the session before applying, so a throw leaves a stuck highlight
`useAiReview.ts:256-258`. `session.current = null` runs before `applyReplacement`. If `replaceWith` / `setSelection` throws (should not after validation), the state stays `ready`, Accept silently does nothing (`!current`), and Discard calls `retire(true)` with no session so the `clear` meta is never dispatched (`:129`): the range highlight stays until the next document change. Wrap in try/catch, set `failed` with `MSG_UNSAFE`, and clear the decoration unconditionally in `dismiss`.

### 9. nit: inline round-trip check ignores marks, so it is weaker than the steps check
`replacement.ts:81-86`. `blockRoundTripsAs` only requires the same block type and `textContent.includes(answer)`. An answer such as `see https://example.com now` passes, is inserted as plain text, serialises as a bare URL, and becomes a link mark on the next load (GFM literal autolink). Compare the round-tripped block's text with its marks to the proposed block (`only.eq(block)` ignoring attrs, or require that no node in `only` carries a mark outside `captured.marks`).

### 10. nit: disabled menu items are not keyboard-focusable, so the reason cannot be reached
`AiMenu.tsx:153-166`. Native `disabled` buttons are skipped by Tab/arrow navigation, so `aria-description` is never read to a keyboard or screen-reader user (only the visible text under the label is, if they browse). Use `aria-disabled="true"` with `onClick` guarded (`run` already checks the reason) and keep them in the arrow-key list. The top-level AI button is also never disabled; the plan says "Disable it with an accessible explanation", which the items satisfy only visually.

### 11. nit: `focusFirst` flag can stay set and steal focus on a later mouse open
`AiMenu.tsx:57-62`. If Ctrl+J runs while the menu is already open (opened by mouse, focus in the editor), `open` does not change so the effect at `:72` does not consume `focusFirst`; the next mouse open then moves focus into the menu. Reset the flag in `close` / when `open` becomes false.

### 12. nit: structure-marker rejection also blocks legitimate text
`replacement.ts:36,56`. `#`, `>` and `\d+[.)]` at the start are rejected even without a following space (`#1 priority`, `>50% faster`, `2024. Revenue grew`) unless the original began the same way. The round-trip check already catches real block conversions; tighten to `#{1,6}\s`, `>\s`.

### 13. nit: invisible/bidi characters are accepted
`replacement.ts:33`. `CONTROL` covers C0/C1 and U+2028/2029 only; U+200B-200F, U+202A-202E, U+2066-2069 and U+FEFF pass, so a suggestion can hide reordered or invisible text from the review card. Reject them in inline answers and steps.

### 14. nit: synchronous double round-trip of up to 200k of content on the main thread
`replacement.ts:41,113-119,128-130`. Two whole-document markdown print+parse passes at result time (`WHOLE_DOC_LIMIT` is `doc.content.size`, not characters). Fine for normal docs; a near-limit document may jank for a few hundred ms. Lower the limit or always use the window when the document is large.

### 15. nit: card anchor and notice are not tidied
`AiCard.tsx:57-60` places a `stale` card at the old, unmapped `anchorTo` of the new document (it can land somewhere unrelated). A `notice` stays after the user fixes the selection (it only clears on a document edit, `useAiReview.ts:283-290`). `useAiReview` state lives in `Editor`, so every streamed delta re-renders the whole editor shell and the card does a layout read per token (`AiCard.tsx:73-75`); batch deltas with `requestAnimationFrame` if it shows up.

### 16. nit: history tests depend on wall-clock grouping
`history.test.ts` relies on `Date.now()` gaps staying under `newGroupDelay` (500 ms). The control tests would flag a slow machine rather than let a regression through, but set `tr.setTime()` explicitly to make intent clear.

## Checked and found correct

- Apply path: the only dispatch of a document change is `applyReplacement`; it re-checks `view.state.doc !== captured.doc` immediately before dispatching, and `accept()` checks it too. `prepareReplacement` also refuses on `state.doc !== captured.doc` (`replacement.ts:188`). Late results are dropped by `session.current?.runId !== runId || controller.signal.aborted` (`useAiReview.ts:170`) and by the doc-identity check in `finish`.
- History: `closeHistory` from `@tiptap/pm/history` is the same module instance as the one `UndoRedo` uses (single hoisted `prosemirror-history`, `@tiptap/extensions` imports `history` from `@tiptap/pm/history`). `closeHistory` on an empty transaction resets `prevTime` before the zero-step early return (`prosemirror-history/dist/index.js:264-272`), so the second dispatch isolates later typing; the control tests demonstrate both halves.
- Accept meta: the transaction carries `{type:'accept'}`, so the plugin clears its range without reporting stale; the second (empty) dispatch does not touch it.
- Lifecycle: no AbortController leak (`retire` aborts, `runAi` removes its listener in `finally`, the controller is nulled after the terminal outcome); cleanup effect aborts, unsubscribes and clears the decoration only when `!editor.isDestroyed`, guarded by try/catch; every late callback is gated on `session.current`. Document switch / reload remounts `Editor` via the `key` in `App.tsx:104`, so state cannot leak to a new editor. React `setState` after unmount cannot happen from a retired run.
- Upload placeholders are meta-only transactions (`imageInsert.ts:117,128,134`), so they do not clear or stale the AI range; the final image insertion is a real change and correctly stales it.
- Selection eligibility: `TextSelection` only (node, all, cell and gap selections refused), one parent, paragraph/heading, allow-listed ancestors (tables and unknown containers refused), any non-text child in the selected span (inline image, hard break, raw) refused, uniform bold/italic/strike, whitespace-only and over-cap refused; multi-block and block-boundary-crossing selections refused because `$from.sameParent($to)` fails. Steps requires depth 1, a paragraph, exact full content, no marks, no ordered-list neighbour.
- Output: model text is only ever rendered as React text children, `title` / `aria-description` strings are the static eligibility messages, nodes are built from the installed schema with `schema.text` (no parsing), the request body carries only `{feature, selection}`. Decoration is `Decoration.inline` in plugin state only; it never reaches `getJSON()`, clipboard serialisation or the emitter.
- Keyboard: Ctrl+J is only swallowed when `AiMenu` is mounted (AI available); menu Esc stops propagation in document capture so it does not also discard a staged suggestion; Enter in the card is ignored when the target is a button and during IME composition; Accept / Discard / Close / Cancel restore editor focus. AI menu and Ctrl+J are absent when `status.available` is false or provider `none` (`Editor.tsx:114`).
- Card positioning reads layout only in `useLayoutEffect` / listeners, never during render.
- The live region is always mounted, polite, and never carries streamed tokens.

## Verdict
Do not merge as is: fix item 1 (unreachable Accept on long suggestions); items 2-7 (chip refresh not wired, lost stale notification with appended transactions, focus loss after Retry, autolink on Accept, vacuous test and missing lifecycle tests) should land in the same pass.
