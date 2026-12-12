# Frontend performance review: snapdoc web app

You are reviewing the React 19 + Tiptap 3 frontend of snapdoc (`apps/web/src`), a markdown and screenshot editor for process docs. The owner wants it to feel instant: typing, scrolling, opening menus, annotating screenshots, editing process maps, opening history and exports. Find every place where the app does avoidable work, most of all **re-render cycles and event cycles**, and say exactly how to remove each one.

## what to look for

1. **Re-render cascades.** State held too high (eg in `App.tsx`) so a keystroke, a save-status change, a toast or a hover re-renders the whole shell, the editor wrapper, outline, toolbars or drawers. Context values recreated on every render. Props that are fresh objects, arrays or closures each render and so defeat `memo`. Components that should be memoised and are not; `memo` that never hits.
2. **Implicit render states.** Derived state stored in `useState` plus a syncing `useEffect` (render, effect, setState, render again). Effects that set state on mount or on every change. Chains where one state change triggers an effect that sets another state, and so on. Count the renders per user action where you can.
3. **Editor event cycles.** Tiptap/ProseMirror: `useEditor` options or extensions recreated per render; `onUpdate`/`onTransaction`/`onSelectionUpdate` handlers that set React state on every transaction (every keystroke, every selection move); `editor.getJSON()`/`getMarkdown()`/serialising the whole doc per keystroke; `shouldRerenderOnTransaction`; node views (React node views for images, flow blocks, code) that re-render on unrelated transactions; decorations rebuilt on every transaction; outline recomputed by walking the whole doc per keystroke.
4. **Save and sync loop.** `sync/docSync.ts`, `editor/useDocSession.ts`: how often it serialises, diffs, PUTs, and then re-fetches `/api/docs` (the server log shows a `GET /api/docs` after every `PUT`). Whether a save round-trip re-renders the editor or the document list.
5. **Canvas surfaces.** `editor/flow/FlowCanvas.tsx` and `canvas.ts` (process-map editing: drag, connect, select), `annotate/Stage.tsx`, `annotate/store.ts`, `annotate/ImageEditor.tsx` (screenshot annotation). Pointer-move handlers that set React state at 60-120 Hz and re-render the whole canvas; layout or text measurement in render; missing rAF batching; listeners added and removed every render.
6. **Layout and paint.** Forced synchronous layout (reading `getBoundingClientRect`/`offsetHeight` after writes, in loops or scroll handlers), scroll and resize listeners without passive/rAF, `ResizeObserver` loops, CSS that triggers layout on animation (animate transform/opacity only), large box-shadows or filters on scrolling layers, images without fixed dimensions causing layout shift, lazy images.
7. **Load and bundle.** What loads up front that could be lazy (annotator, flow canvas, history drawer, export tray, swap dialog, tesseract, AI review). Heavy imports in the main chunk.

## how to report

Write your findings **as you go** into your output file, one section per finding, never all at the end. For each finding:

- `file:line` (or function name) of the cause
- the user action that triggers it and the cost (renders per action, work per keystroke or pointer move, or a measured or estimated ms figure; label estimates)
- the fix, concrete enough to implement: the code shape after the change
- severity: P0 (felt on every keystroke, pointer move or scroll), P1 (felt on a common action), P2 (minor or load-time)
- risk: what could break, and which test would catch it

End with a ranked top 10 and a short "don't bother" list of things that look slow but are not worth changing. Do not edit any code.

## constraints for this run

Read the code yourself under apps/web/src (skip *.test.* files). Do not edit any source file. Append each finding to plans/perf/neon-review.md the moment you have it (create the file first with a title line), then finish with the ranked top 10 and the don't-bother list in the same file. Your final reply can just say the file is complete.
