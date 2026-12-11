# Part D notes: editor side of inline AI (2026-12-12)

Files: `apps/web/src/editor/ai/{selection,replacement,suggestion,useAiReview}.ts`, `AiMenu.tsx`, `AiCard.tsx`, `testing.ts` (test helpers only), tests `selection|replacement|history.test.ts`. Edited: `Toolbar.tsx`, `Editor.tsx`, `extensions.ts`, `editor.css`.

## History: how it is installed and how the AI step is isolated

- `StarterKit` (via `packages/markdown/src/extensions.ts`) includes Tiptap 3 `UndoRedo` from `@tiptap/extensions`. Its plugin is `history()` imported from `@tiptap/pm/history`; `prosemirror-history` 1.5.3 is a single hoisted copy, so `closeHistory` imported from `@tiptap/pm/history` acts on the very plugin the editor runs (no second instance). `newGroupDelay` is the default 500 ms.
- prosemirror-history rule: `closeHistory(tr)` sets a meta that makes the plugin reset `prevTime` to 0 *before* it processes that transaction, so that transaction starts a new group. It also applies to a transaction with zero steps: the early `steps.length == 0` return happens after the reset, so an empty transaction closes the group for whatever comes next.
- So the accept is two dispatches: (1) the one replacement transaction wrapped in `closeHistory` (earlier typing cannot merge into it); (2) an empty `closeHistory(tr).setMeta('addToHistory', false)` (typing right after, adjacent and inside 500 ms, cannot merge into it). Both halves are proven with control tests in `history.test.ts` (without either one, the neighbouring typing joins the AI undo step).
- Verified in a real browser (built web app, `AI_ADAPTER=fake`): Turn into steps -> Accept -> type -> Ctrl+Z (only the typing goes) -> Ctrl+Z (the original paragraph is back).

## Schema and codec facts

- `orderedList.create(null, items)` gives attrs `{ spread:false, marker:null, start:1, type:null }`; `listItem` gets `{ spread:false, checked:null }`. After a markdown round trip the list comes back with `marker: '.'`. Same markdown bytes either way, so the structural check ignores attrs and compares text/structure.
- `pmToMarkdown` of the new list gives a tight `1. a\n2. b\n3. c` block. Neighbouring blocks are byte-identical.
- Adjacent ordered lists merge in markdown, hence the "previous/next sibling is an ordered list" rejection for steps. Bullet-list and table neighbours are fine (tests).
- A paragraph inside a table cell is a `tableCell > paragraph` here: refused through an allow-list of ancestors (`doc, blockquote, listItem, bulletList, orderedList, taskItem, taskList`); anything else, including tables, is out.
- Whole-document codec round trip is ~3.6 ms for a small doc. `replacement.ts` does it on the whole document up to 200 000 characters of content, otherwise on a window of 3 blocks each side.

## Steps verification (replacement.ts)

`listRoundTrips`: round-trips the old doc and the new doc (markdown and back), requires the same block count, exactly one differing block, that block was the paragraph with the captured text and is now an `orderedList` with exactly the requested items (listItem > paragraph > one unmarked text node equal to the step). Comparing round-tripped to round-tripped means a source the codec would normalise anyway is not blamed on the AI. A step the codec reads as something else (autolink, `1.` marker, html, `---`...) fails the check, giving "This suggestion could not be safely applied." Lines starting with a bullet, `1.`/`1)`, `#`, `>`, containing fences or `<tag`, control chars are rejected before that.

Inline answers get a lighter check: the replaced block, alone, must round-trip to one block of the same type whose text contains the answer. An answer starting with a bullet/number/`#`/`>` that the original selection did not start with is rejected.

## Behaviour decisions beyond the brief

- The suggestion plugin state is `{ range, stale }`: `stale` is a one-shot marker so the plugin view can call `onStale` (side effect outside `apply`). `onSuggestionStale` and the Ctrl+J opener are `WeakMap` registries keyed by the real `EditorView` / `Editor`. Register on the live view when a run starts: Tiptap's `editor.view` before mount is a throwaway Proxy.
- Ctrl+J: `AiMenu` registers its opener only while mounted (only when AI is available), so with AI off the key is not swallowed.
- Menu items use native `disabled` plus `title` and `aria-description`; the reason is also visible text under the label.
- Esc is handled once, in the capture phase on the editor's scroll container (cancel running / discard staged / close message). An open AI menu handles its own Esc first (document capture + stopPropagation).
- Enter in the card accepts only when the target is not a button (a focused button keeps its native Enter). The card does not steal focus when it becomes ready.
- Accepting an inline suggestion selects the new text; accepting steps puts the caret at the end of the last step.
- A "notice" (ineligible selection message) closes itself when the document is edited; running/staged states go stale through the plugin instead.

## Not done / deviations

- No automated test drives a real `EditorView`/React tree (Node env, no jsdom): view behaviour was checked by hand in the browser pane (menu, Ctrl+J, disabled reason, Turn into steps preview, Accept, focus restore, Undo/Undo, demo_unmatched error, stale on typing, Esc). `ai.e2e` is left to the e2e part.
- Retry from `unchanged`/`failed` re-runs the captured selection; `canRetry` is false for `demo_unmatched` and `isolation_failed`.
