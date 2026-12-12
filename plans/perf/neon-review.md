# Frontend Performance Review: snapdoc (`apps/web/src`)

Reviewed React 19 + Tiptap 3 frontend for avoidable re-render cascades, implicit render states, editor event cycles, save/sync loops, canvas surface hot paths, layout/paint overhead, and load/bundle cost.

---

## 1. `Shell` subscribes to `useSaveState`, re-rendering the entire app and `Editor` on every save transition

- **Location:** `apps/web/src/App.tsx:76`, `apps/web/src/App.tsx:227-238`, `apps/web/src/App.tsx:262`
- **Trigger & cost:** Every edit burst triggers a save cycle (`saved` -> `unsaved` -> `saving` -> `saved`). Because `Shell` calls `useSaveState(ready?.sync ?? null)` at the root, every transition re-renders `Shell`, `TopBar`, `Sidebar`, `ExportButton`, `ExportTray`, and un-memoised `Editor` (plus `Toolbar`, `AiCard`, `Outline`, `SlashMenu`, `FlowInsertHost`). Combined with Finding 2 (`setDocs`), a single autosave triggers **4 full-shell re-renders** (est. 4–12 ms main-thread work per save cycle, worse in docs with large outlines or active toolbars, and triggers `editor.setOptions()` on each render via Finding 3).
- **Fix:** Remove `useSaveState` from `Shell`.
  1. Pass `sync={ready.sync}` to `HistoryDrawer` instead of `hasUnsavedChanges={saveState.status !== 'saved'}` and let `HistoryDrawer` call `useSaveState(sync)` internally (so nothing subscribes while the drawer is closed).
  2. Move the title-refresh trigger out of React state into a `useEffect` subscribing directly to `ready.sync.subscribe(...)` (see Finding 2).
  3. Wrap `Editor` (and `TopBar`) in `React.memo` and stabilize props (`outlineSlotRef`, `onEditImage`, `setPending` are already stable; hoist `() => setHistoryOpen(true)` and `() => setSwapping(null)` or keep `HistoryDrawer`/`SwapDialog` state isolated so toggling overlays doesn't re-render `Editor`).
  ```tsx
  // App.tsx — remove `const saveState = useSaveState(...)` from Shell
  // Pass `sync={ready.sync}` to HistoryDrawer; inside HistoryDrawer:
  const { status } = useSaveState(sync);
  const hasUnsavedChanges = status !== 'saved';
  ```
- **Severity:** P0 (fires continuously while typing, every 400 ms–2 s autosave cycle)
- **Risk:** If `HistoryDrawer` doesn't handle `sync` changing mid-flight, `hasUnsavedChanges` could lag; covered by existing `HistoryDrawer` and `App` unsaved-warning tests.

---

## 2. Unconditional `GET /api/docs` + `setDocs(list)` after every `PUT /api/docs/:id`

- **Location:** `apps/web/src/App.tsx:27-47` (`useDocList`), `apps/web/src/App.tsx:78-80`
- **Trigger & cost:** Every acknowledged autosave (`PUT /api/docs/:id`) updates `saveState.lastSavedAt`, firing `useEffect` -> `refresh()` -> `GET /api/docs` -> Zod `z.array(DocSummarySchema).parse(...)` -> `setDocs(list)` with a fresh array reference. This happens even when the user edited a body paragraph and no document title changed, adding an unnecessary HTTP round-trip, server disk/index read, Zod parse, and an extra full-`Shell` re-render on **every single save** (1 extra network request + 1 extra full-shell render per save).
- **Fix:** Only refresh the doc list (or update the single entry in place) when the document's title actually changed:
  - Expose `getAckedMarkdown()` (or pass `title` back from `PUT /api/docs/:id` in `SaveDocResponse`, or extract the first H1 heading via a tiny helper matching the server's title rule) and compare against `currentTitleRef.current` inside a `sync.subscribe` effect in `Shell`.
  - When `listDocs()` does run (e.g. initial load or restore), bail out of `setDocs` if the returned summaries are shallow-equal (`prev.length === next.length && prev.every(...)`).
  ```ts
  // App.tsx — subscribe without re-rendering Shell on every save status change
  useEffect(() => {
    const sync = ready?.sync;
    if (!sync) return;
    let lastRev = sync.getState().rev;
    return sync.subscribe(() => {
      const s = sync.getState();
      if (s.rev === lastRev) return;
      lastRev = s.rev;
      const nextTitle = titleFromMarkdown(sync.getAckedMarkdown(), ready.docId);
      if (nextTitle !== titleRef.current) {
        setDocs((prev) => prev?.map((d) => (d.id === ready.docId ? { ...d, title: nextTitle } : d)) ?? prev);
      }
    });
  }, [ready]);
  ```
- **Severity:** P0 (fires on every autosave while typing)
- **Risk:** Client-side title extraction could drift from the server's title rule if headings use exotic markdown; either share a tiny `titleFromMarkdown` helper in `@snapdoc/markdown` or include `title` in `SaveDocResponse` so server remains the source of truth. Verify with a test that edits the H1 and asserts `TopBar` + `Sidebar` title updates while body edits issue 0 `GET /api/docs` calls.

---

## 3. Inline `editorProps` in `useEditor` forces `editor.setOptions()` on every `Editor` re-render

- **Location:** `apps/web/src/editor/Editor.tsx:81-115`
- **Trigger & cost:** `@tiptap/react`'s `useEditor` runs `useEffect(instanceManager.onRender(deps))` (with **no dependency array**) after every render of `Editor`. Inside `onRender`, `EditorInstanceManager.compareOptions(this.options.current, this.editor.options)` shallow-compares every key except `on*` callbacks and `extensions`. Because `editorProps` (`lines 84–112`) is recreated as a fresh object literal on every render of `Editor`, `a.editorProps !== b.editorProps` is always `true`, forcing `this.editor.setOptions(...)` -> ProseMirror `view.setProps(...)` on every `Editor` re-render (4x per save cycle today, plus every AI status/review state update or `outlineSlot` change; est. 1–3 ms per call plus DOM attribute reconciliation).
- **Fix:** Memoise `editorProps` with `useMemo` (using refs for `toast` if needed, though `toast` from `useToast()` is already stable via `useMemo` in `ToastProvider`):
  ```ts
  const editorProps = useMemo(() => ({
    attributes: { class: 'snap-prose', 'aria-label': 'Document' },
    handleDrop: (view, event, _slice, moved) => { /* ... uses toast and insertRef.current ... */ },
    handlePaste: (_view, event) => { /* ... */ },
    handleClick: (_view, _pos, event) => { /* ... */ },
  }), [toast]);

  const editor = useEditor({
    extensions,
    content: initialContent,
    editorProps,
    onUpdate: () => emitter.current?.touch(),
  });
  ```
- **Severity:** P1 (amplifies every `Editor` re-render into a ProseMirror `view.setProps` pass)
- **Risk:** Stale closure inside `handleDrop`/`handlePaste`/`handleClick` if a non-ref dependency is added later; `insertRef` is already a ref and `toast` is a stable memoised API. Existing image drop/paste/link-click tests cover this.

---

## 4. `CodeLanguageLabel` plugin walks the entire ProseMirror document and rebuilds `DecorationSet` on every transaction

- **Location:** `apps/web/src/editor/extensions.ts:53-74`
- **Trigger & cost:** Every ProseMirror transaction — **every single keystroke, arrow key, mouse click, selection change, or plugin meta dispatch** — invokes `props.decorations({ doc })`. That callback allocates a new array, walks `doc.descendants(...)` (with `return node.type.name === 'doc' || !node.isLeaf`, which also descends into every `paragraph`, `heading`, `codeBlock`, and text node rather than stopping at textblocks), and runs `DecorationSet.create(doc, decorations)` from scratch. On a long process doc (hundreds of blocks), this adds O(N) traversal + allocation to **every keystroke and caret move** (est. 0.5–3 ms per transaction).
- **Fix:** Two better options (option A removes the plugin entirely):
  - **Option A (preferred):** Render `data-language` directly in the `codeBlock` node's `renderHTML` attribute (in `@snapdoc/markdown` or via `codeBlock.extend({ addAttributes() { ... } })`), costing **0 ms per transaction**.
  - **Option B (keep as plugin):** Store the `DecorationSet` in `Plugin.state`, return `prev` untouched when `!tr.docChanged`, and return `false` when `node.isTextblock` so descendants don't walk inline children:
    ```ts
    const codeLangKey = new PluginKey<DecorationSet>('codeLanguageLabel');
    function buildCodeLangDecorations(doc: PMNode): DecorationSet {
      const decorations: Decoration[] = [];
      doc.descendants((node, pos) => {
        if (node.type.name === 'codeBlock') {
          const language: unknown = node.attrs.language;
          if (typeof language === 'string' && language) {
            decorations.push(Decoration.node(pos, pos + node.nodeSize, { 'data-language': language }));
          }
          return false;
        }
        return !node.isTextblock;
      });
      return DecorationSet.create(doc, decorations);
    }
    // state: { init: (_, { doc }) => buildCodeLangDecorations(doc), apply: (tr, prev) => (tr.docChanged ? buildCodeLangDecorations(tr.doc) : prev) }
    // props: { decorations: (state) => codeLangKey.getState(state) }
    ```
- **Severity:** P0 (runs on every keystroke and every selection move)
- **Risk:** With Option A, check `@snapdoc/markdown` snapshot/HTML serialization tests in case `data-language` shouldn't appear in headless HTML exports; Option B is behavior-identical with zero serialization change.

---

## 5. Per-image `useNotePlacement` causes forced synchronous layout, double-render on mount, and N `ResizeObserver`s

- **Location:** `apps/web/src/editor/ImageView.tsx:27-59` (`scrollParentOf`, `useNotePlacement`)
- **Trigger & cost:** For **every** local image in a document:
  1. `LocalImage` initializes `useState<'side' | 'below'>('below')` and immediately measures in `useLayoutEffect` (`getComputedStyle` parent walk + `el.getBoundingClientRect()` + `scroller.getBoundingClientRect()`). On desktop (> 1000 px), every single image flips `'below' -> 'side'` synchronously during mount, causing **2 commits + forced synchronous layout thrashing** (`read -> write -> read` interleaved across N `ImageView` portals when a doc opens).
  2. Every image creates its own `ResizeObserver` observing both `el` AND `scroller`. Whenever the window resizes or a banner mounts/unmounts, all N observers fire and each calls `getBoundingClientRect()` twice + `setPlacement`.
- **Fix:** Replace JS measurement with a single CSS container query (or one shared observer at the `Editor` level):
  - `snap-scroller` is already a known container (`editor.css`). Declare `container-type: inline-size` on `.snap-scroller` (or `.snap-editor-area`), or measure `.snap-scroller` width once in a single `ResizeObserver` in `Editor` and set a single `data-image-notes="side|below"` attribute on `.snap-scroller` (since `.snap-manuscript` has a fixed max-width and centered margin, the space to the right of full-width captures depends only on scroller width vs manuscript width — or use CSS `@container (min-width: ...)` so layout requires **0 JS, 0 `useLayoutEffect`, 0 `ResizeObserver`s, and 1 render per image**).
  - If per-image width matters (narrow screenshots that leave extra room on the right), use a single shared `ResizeObserver` module/context and batch all `getBoundingClientRect()` reads before writes via `requestAnimationFrame`, initializing with a synchronous read or CSS default.
- **Severity:** P1 (felt when opening image-heavy process docs and on window resize; est. 5–25 ms layout thrash for 10–20 screenshots)
- **Risk:** Small screenshots centered/left-aligned might change side-note placement slightly if switched purely to container width; verify against existing `ImageView` placement tests.

---

## 6. Sequential `getDoc` -> `getDraft` waterfall on every document open

- **Location:** `apps/web/src/sync/loadDoc.ts:45-51` (`loadDocWithDraft`)
- **Trigger & cost:** Opening or switching to any document awaits `deps.getDoc(docId)` over HTTP first, and only after it resolves does it open/read IndexedDB via `safeGetDraft(docId)`. Cold IndexedDB opens on Windows/Chromium commonly take 15–50 ms; running them sequentially adds that directly onto time-to-editor on every document open.
- **Fix:** Fetch the server doc and local IndexedDB draft concurrently:
  ```ts
  const [doc, draft] = await Promise.all([deps.getDoc(docId), safeGetDraft(docId)]);
  ```
- **Severity:** P2 (load/switch time; 15–50 ms est. saved on cold IDB open)
- **Risk:** If `deps.getDoc(docId)` rejects, `safeGetDraft` already catches its own errors so there is no unhandled rejection. Existing `loadDoc.test.ts` tests cover all branches.

---

## 7. `Outline` compares `entry.pos` and keys rows by `entry.pos`, unmounting/remounting outline rows & thumbnails and forcing layout on every keystroke

- **Location:** `apps/web/src/editor/outline/Outline.tsx:55`, `apps/web/src/editor/outline/Outline.tsx:93-127`, `apps/web/src/editor/outline/headings.ts:17-43`
- **Trigger & cost:** Every keystroke anywhere in the document (above any heading):
  1. `useEditorState` calls `headingsOf(e.state.doc)` on **every transaction** (including selection moves, clicks, and meta transactions when `doc` did not change), walking all top-level nodes and descending into every block in imageless sections.
  2. Typing 1 character shifts `entry.pos` by +1 for every heading below the caret. Because `sameOutline` (`headings.ts:42`) compares `x.pos === b[i]!.pos`, it returns **`false` on every single keystroke** (defeating its own documented goal of skipping re-renders while typing in a paragraph).
  3. `Outline` re-renders on every keystroke, and `OutlineList` (`Outline.tsx:55`) keys every item with `key={`${entry.pos}:${entry.text}`}` — causing React to **unmount and remount every `<li>`, `<button>`, and `<img className="snap-ol-thumb">` below the caret on every keystroke**!
  4. The scroll-spy `useEffect` (`Outline.tsx:106-127`) depends on `[entries, ...]`, so on every keystroke it tears down and re-registers the `scroll` and `resize` listeners and synchronously calls `update()`, which executes `scroller.getBoundingClientRect()` and `domOf(entry)?.getBoundingClientRect()` for **every heading** right after ProseMirror's DOM mutation — a **forced synchronous layout on every keystroke** (est. 2–10 ms per keystroke on a 15-heading doc with thumbnails, plus thumbnail flicker/re-decode).
- **Fix:**
  1. Cache `headingsOf(doc)` by `doc` reference (or compute inside a ProseMirror plugin only when `tr.docChanged` and map `pos` via `tr.mapping` without rebuilding when no heading/image node changed).
  2. Drop `pos` from `sameOutline` (compare `level`, `text`, `image` only; or keep `pos` in a mutable ref/lookup map resolved at jump/scroll time via a lightweight doc scan or `tr.mapping`) so `entries` identity NEVER changes while typing inside body text.
  3. Key list items by stable heading index or occurrence-disambiguated slug (`key={`${i}:${entry.level}:${entry.text}`}` — never `entry.pos`).
  4. Keep `entriesRef.current = entries` for the scroll-spy listener so `scroll`/`resize` listeners attach once per editor mount, and schedule `update()` inside `requestAnimationFrame` instead of calling it synchronously inside the effect.
  ```ts
  // headings.ts — compare visual identity, not doc offset
  export function sameOutlineVisual(a: OutlineEntry[], b: OutlineEntry[]): boolean {
    return a.length === b.length && a.every((x, i) =>
      x.level === b[i]!.level && x.text === b[i]!.text && x.image === b[i]!.image
    );
  }
  // Outline.tsx — cache by doc ref so selection-only transactions do O(1) work,
  // store latest positions in a ref for jump()/scroll-spy, and stabilize keys:
  // <li key={`${i}:${entry.level}:${entry.text}`}>
  ```
- **Severity:** P0 (felt on **every single keystroke** whenever any heading follows the caret)
- **Risk:** If a user clicks an outline entry after typing above it, `jump()` must read the current heading position (e.g. from `latestEntriesRef.current[i]` updated in the selector or resolved by walking top-level headings on click) rather than a stale `entry.pos`. Cover with a test that types above Heading 2 and clicks Heading 2 in the outline, asserting focus lands at Heading 2's updated offset and `OutlineList` does not remount `<li>` elements during paragraph typing.

---

## 8. `Outline` `useMediaQuery` re-subscribes `matchMedia` on every render

- **Location:** `apps/web/src/editor/outline/Outline.tsx:16-27`
- **Trigger & cost:** `useMediaQuery(NARROW)` passes a freshly created inline `(notify) => ...` subscribe function and `getSnapshot` closure to `useSyncExternalStore` on every render of `Outline` (which currently runs on every keystroke via Finding 7, every scroll-spy `active` change, and every `Editor` re-render). React sees a new `subscribe` reference and executes the cleanup (`removeEventListener`) + re-subscribes (`window.matchMedia(query)` + `addEventListener`) on **every render**.
- **Fix:** Memoise `subscribe` and `getSnapshot` with `useCallback(..., [query])` (or hoist module-level functions for the constant `NARROW` query):
  ```ts
  const subscribeNarrow = (notify: () => void) => {
    if (typeof window.matchMedia !== 'function') return () => undefined;
    const list = window.matchMedia(NARROW);
    list.addEventListener('change', notify);
    return () => list.removeEventListener('change', notify);
  };
  const getNarrow = () => typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches;
  const getServerNarrow = () => false;
  ```
- **Severity:** P1 (amplified to P0 whenever `Outline` renders on scroll or typing)
- **Risk:** None for a static `NARROW` query; if reused for dynamic queries, use `useCallback` keyed on `query`.

---

## 9. `AiMenu` runs `ineligibleReason()` 4x on every editor transaction even when the menu is closed

- **Location:** `apps/web/src/editor/ai/AiMenu.tsx:41-49`
- **Trigger & cost:** Whenever AI is available, `AiMenu` is mounted in `Toolbar` and subscribes via `useEditorState` to **every ProseMirror transaction** (every keystroke and every selection-drag move). Even though `open` is `false` 99.9% of the time and the `<button role="menuitem">` rows are not mounted, the selector runs `captureSelection(e.state, feature)` **4 times per transaction** (`rewrite`, `shorten`, `fix_grammar`, `steps`) — walking child text nodes, slicing/concatenating selected text, running whitespace regexes, and deep-comparing the 4-key `Reasons` object via `circularDeepEqual`. During a drag-selection over a long paragraph, this runs 4x per pointer move and re-renders `AiMenu` whenever eligibility flips (e.g. crossing from empty caret to 1-char selection or across paragraph boundaries).
- **Fix:** Only subscribe to `useEditorState` while `open === true` by moving the `useEditorState` hook into a child `<AiMenuItems>` component that mounts only inside `{open && pos && <AiMenuItems ... />}` (or short-circuit the selector with `if (!open) return CLOSED_REASONS`).
  ```tsx
  // AiMenu.tsx — move useEditorState into the open-only popover component
  function AiMenuPopover({ editor, onRun, ... }) {
    const reasons = useEditorState({ editor, selector: ... });
    // ... renders role="menu" items
  }
  // In AiMenu: zero work per keystroke / selection drag while closed.
  ```
- **Severity:** P0 (runs on every keystroke and every selection drag whenever AI is enabled)
- **Risk:** None; `reasons` is only read inside the open menu and inside `run()` (which is only callable from an open menu item). Covered by existing `AiMenu` tests.

---

## 10. `useAiReview` lives in `Editor`, so every streamed AI token re-renders `Editor`, `Toolbar`, `Outline`, `SlashMenu`, and `FlowInsertHost`

- **Location:** `apps/web/src/editor/Editor.tsx:148-179`, `apps/web/src/editor/ai/useAiReview.ts:48-75`, `apps/web/src/editor/ai/reviewController.ts:240-243`
- **Trigger & cost:** During an AI run, `reviewController.ts:242` calls `setState({ ...state, preview: state.preview + event.text })` for every streamed SSE delta (often 10–40 deltas/sec). Because `useAiReview` stores `state` in `Editor`'s `useState`, every streamed token re-renders all of `Editor` — which re-renders un-memoised `Toolbar` (also passed inline `onPickImages={(files) => insertImages(files)}` at `Editor.tsx:165`), `AiMenu`, `Outline`, `SlashMenu`, `FlowInsertHost`, and `AiCard`, AND triggers `editor.setOptions()` via Finding 3. Only `AiCard` and `Editor`'s `onEscape` handler ever read `review.state`.
- **Fix:**
  1. Keep `ReviewController` creation in `Editor` (stable per `editor` via `useMemo`), pass `controller` (not `state`) into `AiCard` and `Toolbar` (`ai={{ onRun: controller.start }}`), and read `controller.getState().phase` imperatively inside `onEscape`.
  2. Subscribe to `controller` via `useSyncExternalStore` **inside `AiCard` only**, so streaming tokens re-render only `AiCard` (0 re-renders of `Editor`, `Toolbar`, `Outline`, `SlashMenu`, `FlowInsertHost`).
  3. Optionally batch streaming `delta` notifications inside `reviewController` with `requestAnimationFrame` so rapid SSE chunks coalesce to at most 1 React render per frame.
  ```tsx
  // Editor.tsx
  const controller = useAiReviewController(editor); // no React state in Editor!
  const onEscape = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || controller?.getState().phase === 'idle' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    controller?.dismiss();
  };
  // Pass `controller` to <AiCard editor={editor} controller={controller} scrollRef={scrollRef} />
  ```
- **Severity:** P1 (felt as jank during AI streaming; 10–40 full-`Editor` re-renders/sec)
- **Risk:** `onEscape` reads `controller.getState()` at event time, which is strictly fresher than React state; `AiCard` tests passing a mock `review` prop will need to adapt or keep a thin wrapper.

---

## 11. `AiCard` runs unthrottled scroll layout reads and synchronous `place()` on every streamed token

- **Location:** `apps/web/src/editor/ai/AiCard.tsx:69-106`
- **Trigger & cost:** While `AiCard` is visible:
  1. `container.addEventListener('scroll', onMove, { passive: true })` (`line 97`) invokes `place()` directly on every scroll event without `requestAnimationFrame` throttling, calling `editor.view.coordsAtPos`, `container.getBoundingClientRect()`, `card.offsetHeight`, and `setTop(...)` synchronously on every scroll tick.
  2. `useLayoutEffect(() => { if (visible) place(); }, [visible, place, state])` (`lines 88-90`) runs on **every streamed token** (because `state` is in deps), performing synchronous layout measurements (`coordsAtPos`, `getBoundingClientRect`, `offsetHeight`) right after DOM text update and triggering a second synchronous commit if `top` shifts — AND `ResizeObserver` on `card` (`line 99`) fires `place()` redundantly whenever the streamed text wraps to a new line.
- **Fix:**
  1. Batch `scroll`, `resize`, and `ResizeObserver` callbacks through a single `requestAnimationFrame` flag (like `Outline.tsx` does) and skip `setTop` when the rounded `top` is unchanged (React already bails on identical primitive, but avoiding `coordsAtPos` multiple times per frame still matters).
  2. Drop `state` from the `useLayoutEffect` deps — only depend on `[visible, place, state.phase]` (the `ResizeObserver` already handles height growth during streaming!).
  3. Even better, position the wrapper by updating `wrapperRef.current.style.transform = \`translate3d(0, ${y}px, 0)\`` directly in the rAF callback instead of calling `setTop(...)` React state on scroll, eliminating React re-renders during scroll altogether.
- **Severity:** P1 (felt while scrolling with an AI card open or watching long streaming replies)
- **Risk:** Initial visibility (`top === null` -> `visibility: hidden`) must still run in `useLayoutEffect` on first open (`phase` changing from `'idle'`) so the card never flashes at `y = 0`. Cover with existing `AiCard` positioning tests.

---

## 12. `FlowCanvas` calls `getScreenCTM()` every rAF during drag/connect, and un-memoised recursive `SceneSvg` re-renders on every selection, gesture, or instruction keystroke

- **Location:** `apps/web/src/editor/flow/FlowCanvas.tsx:228-267`, `apps/web/src/editor/flow/FlowCanvas.tsx:584-601`, `apps/web/src/editor/flow/SceneSvg.tsx:19-33`, `apps/web/src/editor/FlowView.tsx:40-175`
- **Trigger & cost:**
  1. **During node drag and connect-wire pointer moves (`60–120 Hz`):** `FlowCanvas` rightly avoids React `setState` during drag and uses rAF + direct SVG DOM transforms, *but* `paint()` (`line 236`) calls `rootRef.current?.getScreenCTM()` on **every animation frame**, forcing a style/layout sync on every single drag/connect frame.
  2. **On every keystroke in the "Change this map…" input (`FlowView.tsx:163`), every node click/select, and every gesture transition (`idle -> pressing -> dragging -> idle`):**
     - `FlowBlockView` holds `instruction` state directly (`FlowView.tsx:50`), so every character typed into the AI instruction input re-renders `FlowBlockView` -> un-memoised `FlowCanvas` -> `SceneSvg` + all node/edge hit targets.
     - `SceneSvg` (`SceneSvg.tsx:19-33`) recursively mounts a separate React component (`createElement(SceneSvg, ...)`) for **every single SVG tag and `#text` child** in the diagram (100–300 React fibers per map), is not memoised, and receives a fresh `rootExtra` object literal (`FlowCanvas.tsx:584`) every render.
     - Every `EdgeHit` (`FlowCanvas.tsx:732-759`) recomputes `pathOfPoints(edge.points)` and `polylineMidpoint(edge.points)` on every render.
- **Fix:**
  1. **Cache `inverseCtm()`** on `DragRecord` at `pointerdown` (and on a `wireCtmRef` when entering `connecting` mode), invalidating only on `scroll`/`resize` rather than calling `getScreenCTM()` inside every `requestAnimationFrame`.
  2. **Flatten `SceneSvg` and memoise it:** Turn child recursion into a plain helper function `renderSceneNode(node, key)` instead of `createElement(SceneSvg, ...)` so one `React.memo(SceneSvg)` component renders the whole SVG tree without creating 200+ intermediate React fibers, and pass `rootRef` / `data-dragging` / `data-connecting` as primitive props (or via `useMemo`) so `SceneSvg` never re-renders on selection or typing.
  3. **Isolate `instruction` state** into a small `<FlowAskForm>` child component in `FlowView.tsx` and wrap `FlowCanvas` in `React.memo`.
  ```tsx
  // SceneSvg.tsx — 1 React fiber instead of ~200, memoised on `node`
  function renderNode(node: SceneElement | SceneText, key?: number): ReactNode {
    if (node.tag === '#text') return node.value;
    // ... allowlist checks ...
    return createElement(node.tag, props, ...node.children.map((c, i) => renderNode(c, i)));
  }
  export const SceneSvg = memo(function SceneSvg({ node, svgRef, dragging, connecting }: Props) { ... });
  ```
- **Severity:** P1 (felt as drag/connect frame jitter on complex diagrams and lag when typing map instructions or clicking nodes)
- **Risk:** If the editor scrolls while dragging a node or drawing a connect wire, a cached `inverseCtm` would drift unless invalidated on `scroll` (capture) / `resize`. Cover with a drag-after-scroll test and existing `FlowCanvas` tests.

---

## 13. `FlowInsertHost` attaches unthrottled capturing `scroll` + `resize` listeners that force React re-renders and `coordsAtPos` layout reads on every scroll tick

- **Location:** `apps/web/src/editor/flow/FlowInsert.tsx:166-195`
- **Trigger & cost:** While the `/flow` chooser is open, `FlowInsertHost` listens to `document.addEventListener('scroll', again, true)` (non-passive, unthrottled) and `window.addEventListener('resize', again)`. Every single scroll event calls `redraw((n) => n + 1)`, re-rendering `FlowInsertHost` and un-memoised `FlowInsert` (which also recomputes `graphFromSteps(titles)` on `line 55`!) and running `editor.view.coordsAtPos(open.pos)` synchronously during render.
- **Fix:** Throttle scroll/resize updates with `requestAnimationFrame`, mark the scroll listener `{ capture: true, passive: true }`, and either update the anchor `div`'s `style.top`/`style.left` imperatively via a ref (0 React re-renders on scroll) or wrap `FlowInsert` in `React.memo` and memoise `graphFromSteps(titles)`.
- **Severity:** P2 (only active while the `/flow` chooser is open)
- **Risk:** Minimal; verify positioning still tracks scroll in existing `FlowInsert` tests.

---

## 14. `ImageEditor` (`Ready`) re-renders the entire annotation modal (including Konva `EditorStage`) on every `saver.schedule()` call (60 Hz during slider drags)

- **Location:** `apps/web/src/annotate/ImageEditor.tsx:170-173`, `apps/web/src/annotate/ImageEditor.tsx:240-286`, `apps/web/src/annotate/saveLayer.ts:108-111`, `apps/web/src/annotate/saveLayer.ts:144-149`
- **Trigger & cost:**
  1. `Ready` holds `const [save, setSave] = useState<SaverState>(...)` at the root of the image editor modal.
  2. Every change to `history.present` invokes `saver.schedule(layer)` (`ImageEditor.tsx:183`), and `saveLayer.ts:109` unconditionally creates a **new object** (`state = { ...state, ...patch }`) and calls `onState(state)` (`setSave`) **even when `status` is already `'saving'` and `error` is already `null`**.
  3. While dragging any `Inspector` slider (Stroke width, Text size, Blur block size) or holding an arrow key to nudge a shape, `store.updateItem` fires at up to 60 Hz -> `saver.schedule` -> `setSave(freshObject)` -> **re-renders `Ready` and every un-memoised child (`Shell`, `HistoryButtons`, `ZoomControls`, `SuggestButton`, `EditorStage`, `CropBar`, `ToolRail`, `Inspector`) on every slider tick** — plus twice more when the debounced save settles (`saving -> saved`).
- **Fix:**
  1. In `saveLayer.ts`, skip calling `onState` when `status`, `error`, and `wrote` are unchanged (`if (next.status === state.status && next.error === state.error && next.wrote === state.wrote) return;`).
  2. Move `SaverState` into a tiny subscribable store (or subscribe inside `<SaveBadge>` and `<SaveErrorBanner>` only) so `Ready` never holds `save` state and never re-renders `EditorStage`, `ToolRail`, or `Inspector` on save transitions.
  3. Wrap `EditorStage`, `ToolRail`, `HistoryButtons`, `ZoomControls`, and `Inspector` in `React.memo`, and stabilize `onSuggest` (avoid inline `() => void suggest()` at `lines 253, 282`).
- **Severity:** P0 (felt on every slider drag and every annotation edit inside the screenshot editor)
- **Risk:** `closing` / `wrote` tracking uses `saver.getState().wrote` imperatively, so moving `save` state out of `Ready` does not affect close/flush semantics. Existing `ImageEditor` and `saveLayer` tests cover retry/error banners.

---

## 15. `EditorStage` pan/zoom updates Zustand + React-Konva + CSS `left/top/width/height` synchronously at 60–120 Hz without rAF batching

- **Location:** `apps/web/src/annotate/Stage.tsx:82-115`, `apps/web/src/annotate/Stage.tsx:138-148`
- **Trigger & cost:**
  1. Trackpad scroll/pinch (`onWheel`, `lines 82-90`) and middle-button drag (`move`, `lines 96-100`) call `store.getState().zoomBy(...)` / `panBy(...)` synchronously on **every raw `wheel` / `pointermove` event (60–120 Hz)** with no `requestAnimationFrame` coalescing, AND `onWheel` calls `el.getBoundingClientRect()` on every wheel tick while Ctrl/Cmd-zooming.
  2. Because `EditorStage` subscribes to `viewState = useEditor((s) => s.view)`, every single pan/zoom event triggers a full React render of `EditorStage`, `<Stage>`, all `<Layer>`s, `<Handles>`, `<CropNodes>`, `<SuggestionNodes>`, and `ZoomControls`.
  3. The checkerboard backdrop (`lines 138-148`) animates `left`, `top`, `width`, and `height` inline CSS properties on every frame, forcing browser layout/reflow instead of GPU-composited `transform`.
- **Fix:**
  1. Coalesce `wheel` and middle-button `pointermove` deltas into a single `requestAnimationFrame` tick (accumulate `dx`/`dy` or `wheelDelta` in a ref and flush once per frame; cache `el.getBoundingClientRect()` via `ResizeObserver` / `viewport` rather than reading it on every wheel event).
  2. During an active middle-button pan or wheel burst, mutate `stageRef.current.position(...)` + `backdropRef.current.style.transform = \`translate3d(${x}px, ${y}px, 0) scale(${scale})\`` directly in rAF and commit the final `view` to Zustand on frame/idle, or at minimum switch the checkerboard backdrop to `transform: translate3d(view.origin.x, view.origin.y, 0)` with `will-change: transform`.
- **Severity:** P0 (felt immediately when panning/zooming large screenshots on high-refresh-rate displays or trackpads)
- **Risk:** Ensure `TextOverlay` and `Handles` screen-space stroke widths (`1.5 / scale`) stay aligned with the Konva stage when zooming; batching into rAF before `setState` keeps React and Konva 100% in sync while capping work to 1 pass/frame and cutting redundant `getBoundingClientRect()` calls.

---

## 16. `CropNodes` calls React `setLive()` on every `onDragMove` and `onTransform` event (60–120 Hz)

- **Location:** `apps/web/src/annotate/CropOverlay.tsx:32`, `apps/web/src/annotate/CropOverlay.tsx:57-90`
- **Trigger & cost:** Dragging or resizing the crop rectangle calls `setLive(current())` inside `onDragMove` (`line 85`) and `onTransform` (`line 87`). Every single pointer move runs a full React re-render of `CropNodes` and reconciles 4 dimming `<Rect>` nodes, the crop `<Rect>`, and the `<Transformer>` through React-Konva at 60–120 Hz.
- **Fix:** Remove `const [live, setLive] = useState<Box | null>(null)`. Attach refs to the 4 dimming `Konva.Rect` nodes (`topRef`, `bottomRef`, `leftRef`, `rightRef`) and update their attributes imperatively inside `onDragMove`/`onTransform` followed by `layer.batchDraw()` (**0 React re-renders** during drag/resize):
  ```ts
  const syncDim = (b: Box) => {
    const x1 = b.x + b.w, y1 = b.y + b.h;
    topRef.current?.height(b.y);
    bottomRef.current?.setAttrs({ y: y1, height: height - y1 });
    leftRef.current?.setAttrs({ y: b.y, width: b.x, height: b.h });
    rightRef.current?.setAttrs({ x: x1, y: b.y, width: width - x1, height: b.h });
    rectRef.current?.getLayer()?.batchDraw();
  };
  ```
- **Severity:** P0 (felt on every pointer move while adjusting a crop)
- **Risk:** Make sure initial/reset render still sets the 4 dim rects from `draft` props (or syncs them in `useLayoutEffect([draft, width, height])`). Existing crop drag/resize tests cover this.

---

## 17. `useCreateGesture` reads `getBoundingClientRect()` and redraws on every raw `pointermove` without rAF throttling

- **Location:** `apps/web/src/annotate/useCreateGesture.ts:27-33`, `apps/web/src/annotate/useCreateGesture.ts:94-98`
- **Trigger & cost:** While drawing any annotation (arrow, box, blur, highlight, mask, spotlight, text), every raw `pointermove` event (up to 120–240 Hz on gaming mice / trackpads) calls `pointerToNative(stage, e)` -> `stage.container().getBoundingClientRect()` (forced layout read) and synchronously executes `tool.create(...)` + `setShapeItem(...)` + `layerNode.batchDraw()`. For `blur` (pixel-sampling mosaic), this runs pixel computation multiple times per display frame.
- **Fix:** Cache `const rect = stage.container().getBoundingClientRect()` once at `pointerdown` (the modal is full-screen and stationary during a draw gesture) and coalesce `move` events with `requestAnimationFrame`:
  ```ts
  const rect = stage.container().getBoundingClientRect();
  const toNative = (evt: { clientX: number; clientY: number }): Pt => ({
    x: (evt.clientX - rect.left - stage.x()) / stage.scaleX(),
    y: (evt.clientY - rect.top - stage.y()) / stage.scaleY(),
  });
  let raf = 0;
  let lastEvt: { clientX: number; clientY: number } | null = null;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return;
    lastEvt = { clientX: e.clientX, clientY: e.clientY };
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!lastEvt) return;
        to = clampToBox(toNative(lastEvt), win);
        preview();
      });
    }
  };
  // Remember to cancelAnimationFrame(raf) inside finish()!
  ```
- **Severity:** P0 (felt on every pointer move while drawing annotations, especially blur/mosaic)
- **Risk:** `up` already computes `end` directly from the `pointerup` event coordinates, so rAF coalescing on `move` cannot drop the final pointer position. Cancel the pending rAF inside `finish()`. Existing `useCreateGesture` tests cover draw-by-drag.

---

## 18. `AnnotatedImage` (`CompositeCanvas`) waits an extra `ResizeObserver` + rAF cycle before first paint and causes layout shift from hardcoded `16/9` loading placeholder

- **Location:** `apps/web/src/annotate/AnnotatedImage.tsx:85-138`, `apps/web/src/annotate/AnnotatedImage.tsx:190`
- **Trigger & cost:**
  1. While `planFor()` fetches `listImages(docId)` + `getEdit()`, `AnnotatedImage` renders a placeholder `<div>` with hardcoded `aspectRatio: '16 / 9'` (`line 190`). When a portrait or tall screenshot resolves, the document jumps vertically (CLS), shifting scroll position and triggering every sibling `ImageView`'s `ResizeObserver`.
  2. Once `plan.kind === 'composite'` resolves, `CompositeCanvas` initializes `cssWidth` to `0` (`line 87`), paints a blank `<canvas>`, waits for `ResizeObserver` to fire, schedules a `requestAnimationFrame`, calls `setCssWidth`, and only on a second commit draws `compose()` (`lines 90-125`).
  3. Meanwhile, `LocalImage` (`ImageView.tsx:63`) and `AnnotatedImage` (`line 152`) both subscribe to `useEditVersion(docId, name)` redundantly.
- **Fix:**
  1. Read `Math.round(el.clientWidth)` synchronously inside `useLayoutEffect` (or before `ro.observe(el)`) so `compose()` draws before the very first paint instead of flashing a blank frame.
  2. Cache `ImageInfo` (width/height) per `docId` in `useImageAssets.ts` (currently `infoInFlight` deletes the entry in `.finally()` at `useImageAssets.ts:50`, so reopening or re-mounting an image always re-fetches `GET /api/docs/:id/images`!) and keep the last known `aspectRatio` for a `docId/name` across remounts/restores.
  3. Remove the redundant `useEditVersion` call and `version` prop from `ImageView.tsx:63,83` since `AnnotatedImage` already subscribes to `useEditVersion` internally.
- **Severity:** P1 (felt when opening or scrolling documents with annotated screenshots)
- **Risk:** Caching `listImages(docId)` must invalidate when a new image is uploaded (`uploadImage`), replaced (`replaceImage`), or when `editSha` changes (or keep `info` cached only for static `width`/`height`/`sha256` since image names are content-addressed!). Because image filenames are content-addressed (`<sha16>.<ext>`), `width`, `height`, and `sha256` for a `(docId, name)` are immutable — only `editSha` changes, and `publishEdit` already tracks edits in-tab!

---

## 19. Main bundle eagerly imports `ImageEditor` (`konva` + `react-konva` + `react-reconciler`), `SwapDialog`, and flow editing UI (~1.49 MB main chunk)

- **Location:** `apps/web/src/App.tsx:3-14`, `apps/web/src/annotate/index.ts:2`, `apps/web/src/editor/ImageView.tsx:4`, `apps/web/src/editor/FlowView.tsx:14-18`, `apps/web/src/editor/Editor.tsx:9,14`
- **Trigger & cost:** Initial page load downloads and parses `apps/web/dist/assets/index-*.js` at **1,494 KB minified** (measured from the existing `dist/` build + sourcemap). Breakdown of lazy-eligible code currently in the main chunk (source sizes from `index-*.js.map`):
  - `konva` (**689 KB**) + `react-reconciler` (**448 KB**, pulled in *solely* by `react-konva`) + `react-konva` + `ImageEditor` / `Stage` / `Inspector` / `CropOverlay` / `RedactionPanel`: loaded on every page open even if the user never clicks "Edit screenshot", because `App.tsx:8` statically imports `ImageEditor` AND `ImageView.tsx:4` imports `{ AnnotatedImage, useEditVersion }` from the `annotate/index.ts` barrel that re-exports `ImageEditor`.
  - `src/editor/flow` (**90 KB**) + `packages/flow/src` (**56 KB**): `FlowView.tsx` statically imports `FlowCanvas`, `FlowReview`, and `SourcePanel`, and `Editor.tsx` statically imports `FlowInsertHost`, even for documents with zero process maps.
  - `SwapDialog` (`App.tsx:11`): eagerly imported despite only mounting when the user clicks "Swap image".
  - `src/editor/ai` (**54 KB**): `AiCard` and `AiMenu` are eagerly imported even when AI is unavailable/disabled.
  - `App.tsx:3-6` also duplicates `@fontsource/inter/500.css` and `700.css` already imported in `main.tsx:4,6` (bundler deduplicates CSS, but dead imports clutter entry).
- **Fix:**
  1. Remove `ImageEditor` from `annotate/index.ts` (or have `ImageView.tsx` import directly from `../annotate/AnnotatedImage` and `../annotate/editVersion`), and lazy-load `ImageEditor` in `App.tsx`:
     ```tsx
     const ImageEditor = lazy(() => import('./annotate/ImageEditor').then((m) => ({ default: m.ImageEditor })));
     const SwapDialog = lazy(() => import('./editor/swap/SwapDialog').then((m) => ({ default: m.SwapDialog })));
     ```
     This alone moves `konva` + `react-konva` + `react-reconciler` out of the main chunk (~35–40% reduction in initial JS parse/eval time; est. 80–200 ms faster startup on mid-range laptops).
  2. Lazy-load `FlowCanvas`, `FlowReview`, and `SourcePanel` inside `FlowView.tsx` (render lightweight `StaticScene` or `<Suspense>` fallback until the block is visible/activated), and lazy-load `FlowInsert` inside `FlowInsertHost` when `open !== null`.
  3. Lazy-load `AiCard` when `controller.getState().phase !== 'idle'` (or preload on first AI menu open).
- **Severity:** P1 (felt on every cold load; `konva` + `react-reconciler` is the single largest piece of initial JS)
- **Risk:** Opening `ImageEditor` or `SwapDialog` for the first time will briefly hit a `<Suspense>` boundary; wrap with a lightweight centered loading shell matching `ImageEditor`'s existing `"Loading image…"` state and optionally prefetch on `onMouseEnter`/`onFocus` of the "Edit screenshot" button. Verify bundle split via `vite build` output and existing E2E modal-open tests.

---

## 20. `useExporter` puts `busy` state inside `Shell`, and `exportStore` replaces unchanged job objects on every SSE replay / `listExports`

- **Location:** `apps/web/src/exports/useExporter.ts:23-92`, `apps/web/src/exports/store.ts:31-53`
- **Trigger & cost:**
  1. `Shell` (`App.tsx:75`) calls `useExporter(...)`, which holds `const [busy, setBusy] = useState(false)` and returns a fresh `{ run, busy, disabled }` object literal on every render of `Shell`. Clicking "Export PDF" toggles `busy` (`false -> true -> false`), causing **2 full-`Shell` + `Editor` re-renders** for one button click.
  2. In `exports/store.ts:31-53`, `isNewer(incoming, current)` uses `>=` (`position(incoming) >= position(current)`), so every SSE reconnect replay or `listExports(docId)` on doc switch clones `jobs` and replaces every already-terminal job with a new object reference, triggering `ExportTray` re-renders and re-running `useQueueAnnouncement` (`ExportTray.tsx:103-115`) even when zero jobs changed.
- **Fix:**
  1. Move `busy` into `exportStore` (or into `ExportButton` itself) and return a `useMemo`-stabilised action object from `useExporter` (or pass `docId`/`sync`/`flushPending` via refs) so `Shell` never re-renders when exporting.
  2. In `exports/store.ts:44-53`, skip writing `next[job.id] = job` when `current` already matches (`current.state === job.state && current.attempt === job.attempt && current.error === job.error && current.finishedAt === job.finishedAt`).
- **Severity:** P2 (felt when triggering exports or reconnecting SSE)
- **Risk:** Keep `isNewer` updating when fields like `finishedAt` or `error` populate on a state transition; existing `exports/store.test.ts` covers monotonic state transitions.

---

## 21. `HistoryDrawer` forces synchronous layout + double mount commit to slide in, and discards + synchronously PNG-encodes previews on every tab switch

- **Location:** `apps/web/src/history/HistoryDrawer.tsx:271-275`, `apps/web/src/history/HistoryDrawer.tsx:473`, `apps/web/src/history/preview.ts:38, 60-71`
- **Trigger & cost:**
  1. On open, `HistoryDrawer` mounts with `open = false`, then runs `useLayoutEffect` calling `root.current?.getBoundingClientRect()` (intentional forced synchronous layout) followed by `setOpen(true)` — causing **2 synchronous commits + forced layout** before first paint just to start the slide-in transition.
  2. Switching between the `Changes` and `Preview` tabs (`line 473`) unmounts `<Preview>` and discards its rendered HTML. Switching back (or clicking back to an earlier version) re-runs `previewHtml()` from scratch, calling `compose()` + **`canvas.toDataURL('image/png')`** (`preview.ts:38`) synchronously on the main thread for **every image** in the version (est. 20–80 ms main-thread block per 1400 px screenshot, plus large base64 string duplication inside `srcDoc`).
- **Fix:**
  1. Use CSS `@starting-style` (or a `data-closing="true"` transition for exit only plus CSS `@keyframes` for entrance) so the drawer mounts in its open state in **1 render with 0 `useLayoutEffect` layout flushes**.
  2. Cache `previewHtml` results in a bounded LRU `Map<string, string>` keyed by `${docId}:${detail.version.id}` (version snapshots are immutable!) and keep `<Preview>` mounted with `hidden={tab !== 'preview'}` while the same version stays selected.
  3. Encode preview composites with `canvas.toBlob` (`image/webp` or `image/png`) + `URL.createObjectURL` (revoking on cache eviction/drawer close) or `toDataURL('image/webp', 0.92)` instead of synchronous full-size PNG encoding — Wait: note `<iframe sandbox="">` has an opaque origin (`null`), so `blob:` URLs work in Chromium/Firefox when created by the parent, or `toDataURL('image/webp', 0.92)` works universally in `sandbox=""` at 5–10x faster encode speed and 5–10x smaller string size!
- **Severity:** P1 (felt as noticeable stutter when opening History or toggling Changes/Preview on screenshot-heavy docs)
- **Risk:** Verify `image/webp` data URLs render identically in `<iframe sandbox="">` across browsers (all modern Chromium/Firefox/Safari support WebP); fallback to PNG if `toDataURL('image/webp')` returns `data:image/png`. Existing `HistoryDrawer` tests cover tab switching and preview rendering.

---

## 22. Implicit render state chains in `App.tsx` (on `activeId` / initial redirect) and `FlowCanvas.tsx` (gesture reset)

- **Location:** `apps/web/src/App.tsx:70-72, 81-86`, `apps/web/src/editor/flow/FlowCanvas.tsx:138-150`
- **Trigger & cost:**
  1. `App.tsx:81-86`: Switching documents (and initial mount when `activeId` transitions `null -> docs[0].id`) renders `Shell` once with stale `editing`/`historyOpen`/`restored`/`swapping` state, then runs `useEffect` calling 4 setters (`setEditing(null); setHistoryOpen(false); setRestored(null); setSwapping(null)`), scheduling an extra render on every document switch.
  2. `App.tsx:70-72`: Landing on `/` without a hash renders once with `docs = null`, renders a second time when `docs` arrives (`activeId = docs[0].id`), runs `useEffect` -> `navigateToDoc(docs[0].id, { replace: true })` -> fires `hashchange` -> `useDocRoute` calls `setId(docs[0].id)` -> triggers a **3rd `Shell` render** even though `activeId` did not change.
  3. `FlowCanvas.tsx:138-150`: Two `useEffect`s watch `[graph]` and `[showTools]` and call `send({ type: 'done' })` -> `setGesture(IDLE)`, causing a wasted render with an invalid/hidden gesture before snapping back to `IDLE`.
- **Fix:**
  1. In `App.tsx`, scope overlay states to `activeId` (either track `{ docId, ... }` and derive `editing?.docId === activeId ? editing : null`, or key an inner `<DocumentOverlays key={activeId}>` component) so switching docs resets overlays in **0 effects and 0 extra renders**.
  2. In `useDocRoute`, or in `App.tsx:71`, use `window.history.replaceState(null, '', '#/doc/' + docs[0].id)` when `activeId` is already `docs[0].id` (or read `routeId` only when it differs from `activeId`) to avoid a redundant `hashchange` re-render on initial load.
  3. In `FlowCanvas.tsx`, derive the effective `activeGesture` during render (`const effectiveGesture = isGestureValid(gesture, graph, showTools) ? gesture : IDLE`) instead of resetting via `useEffect`.
- **Severity:** P2 (extra render on doc switch, initial load, and flow focus loss)
- **Risk:** Using `history.replaceState` instead of `location.replace` does not fire `hashchange`; verify any tests listening for `hashchange` on initial redirect still pass (otherwise keep `location.replace` and skip `setId` in `Shell` if `activeId` is unchanged).

---

## 23. Global `text-rendering: optimizeLegibility` on `:root` and un-dimensioned lazy images (`ImageView` remote images, `Outline` thumbnails)

- **Location:** `apps/web/src/index.css:76`, `apps/web/src/editor/ImageView.tsx:123`, `apps/web/src/editor/outline/Outline.tsx:69`
- **Trigger & cost:**
  1. `index.css:76` applies `text-rendering: optimizeLegibility` to `:root`, inheriting into every text node in the app (including the entire `.snap-prose` `contenteditable` tree). In Chromium/Blink, `optimizeLegibility` forces the slower complex text-shaping path for every paragraph edit and scroll repaint (est. 10–30% slower text layout on long docs).
  2. External images (`ImageView.tsx:123`) render `<img loading="lazy" />` with no `width`, `height`, or `aspect-ratio`, causing layout shift (CLS) as the user scrolls past them.
  3. Outline thumbnails (`Outline.tsx:69`) have CSS `width: 106px` (`shell.css:170`) with no `height` or `aspect-ratio`, shifting the outline list height as lazy thumbnails load (and note `shell.css:170` fetches the full-resolution original screenshot for a 106 px thumbnail!).
- **Fix:**
  1. Restrict `text-rendering: optimizeLegibility` to large display headings only (`.snap-prose h1, .snap-prose h2, .t-title`), removing it from `:root`.
  2. Give `.snap-ol-thumb` a fixed `aspect-ratio: 16 / 10; object-fit: cover;` (or explicit `width={106} height={66}`) so outline rows never shift as thumbnails load.
  3. Give external images in `ImageView.tsx:123` `decoding="async"` and, where dimensions aren't known in markdown, a sensible `min-height` or `contain-intrinsic-size` with `content-visibility: auto` on off-screen blocks.
- **Severity:** P2 (minor continuous typing/scroll layout cost + scroll CLS on remote images and outline thumbs)
- **Risk:** Removing global `optimizeLegibility` turns off optional ligatures in body text (Inter at 15 px looks virtually identical; JetBrains Mono code blocks don't need ligatures in a process doc).

---

## 24. `Toolbar` runs 14 `editor.isActive()` checks + `circularDeepEqual` on every ProseMirror transaction

- **Location:** `apps/web/src/editor/Toolbar.tsx:65-83`
- **Trigger & cost:** `@tiptap/react`'s `useEditorState` fires on **every transaction** (every keystroke, every meta-only transaction like slash-menu hover or AI decoration clear, every selection move). On each transaction, `Toolbar`'s selector calls `editor.isActive(...)` **14 times** (`bold`, `italic`, `strike`, `code`, `link`, `h1`, `h2`, `h3`, `bulletList`, `orderedList`, `taskList`, `blockquote`, `codeBlock`, `table`) and compares the resulting 14-field object with `circularDeepEqual`. When a user has a large multi-paragraph selection, each `isActive` walks `doc.nodesBetween(from, to)` repeatedly (14 walks per transaction). Even on a collapsed caret, this is 14 schema/mark lookups + deep-equal per keystroke.
- **Fix:**
  1. Compute the 14 active flags in a **single pass** over `selection.$from` (for collapsed carets: check `storedMarks ?? $from.marks()` once and walk `$from.depth` ancestors once — 1 loop instead of 14 calls!), packing the 14 booleans into a **single integer bitmask** (`number`).
  2. Pass `equalityFn: Object.is` to `useEditorState`, eliminating `circularDeepEqual` completely and reducing per-keystroke selector cost by ~10x.
  3. Wrap `Toolbar` in `React.memo` and pass `insertImages` directly (`onPickImages={insertImages}`) instead of an inline `(files) => insertImages(files)` closure (`Editor.tsx:165`).
- **Severity:** P2 (small per keystroke on collapsed caret, noticeable when dragging large selections across long docs)
- **Risk:** For non-empty range selections, keep `e.isActive(...)` (or walk `nodesBetween` once) so multi-node active-state semantics stay 100% identical to Tiptap's defaults; cover with existing `Toolbar.test.tsx`.

---

## Ranked Top 10 (Highest Impact First)

1. **Finding 7 (`P0`) — `Outline` compares & keys by `entry.pos` (`editor/outline/Outline.tsx:55,93-127`, `headings.ts:41-43`):** Every single keystroke above any heading walks the doc, unmounts/remounts every subsequent outline `<li>` + thumbnail `<img>`, re-binds `scroll`/`resize` listeners, and forces synchronous `getBoundingClientRect()` layout across every heading. Biggest single typing-latency win.
2. **Finding 1 (`P0`) — `Shell` subscribes to `useSaveState` (`App.tsx:76`):** Every autosave cycle triggers 3–4 full-`Shell` + `Editor` re-renders (plus `editor.setOptions()` via Finding 3). Removing `useSaveState` from `Shell` and memoising `Editor` eliminates background jank while typing.
3. **Finding 2 (`P0`) — Unconditional `GET /api/docs` + `setDocs(list)` after every `PUT` (`App.tsx:27-47, 78-80`):** Every autosave adds an unnecessary HTTP round-trip, full Zod array parse, and a 4th full-`Shell` re-render even when no title changed.
4. **Finding 4 (`P0`) — `CodeLanguageLabel` walks the whole doc and rebuilds `DecorationSet` on every transaction (`editor/extensions.ts:53-74`):** Runs `doc.descendants(...)` (into every textblock) on every keystroke and caret move; trivially moved to `codeBlock.renderHTML` or cached in `Plugin.state` gated on `tr.docChanged`.
5. **Finding 9 (`P0`) — `AiMenu` runs `ineligibleReason()` 4x per transaction even while closed (`editor/ai/AiMenu.tsx:41-49`):** Moving `useEditorState` into the open-only popover cuts 4 selection-capture walks from every keystroke and every selection-drag frame.
6. **Finding 14 (`P0`) — `ImageEditor` (`Ready`) re-renders the entire annotation modal on every `saver.schedule()` (`annotate/ImageEditor.tsx:170-173`, `saveLayer.ts:108-111`):** Creating a fresh `SaverState` object even when already `'saving'` turns every Inspector slider drag into a 60 Hz full-modal + Konva `EditorStage` re-render cascade.
7. **Findings 15, 16, 17 (`P0`) — Annotator canvas hot paths (`annotate/Stage.tsx:82-148`, `CropOverlay.tsx:79-87`, `useCreateGesture.ts:27-33,94-98`):** Unbatched 60–120 Hz pan/zoom Zustand updates + CSS `left/top/width/height` layout on the checkerboard, 60–120 Hz `setLive` React renders during crop drag/resize, and per-`pointermove` `getBoundingClientRect()` without rAF during annotation drawing. Fixing these three makes the screenshot studio feel genuinely 120 fps.
8. **Finding 19 (`P1`) — Lazy-load `ImageEditor` (`konva` + `react-konva` + `react-reconciler`), `SwapDialog`, and flow editing UI (`App.tsx:8,11`, `annotate/index.ts:2`, `FlowView.tsx:14-18`):** `konva` (689 KB source) + `react-reconciler` (448 KB source) sit inside the 1.49 MB initial `index-*.js` chunk even though users rarely open the annotator on page load. Splitting `annotate/index.ts` and lazy-loading cuts ~35–40% of initial JS.
9. **Finding 3 (`P1`) — Inline `editorProps` in `useEditor` forces `editor.setOptions()` on every `Editor` render (`editor/Editor.tsx:81-115`):** A one-hook `useMemo` fix that stops ProseMirror `view.setProps` churn on every `Editor` re-render (paired with Finding 10, moving `useAiReview` state down into `AiCard`).
10. **Finding 5 (`P1`) — Per-image `useNotePlacement` forced layout + double mount commit + N `ResizeObserver`s (`editor/ImageView.tsx:27-59`):** Replacing N per-image `getComputedStyle` + `getBoundingClientRect()` + `ResizeObserver` hooks with CSS `@container` (or one shared scroller observer) removes mount layout thrashing on screenshot-heavy docs.

---

## Don't Bother

Things that look suspicious at a glance, verified in code as already well-engineered or negligible:

- **`useEditor` `shouldRerenderOnTransaction` (`editor/Editor.tsx:81`):** In `@tiptap/react` 3.35.2 (`dist/index.js:497`), `shouldRerenderOnTransaction` already defaults to `false` (`options.shouldRerenderOnTransaction === void 0` returns `null`). Adding it explicitly is harmless documentation, not a perf win.
- **Tiptap `ReactNodeView` updates on unrelated transactions (`editor/ImageView.tsx`, `FlowView.tsx`, `RawView.tsx`):** `@tiptap/react` 3.35.2 wraps every node view in `React.memo` (`ReactNodeViewProvider`) and short-circuits `ReactNodeView.update()` when `node === this.node`. Typing in a paragraph does *not* re-render unchanged `ImageView`, `FlowBlockView`, or `RawBlockView` portals.
- **Markdown serialisation per keystroke (`editor/emitter.ts:22-48`, `Editor.tsx:114,120`):** `onUpdate` only calls `emitter.current?.touch()`, which already debounces `pmToMarkdown(editor.getJSON())` to 150 ms quiet / 1000 ms maxWait, and `docSync.ts` coalesces IndexedDB writes and serialises single-flight PUTs at 400 ms / 2000 ms. No per-keystroke serialisation happens here.
- **`ToastProvider` state cascading into `Shell` (`shell/Toast.tsx:21-52`, `App.tsx:272-277`):** Because `<Shell />` is passed as `children` from `App`, calling `setItems` inside `ToastProvider` keeps the same `children` ReactElement reference and React bails out without re-rendering `Shell`; `ToastContext`'s `api` value is also memoised stably with `useMemo`.
- **`FlowCanvas` pointermove during node drag / connect wire (`editor/flow/FlowCanvas.tsx:224-267, 360-366`):** `FlowCanvas` already avoids React `setState` on `pointermove` during active drag/wire and uses rAF + direct SVG attribute writes (only `getScreenCTM()` inside `paint()` and un-memoised `SceneSvg` need fixing — Finding 12).
- **`HistoryDrawer` & Shiki / OCR Tesseract in the main bundle (`App.tsx:16`, `api.ts:169`):** `HistoryDrawer` (and `@snapdoc/markdown/print` + Shiki) is already `React.lazy()`-loaded into its own chunk (`history-*.js`), and OCR/Tesseract runs on the server (`POST /api/docs/:id/images/:name/redactions`), not in the browser bundle.
- **Hover lift shadow on captures (`editor/editor.css:382-399`):** `.image-view::before` already animates `opacity` only rather than transitioning `box-shadow`, and `.image-view` doesn't use CSS `filter` or `backdrop-filter`.
- **`SwapDialog` pressing `o` to toggle Old/New (`editor/swap/SwapDialog.tsx:65-96`):** `PreviewCanvas` memoises `drawn` and only runs `compose()` inside `useLayoutEffect([assets, drawn, win.w])`, so toggling `view` does not re-composite canvases; the cross-fade animates `opacity` only.
- **`annotate/TextOverlay.tsx:39` `env.measureText` per keystroke:** Only runs for the single active `<textarea>` being typed into (sub-0.1 ms for a few lines); not worth optimizing.
