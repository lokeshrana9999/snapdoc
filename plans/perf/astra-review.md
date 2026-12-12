# Snapdoc frontend performance review

**Scope** — `apps/web/src`, React 19, Tiptap 3, ProseMirror, Zustand and Konva.

**Method** — Static review of the supplied source. No commands were run, no additional files were read, and no code was changed. Render counts are inferred from state transitions and component boundaries. React batching, browser scheduling and library internals can affect actual commit counts. All performance estimates are labelled. The supplied server timings of approximately 10 ms per PUT and 2 ms per document-list GET are treated as measured.

## Executive summary

The largest performance problems are in the work surrounding the editor.

| Interaction | Main avoidable work | Severity |
|---|---|---|
| Typing in a paragraph | Full-document decoration scan, outline extraction, downstream outline remounts | P0 |
| Moving the caret | Decoration scan, formatting checks, AI eligibility checks | P0 |
| Scrolling | DOM lookup and geometry measurement for every heading | P0 |
| Autosaving | Shell-wide renders followed by a document-list request and another render | P1 |
| Slash menu navigation | ProseMirror transactions for hover and highlighted-row changes | P0 |
| Screenshot pan and zoom | Unbounded store updates, React reconciliation and canvas redraws | P0 |
| Annotation sliders | Full item reconciliation, repeated z-order mutations and save-state notifications | P0 |
| Process-map editing | Rebuilding the SVG React tree on interaction-state changes | P1 |
| AI streaming | Editor-wide renders and synchronous card positioning for streamed deltas | P0 |
| Opening history | Forced layout, cascading requests, repeated diff and image processing | P1 |
| Export updates | Hidden job-list reconciliation and excessive store invalidation | P1 |
| Initial load | Eager annotation, map-editing, swap and AI modules | P2 |

Three important observations:

- Markdown serialization **is already debounced**. There is no unconditional `getJSON()` on every transaction.
- The process-map drag implementation already uses an effective imperative, animation-frame-based approach.
- The annotation editor already uses a stable per-session Zustand store. Its main problems are subscriber work, redundant notifications and Konva reconciliation.

The highest-return changes are to eliminate document-wide transaction work, isolate the editor from shell state, and make annotation interaction costs proportional to the actual change.

---

# 1. Editor transaction and rendering cycles

## F01. Code language decorations scan the entire document on every evaluation

**Severity — P0**

**Location:** `editor/extensions.ts:53–74`, `CodeLanguageLabel`.

**Trigger and cost**

Typing, moving the selection, changing formatting, navigating the slash menu and dispatching metadata-only transactions can all cause ProseMirror to request decorations.

The callback performs:

```ts
doc.descendants(...)
DecorationSet.create(doc, decorations)
```

It visits the document even when there are no code blocks.

For a document containing 5,000 ProseMirror nodes, ten transactions per second can produce approximately **50,000 node visits per second**, assuming one decoration evaluation per transaction.

This work runs synchronously in the editor update path.

**Fix**

The simplest solution is to render `data-language` directly through the code block extension's DOM attributes. The language is already a node attribute.

If changing the code block renderer is undesirable, maintain decorations in plugin state.

```ts
new Plugin<DecorationSet>({
  state: {
    init: (_, state) => buildCodeDecorations(state.doc),

    apply(tr, previous) {
      if (!tr.docChanged) return previous

      const mapped = previous.map(tr.mapping, tr.doc)
      return updateChangedCodeBlocks(mapped, tr)
    },
  },

  props: {
    decorations: state => codeLabelKey.getState(state),
  },
})
```

For an initial low-risk improvement, rebuild only when `tr.docChanged`. Then implement changed-range invalidation, including attribute changes and block conversions.

**Risk and test**

Medium. Incorrect mapping could leave labels on converted paragraphs or remove them after editing.

Test code insertion, language changes, nested code blocks, conversion to paragraphs, undo and redo. Assert zero document traversals for 100 selection-only transactions.

---

## F02. Outline extraction runs for editor transactions that cannot change the outline

**Severity — P0**

**Location:** `editor/outline/Outline.tsx:93–97`, `editor/outline/headings.ts:17–37`.

**Trigger and cost**

The `useEditorState` selector calls:

```ts
headingsOf(e.state.doc)
```

The selector performs a root-level traversal, normalizes heading text and searches section descendants for images.

`sameOutline()` runs after extraction. It can prevent a React render while leaving the expensive extraction intact.

Selection moves, metadata transactions and formatting changes can therefore perform unnecessary document analysis.

Worst-case complexity is O(document nodes) per selector evaluation.

**Fix**

First, cache the result by immutable ProseMirror document identity.

```ts
let previousDoc: PMNode | undefined
let previousEntries: OutlineEntry[] = []

function selectOutline(doc: PMNode) {
  if (doc === previousDoc) return previousEntries

  previousDoc = doc
  previousEntries = headingsOf(doc)
  return previousEntries
}
```

Keep this cache per editor, or use a `WeakMap`.

For the full fix, maintain an outline index in a ProseMirror plugin:

- Map existing heading positions through `tr.mapping`.
- Re-extract changed root blocks.
- Recompute the affected sections when headings or images are inserted, removed or moved.
- Publish a new visible outline only when heading text, level, ordering or thumbnail changes.

**Risk and test**

Medium. A changed image can affect the preceding heading even when that heading itself was untouched.

Compare the incremental result against `headingsOf()` after randomized edits, image insertion, section splitting, nested lists, undo and redo.

---

## F03. Typing before a heading invalidates and remounts downstream outline rows

**Severity — P0**

**Location:** `editor/outline/headings.ts:41–43`, `editor/outline/Outline.tsx:49–75,93–97`.

**Trigger and cost**

The outline equality check includes absolute positions:

```ts
x.pos === b[i]!.pos
```

The row key also includes position and text:

```tsx
<li key={`${entry.pos}:${entry.text}`}>
```

Typing one character before a heading shifts its ProseMirror position. The heading can remain visually identical while both equality and React identity change.

In a document with 100 headings, editing the first paragraph can cause:

- One full outline extraction.
- One outline render.
- Up to 99 downstream row unmounts and mounts.
- Recreation of their buttons and thumbnail elements.
- A fresh active-heading measurement pass.

This is likely one of the most noticeable typing problems in long documents.

**Fix**

Separate visible outline data from the live position index.

```ts
interface OutlineRow {
  id: string
  text: string
  level: number
  image: string | null
}

const positions = new Map<string, number>()
```

Maintain stable heading IDs in editor-only plugin state and map those IDs through transactions.

```tsx
<OutlineRow
  key={entry.id}
  entry={entry}
  active={entry.id === activeId}
  onJump={jump}
/>
```

Resolve the latest position when the user clicks.

```ts
function jump(id: string) {
  const pos = outlineIndex.getPosition(id)
  if (pos === undefined) return
  // Select and scroll to the current position.
}
```

Do not simply remove `pos` from `sameOutline()` while retaining the old positions in click handlers.

**Risk and test**

Medium to high. Stale positions could send users to the wrong section.

Type 100 characters above 100 headings. Assert that unchanged row DOM elements retain identity, thumbnail nodes remain mounted, and every heading still jumps correctly.

---

## F04. The outline measures every heading on every scroll frame

**Severity — P0**

**Location:** `editor/outline/Outline.tsx:100–127`, `editor/outline/headings.ts:55–62`.

**Trigger and cost**

Every scheduled scroll update performs:

```ts
const tops = entries.map(entry =>
  domOf(entry)?.getBoundingClientRect().top
)
```

For 100 headings at 60 frames per second, this represents approximately:

- 6,000 `editor.view.nodeDOM()` lookups per second.
- 6,000 heading geometry reads per second.
- 60 new arrays per second.
- 60 calls to `setActive()` per second.

The handler already uses a passive listener and rAF. The problem is the amount of work inside each frame.

The geometry reads may also force layout when prior DOM changes have invalidated it. They do not necessarily cause a separate layout calculation for every heading.

**Fix**

Measure heading positions in document coordinates when layout changes.

```ts
const tops = entries.map(entry =>
  elementTop(entry) - scrollerTop + scroller.scrollTop
)
```

During scrolling:

```ts
const y = scroller.scrollTop + scroller.clientHeight * 0.55
const next = upperBound(tops, y) - 1

if (next !== activeRef.current) {
  activeRef.current = next
  setActive(next)
}
```

Use binary search.

Invalidate measurements when:

- Document geometry changes.
- A screenshot loads or changes crop.
- Fonts finish loading.
- The editor column changes width.
- A process map expands or collapses.
- The scroller changes height.

Use one scheduled measurement pass and observe the relevant content dimensions. An IntersectionObserver-based implementation is also possible if it preserves the existing 55% activation rule.

**Risk and test**

Medium. Cached offsets can become stale after images or maps expand.

Test smooth scrolling, rapid scrollbar jumps, delayed images, resizing, screenshot edits and heading jumps. Instrument geometry reads and require zero per steady-state scroll frame apart from necessary container measurements.

---

## F05. Outline listener registration and measurement restart on ordinary typing

**Severity — P0**

**Location:** `editor/outline/Outline.tsx:106–127`.

**Trigger and cost**

The scrolling effect depends on `entries`.

Every new outline array causes:

1. Removal of scroll and resize listeners.
2. Cancellation of any pending frame.
3. Immediate measurement of all headings.
4. Registration of new listeners.
5. A possible additional render when the active heading changes.

F03 makes this happen during ordinary paragraph editing.

**Fix**

Keep the scroll subscription independent of outline content.

```ts
useEffect(() => {
  const scroller = scrollRef.current
  if (!scroller) return

  const onScroll = () => scheduleActiveUpdate()

  scroller.addEventListener('scroll', onScroll, { passive: true })
  return () => scroller.removeEventListener('scroll', onScroll)
}, [scrollRef])
```

Read the latest cached positions from refs. Invalidate the geometry cache separately.

**Risk and test**

Low to medium. Incorrect ref synchronization could briefly highlight an old heading.

Spy on listener registration during a typing session. There should be one active subscription per scroller.

---

## F06. Hidden mobile outline continues performing full outline work

**Severity — P1**

**Location:** `editor/outline/Outline.tsx:90–164`.

**Trigger and cost**

On windows at or below 1000 px, the outline is behind a header menu.

Its editor subscription, heading extraction, scroll measurements and active state updates still execute while the menu is closed.

This spends CPU on an invisible UI, particularly on devices where scrolling budgets are tighter.

**Fix**

Separate the desktop rail and mobile popover.

```tsx
return narrow
  ? <OutlineMenu editor={editor} />
  : <DesktopOutline editor={editor} scrollRef={scrollRef} />
```

Mount the expensive mobile outline content when the menu opens. Calculate the current heading at that point.

A shared incremental outline index can remain available without a permanently mounted React subscriber.

**Risk and test**

Low. The mobile outline must be current immediately upon opening.

Scroll and edit with the mobile popover closed. Assert zero outline geometry passes. Open it and verify the current heading and jump behavior.

---

## F07. Outline rows and media-query subscriptions are recreated unnecessarily

**Severity — P1**

**Location:** `editor/outline/Outline.tsx:16–27,49–75,129–137`.

**Trigger and cost**

Every active-heading change renders the whole list, recalculates thumbnail URLs and creates row callbacks.

The `useMediaQuery` hook also creates a new `subscribe` function on every render, causing `useSyncExternalStore` to resubscribe.

For 100 headings, crossing one section boundary reconstructs 100 rows even though only two active states changed.

**Fix**

Memoize rows and stabilize navigation.

```ts
const OutlineRow = memo(function OutlineRow(props: RowProps) {
  // Render one heading.
})

const jump = useCallback((id: string) => {
  // Resolve current position.
}, [editor])
```

Create a stable `MediaQueryList` and stable subscription function per query.

```ts
const media = useMemo(() => window.matchMedia(query), [query])

const subscribe = useCallback((notify: () => void) => {
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}, [media])
```

Retain the existing non-browser fallback.

**Risk and test**

Low. Verify responsive switching and active-row accessibility. Crossing a heading boundary should rerender only the previously active and newly active rows.

---

## F08. Toolbar performs 14 formatting checks per selector evaluation

**Severity — P0**

**Location:** `editor/Toolbar.tsx:63–83`.

**Trigger and cost**

Every editor-state selector evaluation performs 14 `isActive()` calls.

Several checks inspect the same selection, marks and ancestors independently. Range selections can make these checks considerably more expensive than collapsed selections.

At ten transactions per second, that is approximately 140 formatting queries per second, before accounting for additional selector evaluations.

The result may compare equal and prevent a React render. The formatting calculations still occur.

**Fix**

Introduce a cached formatting selector.

```ts
function selectFormatting(state: EditorState): Formatting {
  if (sameFormattingInputs(state, cached)) {
    return cached.value
  }

  return computeFormatting(state)
}
```

For collapsed selections, derive active marks from stored marks or `$from.marks()`, and collect ancestor node types once.

For range selections and table selections, preserve Tiptap's existing semantics until an equivalent implementation has been tested.

Cache against the relevant selection context, stored marks and document changes affecting the selected range.

**Risk and test**

Medium. Toolbar highlighting must handle mixed selections, marks at boundaries, list nesting, tables and stored marks.

Run equivalence tests comparing the optimized selector against the current 14 queries across representative editor states.

---

## F09. AI eligibility is computed four times while the menu is closed

**Severity — P0**

**Location:** `editor/ai/AiMenu.tsx:34–49`, `editor/ai/selection.ts:67–130`.

**Trigger and cost**

When AI is available, the menu subscribes permanently to editor state.

For every selector evaluation it runs:

```ts
ineligibleReason(state, 'rewrite')
ineligibleReason(state, 'shorten')
ineligibleReason(state, 'fix_grammar')
ineligibleReason(state, 'steps')
```

Each call enters `captureSelection()`.

With a nonempty selection this can repeat ancestor checks, child enumeration, mark comparisons, text construction and whitespace splitting four times.

The child loop also continues through the rest of the parent after passing the selected range.

Collapsed selections return quickly, but still incur four calls and result allocation.

**Fix**

Keep the button and keyboard registration mounted. Move eligibility calculation into the open menu.

```tsx
{open && <AiMenuItems editor={editor} onRun={onRun} />}
```

Analyze the selection once.

```ts
const analysis = analyzeSelection(editor.state)
const reasons = eligibilityForAllFeatures(analysis)
```

Apply feature-specific input limits and steps restrictions separately.

Stop walking children once their start offset reaches `toOffset`.

Revalidate on execution through the existing controller.

**Risk and test**

Low to medium. Disabled reasons and keyboard opening must remain correct.

Assert zero eligibility scans when the menu is closed. Test mixed marks, unsupported ancestors, links, whole paragraphs and oversized selections.

---

## F10. Editor options are recreated on every wrapper render

**Severity — P1**

**Location:** `editor/Editor.tsx:47–115,140–142`.

**Trigger and cost**

The extension array and initial content are stable. However, `useEditor()` receives fresh options, `editorProps`, attributes, drop handlers, paste handlers, click handlers and `onUpdate` on every wrapper render.

Depending on the installed Tiptap implementation, changed options can cause option reconciliation and ProseMirror view updates.

`shouldRerenderOnTransaction` is also unspecified. The supplied source does not establish the effective library default.

**Fix**

Create stable editor props and options.

```ts
const editorProps = useMemo(() => ({
  attributes: {
    class: 'snap-prose',
    'aria-label': 'Document',
  },
  handleDrop,
  handlePaste,
  handleClick,
}), [handleDrop, handlePaste, handleClick])

const options = useMemo(() => ({
  extensions,
  content: initialContent,
  editorProps,
  shouldRerenderOnTransaction: false,
  onUpdate: handleUpdate,
}), [extensions, initialContent, editorProps, handleUpdate])

const editor = useEditor(options)
```

Use refs for callbacks requiring current application state.

Avoid redundant `setEditable()` calls when the desired value already matches.

**Risk and test**

Medium. Stale callbacks could upload to the wrong document or use outdated state.

Assert that typing and selection moves do not rerender `Editor`, recreate the editor instance or reinstall extensions. Verify paste, drop, Ctrl-click and restore locking.

---

## F11. Editor children have no effective memoization boundary

**Severity — P1**

**Location:** `editor/Editor.tsx:161–179`, `editor/Toolbar.tsx:63`, `editor/outline/Outline.tsx:90`.

**Trigger and cost**

A render of `Editor` re-enters:

- Toolbar.
- Outline.
- AI card.
- Slash menu.
- Flow insertion host.

The toolbar receives a fresh function:

```tsx
onPickImages={(files) => insertImages(files)}
```

Even adding `memo(Toolbar)` alone would leave this prop unstable.

The toolbar also recreates its full button and SVG tree.

**Fix**

Pass the existing callback directly.

```tsx
<Toolbar
  editor={editor}
  onPickImages={insertImages}
  ai={aiToolbar}
/>
```

Memoize independently subscribed children.

```ts
export const Toolbar = memo(ToolbarImpl)
export const Outline = memo(OutlineImpl)
export const SlashMenu = memo(SlashMenuImpl)
export const FlowInsertHost = memo(FlowInsertHostImpl)
```

Keep state subscriptions inside the smallest component consuming them.

**Risk and test**

Low. Internal editor subscriptions must continue updating their components.

Trigger save changes, AI streaming and unrelated shell actions. Verify that toolbar and outline renders occur only when their selected state changes.

---

## F12. AI suggestion decorations are rebuilt for unchanged ranges

**Severity — P2**

**Location:** `editor/ai/suggestion.ts:86–103`.

**Trigger and cost**

While an AI suggestion exists, each decoration evaluation creates a new inline decoration and `DecorationSet`, including selection-only transactions.

Only one range is involved, so this is much smaller than F01.

**Fix**

Store the decoration set alongside plugin state, creating it only on `set` and clearing it on acceptance, cancellation or invalidation.

```ts
if (meta?.type === 'set') {
  return {
    range,
    decorations: buildDecorationSet(tr.doc, range),
    stale: null,
  }
}

if (!tr.docChanged && !meta) return previous
```

**Risk and test**

Low. Preserve sticky stale-range reporting through appended transactions.

Verify that selection changes reuse the decoration set and edits invalidate the proposal exactly once.

---

# 2. Save, synchronization and application shell

## Actual save cycle

The implementation has two independent debounce stages.

| Stage | Location | Current behavior |
|---|---|---|
| Editor changes | `Editor.tsx:113–114` | Calls `emitter.touch()` |
| Markdown generation | `emitter.ts:22–48` | 150 ms quiet period, 1,000 ms maximum wait |
| Serialization | `Editor.tsx:120` | Full `getJSON()` and `pmToMarkdown()` |
| Change detection | `docSync.ts:350–369` | Whole-string equality check |
| Local recovery | `docSync.ts:165–178` | Queued, coalesced IndexedDB draft |
| Network debounce | `docSync.ts:214–223` | 400 ms quiet period, 2,000 ms maximum wait |
| Request | `api.ts:91–105` | Conditional PUT of entire Markdown string |
| Acknowledgement | `docSync.ts:276–296` | Revision update, draft cleanup, save-state notification |
| Document list | `App.tsx:77–80` | GET `/api/docs` |

There is no document diff algorithm in this path. The complete Markdown is compared and sent.

For an isolated edit, ignoring serialization and IndexedDB time:

```text
   0 ms    Edit
 150 ms    Serialize document and update draft
 550 ms    Start PUT
~560 ms    PUT acknowledged
~562 ms    Document list GET completes
```

Under continuous fast typing, the emitter generally produces approximately one snapshot per second. Because those snapshots are farther apart than the 400 ms network debounce, they can generate approximately one PUT and one document-list GET per second.

At a slower cadence of one character every 200–300 ms, serialization can occur after each character even though network requests remain coalesced.

---

## F13. Shell subscribes to every document save-state transition

**Severity — P1**

**Location:** `App.tsx:74–80,177–268`, `sync/useSaveState.ts:12–17`, `sync/SaveIndicator.tsx:46–54`.

**Trigger and cost**

`Shell` subscribes to the complete save snapshot.

For a normal isolated save:

```text
saved → unsaved → saving → saved
```

Each distinct snapshot notifies `Shell`.

The successful GET then replaces the documents array and causes another shell render.

That creates **up to four broad render opportunities per isolated save**, excluding other concurrent updates.

The shell re-enters the header, editor wrapper, mounted dialogs and export tray. The editor remains mounted because its key is stable.

`SaveIndicator` already maintains its own subscription, so most shell updates are unnecessary.

**Fix**

Remove `useSaveState()` from `Shell`.

Keep the existing indicator subscription. Move unsaved-state consumption into a history-specific component that mounts only while history is open.

```tsx
function ConnectedHistoryDrawer({ sync, ...props }) {
  const { status } = useSaveState(sync)

  return (
    <HistoryDrawer
      {...props}
      hasUnsavedChanges={status !== 'saved'}
    />
  )
}
```

Handle acknowledged-save metadata separately through a callback or narrow external subscription.

**Risk and test**

Low to medium. The history warning and document title must remain current.

Use a controlled save API and React Profiler. Require zero editor-wrapper renders during ordinary save-state transitions.

---

## F14. Every acknowledged save refetches the entire document list

**Severity — P1**

**Location:** `App.tsx:27–46,77–80`, `sync/docSync.ts:276–296`, `api.ts:74–76`.

**Trigger and cost**

This effect explains the server log:

```ts
useEffect(() => {
  if (saveState.lastSavedAt) refresh()
}, [saveState.lastSavedAt, refresh])
```

Every successful save changes `lastSavedAt`.

The result is:

- One additional GET per acknowledged save under ordinary conditions.
- JSON decoding and Zod validation of every document summary.
- Allocation of a new documents array and summary objects.
- Shell rerender even when the visible title is unchanged.
- Rebuilding the document list if its popover is open.

At one save per second, ten minutes of continuous editing could generate approximately **600 unnecessary list requests**.

The measured 2 ms server time is only part of the cost.

**Fix**

Preferred solution: return the authoritative updated document summary from the save endpoint.

```ts
onSaved({
  id: docId,
  rev: result.rev,
  title: result.title,
  updatedAt: result.updatedAt,
})
```

Patch the affected summary locally and preserve unchanged object identities.

```ts
setDocs(previous => patchSummary(previous, summary))
```

If the API cannot change, track whether the title-producing heading changed. Refresh only when that heading changes, or revalidate when the Documents menu opens.

Maintain explicit refreshes for external changes and operations that can alter document metadata.

**Risk and test**

Medium. Server title normalization or list ordering may differ from local assumptions.

Test 100 body-only saves with zero list GETs, heading renames, document reorder, external edits, conflicts and navigation.

---

## F15. Restore and swap can trigger duplicate document-list refreshes

**Severity — P1**

**Location:** `App.tsx:99–114,142–158`, `editor/useDocSession.ts:178–185`, `sync/docSync.ts:409–429`.

**Trigger and cost**

A changed restore or swap calls:

```ts
sync.adopt(...)
```

`adopt()` changes `lastSavedAt`, activating the generic refresh effect.

The operation also explicitly calls `refresh()`.

A preceding `settle()` may acknowledge pending edits and produce another refresh.

A single action can therefore schedule two or three document-list requests. The `latest` counter prevents stale responses from being applied, but the requests and validation still occur.

An unchanged restore also explicitly refreshes the list.

**Fix**

Use one authoritative metadata update path.

```ts
await applyRestore(result)
updateDocumentSummary(result)
```

Remove the generic timestamp-based refresh. If a GET is necessary, deduplicate concurrent invalidations and issue one after the complete operation.

**Risk and test**

Low. Verify the document title and list ordering after restore, undo restore, swap and undo swap. Count requests during a restore with pending text.

---

## F16. High-level modal and export state rerenders the editor

**Severity — P1**

**Location:** `App.tsx:51–68,93,177–268`, `exports/useExporter.ts:23–25,67–91`.

**Trigger and cost**

The shell owns editing, swapping, history visibility, undo progress, restore progress, outline portal target and export request busy state.

Opening or closing a modal rerenders the shell. An export request normally creates two busy-state transitions.

None of these actions generally require the editor wrapper to render, except the actual read-only lock and document replacement.

**Fix**

Introduce a memoized editor boundary.

```ts
export const Editor = memo(EditorImpl)
```

The currently supplied editor props are mostly suitable for this because the session's `sync`, `setPending`, `editImage` and loaded Markdown are stable during ordinary shell updates.

Then move dialog visibility and export busy state into feature-specific owners.

```tsx
<DocumentWorkspace>
  <DocumentHeader />
  <MemoEditor {...editorProps} />
  <DocumentOverlays />
  <ExportHost />
</DocumentWorkspace>
```

Use stable commands to open overlays.

Preserve the existing document/load key.

**Risk and test**

Low to medium. Restore locking, document switching and editor remount semantics must remain intact.

Verify zero `Editor` renders when opening and closing History or starting an export, unless read-only state actually changes.

---

## F17. Fresh header slots, banner actions and callbacks defeat shallow memoization

**Severity — P1**

**Location:** `App.tsx:179–225,250–265`, `shell/TopBar.tsx:21–40`, `exports/useExporter.ts:91`.

**Trigger and cost**

Every shell render creates:

- A fresh `<Sidebar />` element.
- Fresh header children.
- Fresh banner action arrays.
- Fresh inline close callbacks.
- A fresh exporter object.

Adding `memo(TopBar)` or `memo(ExportTray)` without changing these props will have limited effect.

The document title also uses a linear `docs.find()` on every shell render.

**Fix**

Pass stable primitive props and callbacks into feature components.

```tsx
<DocumentHeader
  docs={docs}
  activeId={activeId}
  sync={sync}
  onHistory={openHistory}
  onRetry={refresh}
/>
```

Move banner actions into their respective banner components.

Memoize the exporter return value or separate `run`, `busy` and `disabled`.

Memoize the document lookup or maintain a `Map<DocId, DocSummary>` when the list changes.

**Risk and test**

Low. Verify that callbacks always act on the active document and that a changed title reaches all visible locations.

---

## F18. Full-document serialization remains expensive during moderate typing

**Severity — P0 for large documents**

**Location:** `editor/Editor.tsx:118–138`, `editor/emitter.ts:22–48`, `sync/docSync.ts:350–369`.

**Trigger and cost**

The 150 ms quiet-period threshold is shorter than many normal typing intervals.

At one character every 200 ms, the editor can produce five complete document serializations per second.

Each serialization performs:

```ts
editor.getJSON()
pmToMarkdown(...)
```

This allocates the document JSON representation and constructs a complete Markdown string.

For large documents, this may dominate the main thread even when PUT requests are infrequent.

**Fix**

First, instrument serialization duration by document size.

Then increase the quiet period toward 300–400 ms while preserving the one-second maximum wait and synchronous flush behavior.

For larger documents, introduce incremental serialization using immutable top-level nodes and cached codec results.

```ts
const serializedBlocks = new WeakMap<PMNode, SerializedBlock>()
```

Recompute changed blocks and any adjacent blocks whose Markdown representation depends on context.

An alternative is background serialization of immutable snapshots in a worker, with revision tokens and a synchronous fallback for forced flushes. Benchmark structured-clone cost before adopting it.

**Risk and test**

High for incremental serialization. Markdown spacing, ordered lists, raw nodes and adjacent constructs can depend on context.

Use a corpus of representative documents and randomized edits. Require byte-for-byte equality with the existing full serializer. Test immediate export, navigation and pagehide after a keystroke.

---

## F19. Draft generation and payload encoding repeat whole-document work

**Severity — P1**

**Location:** `sync/docSync.ts:165–193,227–249,285–293,336–342`, `sync/drafts.ts:26–28`, `api.ts:97–102`.

**Trigger and cost**

Every emitted Markdown change can create a full IndexedDB snapshot. When a PUT is outstanding, the draft may also contain `pendingMarkdown`.

Keepalive paths serialize and UTF-8 encode the entire payload to check its size. `saveDoc()` then stringifies it again.

The normal network path stringifies once.

A delayed PUT acknowledgement with newer text also rewrites the draft at the updated base revision. That rewrite is intentional for recovery.

**Fix**

Reduce emitter frequency through F18.

For keepalive requests, create the request body once and reuse it.

```ts
const body = JSON.stringify({ markdown })
const keepalive = requested && utf8Size(body) <= LIMIT

return sendSerializedDoc(id, body, rev, keepalive)
```

Avoid repeated size calculations for the same immutable snapshot.

Retain ordered draft writes, latest-snapshot coalescing and revision correction.

**Risk and test**

Medium. Incorrect byte counting can lose keepalive requests, especially with Unicode.

Test multibyte Markdown around the 60 KiB limit, delayed IndexedDB writes, outstanding PUTs and pagehide recovery.

---

## F20. Document loading serializes independent I/O and adds avoidable loading renders

**Severity — P1**

**Location:** `sync/loadDoc.ts:45–65`, `editor/useDocSession.ts:70–123`, `App.tsx:69–86`.

**Trigger and cost**

Document opening waits for:

```ts
const doc = await deps.getDoc(docId)
const draft = await safeGetDraft(docId)
```

The server request and IndexedDB lookup are independent.

The session also starts in `idle`, then an effect sets `loading`, followed by `ready` or `error`.

Opening can involve:

1. Route render.
2. Loading-state render.
3. Ready-state render.
4. Additional overlay-reset or route-normalization updates.

Setting a fresh `{ status: 'idle' }` when already idle creates avoidable state churn.

**Fix**

Read the document and draft concurrently.

```ts
const [doc, draft] = await Promise.all([
  deps.getDoc(docId),
  safeGetDraft(docId),
])
```

Derive loading when the requested document does not match the loaded session. Alternatively, initialize a keyed document-session component directly in its loading state.

Key document-specific overlay state by document identity so switching documents naturally resets it.

Keep the sync teardown owner capable of flushing the outgoing document before disposal.

**Risk and test**

Medium. Rapid document switching can race draft recovery and outgoing saves.

Test A → B → A with delayed GETs, pending edits, matching drafts, stale drafts and failed IndexedDB reads.

---

# 3. Slash commands, menus and AI

## F21. Slash-menu hover dispatches editor transactions

**Severity — P0**

**Location:** `editor/slash/SlashMenu.tsx:54–68`, `editor/slash/extension.ts:28–53`, `editor/slash/state.ts:38–54`.

**Trigger and cost**

Moving over a different slash row dispatches:

```ts
editor.view.dispatch(
  editor.state.tr.setMeta(slashKey, { index: i })
)
```

Arrow navigation does the same.

Every highlighted-row change enters the ProseMirror transaction pipeline, including unrelated decoration and editor-state selectors.

Moving across ten rows can generate ten editor transactions without editing the document.

The index change also triggers `scrollIntoView()`.

**Fix**

Keep document-dependent information in plugin state:

```ts
{ from, query }
```

Keep the active menu index in a small per-editor menu controller or external store.

```ts
menuController.setIndex(i)
menuController.move(1)
menuController.execute()
```

Have both the React menu and ProseMirror key handler consume the same controller.

Use CSS hover where possible. Scroll the active row into view for keyboard navigation only.

**Risk and test**

Medium. Mouse hover followed by Enter must execute the correct command.

Test hover, keyboard wrapping, filtered results, Tab, Escape and zero-result queries. Require zero ProseMirror transactions for row highlighting.

---

## F22. Slash filtering and position measurement repeat during navigation

**Severity — P1**

**Location:** `editor/slash/extension.ts:28–56`, `editor/slash/SlashMenu.tsx:17–34`, `editor/slash/commands.ts:77–93`.

**Trigger and cost**

While the slash menu is open:

- `handleKeyDown` filters commands before checking whether the key is relevant.
- React filters commands again during rendering.
- `coordsAtPos()` executes during render.
- Every index change can call `scrollIntoView()`.

An ordinary query keystroke can filter the old query during keydown and the new query during render. A hover can force editor geometry measurement despite an unchanged anchor.

**Fix**

Check the key first.

```ts
if (!HANDLED_KEYS.has(event.key)) return false
```

Cache command results by query and relevant site eligibility.

Anchor the popup through a dedicated positioning effect keyed to `from`, editor layout and viewport changes.

Update its position through a ref or CSS custom properties.

Only scroll a row when keyboard navigation moves it outside the menu's visible bounds.

**Risk and test**

Low to medium. The Flow command must remain unavailable in nested or nonempty paragraphs.

Test typing, scrolling, menu clipping, keyboard selection and insertion near viewport edges.

---

## F23. Opening header and AI menus requires a second render

**Severity — P1**

**Location:** `shell/HeaderMenu.tsx:5–14,30–35,75–78`, `ai/AiChip.tsx:188–195,241–252`, `editor/ai/AiMenu.tsx:34–39,70–83`.

**Trigger and cost**

The header menu initially renders its content hidden, then measures its anchor in a layout effect and sets position state.

The toolbar AI menu similarly sets `open`, measures, sets a fresh `pos` object and renders again.

First opening generally requires two local render passes. The Documents menu can construct its entire list twice.

**Fix**

Measure in the opening event before setting state.

```ts
function openMenu() {
  const rect = anchor.current!.getBoundingClientRect()

  setMenu({
    top: rect.bottom + 8,
    left: calculateLeft(rect),
  })
}
```

Use a single nullable position as the open state.

For header menus, consider CSS anchor positioning with a supported fallback.

Keep keyboard and pointer opening paths unified.

**Risk and test**

Low. Check wrapped mobile headers, horizontal toolbar scrolling, Ctrl+J, focus placement and Escape.

---

## F24. Every streamed AI delta invalidates the editor wrapper

**Severity — P0 during streaming**

**Location:** `editor/ai/reviewController.ts:236–249`, `editor/ai/useAiReview.ts:29–75`, `editor/Editor.tsx:146–178`.

**Trigger and cost**

Each `delta` creates a new review state:

```ts
setState({
  ...state,
  preview: state.preview + event.text,
})
```

The controller notifies the hook. The hook mirrors that state into `Editor`.

Consequently, streamed content can rerender the editor wrapper, toolbar, outline, slash menu and flow insertion host.

At 40 deltas per second, there are 40 controller notifications and potentially dozens of editor-wrapper renders per second. React may batch deltas delivered together.

The stable `actions` object helps with prop identity, but the toolbar currently has no memo boundary.

**Fix**

Keep the controller's identity and actions in `Editor`. Subscribe to review state inside `AiCard`.

```tsx
const controller = useReviewController(editor)

<Toolbar onRun={controller.start} />
<AiCard controller={controller} />
```

Inside the card:

```ts
const state = useSyncExternalStore(
  controller.subscribe,
  controller.getState,
  controller.getState,
)
```

Read the current phase directly from the controller in the Escape handler.

Buffer preview deltas and publish at most once per animation frame, or every 30–50 ms. Publish final outcomes immediately.

**Risk and test**

Medium. Late deltas must never overwrite terminal, canceled or stale states.

Feed 500 synthetic deltas, cancel midway, retry and switch documents. Require zero editor-wrapper renders caused by preview updates.

---

## F25. AI card positioning forces repeated layout during streaming and scrolling

**Severity — P0**

**Location:** `editor/ai/AiCard.tsx:63–106,121–137`.

**Trigger and cost**

Every review state change invokes the layout effect.

The positioning function reads:

```ts
editor.view.coordsAtPos(...)
container.getBoundingClientRect()
container.scrollTop
container.clientHeight
card.offsetHeight
```

It then updates React `top` state.

The ResizeObserver and scroll listener can independently repeat the same calculation.

A single preview update may cause:

1. React render of changed text.
2. Synchronous geometry measurement before paint.
3. Another render if the calculated top changed.
4. Another observer-driven measurement if card height changed.

**Fix**

Cache the selection anchor in document coordinates.

Measure the anchor only when the range or editor geometry changes. Track card height from ResizeObserver entries.

Use one rAF scheduler for scroll, resize and observer invalidations.

```ts
function positionCard() {
  const y = clamp(anchorY, scrollTop + margin, maxTop)

  wrapper.style.transform = `translate3d(0, ${y}px, 0)`
}
```

Apply positioning to the outer wrapper so the inner entrance animation remains independent.

Remove `state` from the positioning effect dependencies. Content changes that leave the height unchanged should require no positioning work.

**Risk and test**

Medium. The card must stay visible when the selection is near an edge or the preview grows.

Test streaming, scrolling, viewport resizing, image loading above the selection, long suggestions and reduced motion.

---

## F26. AI availability updates rerender every process-map node view

**Severity — P1**

**Location:** `ai/useAiStatus.ts:52–58`, `editor/Editor.tsx:147–149`, `editor/FlowView.tsx:40–45`, `editor/flow/FlowInsert.tsx:39–40`.

**Trigger and cost**

Every flow node view calls `useAiStatus()`.

That hook subscribes to both `status` and `refreshing`, although flow blocks only require the availability boolean.

A manual refresh can cause all mounted flow blocks to rerender at refresh start and completion, including inactive maps.

The editor wrapper subscribes to the same unnecessary data.

**Fix**

Expose a dedicated selector.

```ts
function useAiAvailable() {
  useEffect(ensureAiStatus, [])

  return useStore(
    aiStatusStore,
    state => state.status?.available === true,
  )
}
```

Move this subscription into the active map toolbar and editor AI button.

Keep the complete status subscription in `AiChip`.

**Risk and test**

Low. Verify availability transitions, disabled providers, demo mode and refresh failures. Refreshing an already available provider should cause zero canvas renders.

---

## F27. AI steps validation performs two expensive Markdown round trips

**Severity — P1**

**Location:** `editor/ai/replacement.ts:76–79,125–161,164–185`, `editor/ai/reviewController.ts:190–214`.

**Trigger and cost**

When a Turn into steps result arrives, the frontend can:

- Validate the replacement document.
- Collect all top-level nodes twice.
- Serialize the old and new document to Markdown.
- Parse both documents again.
- Reconstruct ProseMirror nodes.
- Compare their children.

Documents below the 200,000-unit threshold undergo two complete round trips.

Even above the threshold, `scopeOf()` first collects every child before slicing the small window.

This occurs synchronously before showing the ready state.

**Fix**

Immediately avoid collecting the whole document when windowing.

```ts
const from = Math.max(0, index - WINDOW_BLOCKS)
const to = Math.min(doc.childCount, index + WINDOW_BLOCKS + 1)

for (let i = from; i < to; i++) {
  nodes.push(doc.child(i))
}
```

Cache validated baseline representations by immutable document identity where practical.

Move expensive validation to a worker if profiling confirms meaningful latency. Preserve the same codec, schema and stale-document checks.

**Risk and test**

High. These checks protect Markdown fidelity and prevent unintended structural changes.

Run the existing validation corpus, adjacent-list cases, malformed model output, large documents and edits occurring while validation is pending.

---

# 4. Screenshot document views and image loading

## F28. Every local screenshot starts asynchronous planning immediately

**Severity — P1**

**Location:** `annotate/AnnotatedImage.tsx:32–47,151–190`, `annotate/useImageAssets.ts:46–58,89–113`.

**Trigger and cost**

Mounting an image node immediately runs `planFor()`.

For edited images this can trigger:

- Metadata lookup.
- Edit-layer GET.
- Image decoding.
- Drawing-environment creation.
- Composite canvas initialization.

The plain `<img>` has native lazy loading. Edited screenshots bypass that protection through `new Image()` and `decode()`.

Opening a document with 40 annotated screenshots can start planning and decoding all 40, including images far outside the viewport.

**Fix**

Introduce a proximity-based image boundary.

```tsx
const near = useNearViewport(wrapperRef, {
  root: editorScroller,
  rootMargin: '1000px 0px',
})

return near
  ? <ResolvedAnnotatedImage {...props} />
  : <ImagePlaceholder dimensions={dimensions} />
```

Use one shared IntersectionObserver per editor scroller.

Prioritize visible images, then nearby images, with bounded decode and composition concurrency.

Preserve opaque placeholders until edit information is known.

**Risk and test**

Medium. Late rendering can show blanks during fast scrolling. Redacted originals must remain protected.

Open a screenshot-heavy document. Verify that initial asset loads are proportional to visible images and that unresolved or failed composites never display original pixels.

---

## F29. Image metadata caching lasts only for in-flight requests

**Severity — P1**

**Location:** `annotate/useImageAssets.ts:41–58`, `annotate/AnnotatedImage.tsx:32–40`, `annotate/ImageEditor.tsx:40–48`, `history/preview.ts:19–29`.

**Trigger and cost**

`getImageInfo()` deduplicates concurrent list requests but removes the promise immediately after completion.

Every subsequent loading wave can fetch the complete image list again.

Each image then performs:

```ts
all.find(i => i.name === name)
```

For N images resolving against an N-entry list, this can produce O(N²) aggregate lookup work.

A published edit still calls `getImageInfo()` before using its published layer.

**Fix**

Cache a document-scoped metadata index.

```ts
interface ImageIndex {
  byName: Map<ImageName, ImageInfo>
  loadedAt: number
}
```

Share both in-flight requests and completed indexes.

Invalidate or patch the index after upload, swap, restore, layer persistence and detected external changes.

Use bounded lifetime and explicit source validation.

**Risk and test**

Medium to high. Stale metadata could cause incorrect redaction decisions.

Test repeated opens, delayed image mounting, uploads, source replacement, changed hashes, edited layers and external edits. Verify one metadata request per valid cache generation.

---

## F30. Image edit publication has duplicate subscriptions and global fan-out

**Severity — P1**

**Location:** `editor/ImageView.tsx:61–83`, `annotate/AnnotatedImage.tsx:151–168`, `annotate/editVersion.ts:16–40`, `editor/useDocSession.ts:178–184`.

**Trigger and cost**

`LocalImage` subscribes to `useEditVersion()` and passes that version to `AnnotatedImage`.

`AnnotatedImage` subscribes independently to the same version.

`publishEdit()` also notifies every listener for every image.

For 100 mounted local screenshots, a single edit can invoke approximately 200 subscription callbacks. Unchanged snapshots should prevent unrelated React renders, but all callbacks still execute.

Restoring 50 image layers can produce approximately 10,000 subscription callbacks before accounting for React batching.

**Fix**

Remove the parent subscription and redundant version prop from `LocalImage`.

Use keyed subscriptions.

```ts
const listeners = new Map<string, Set<() => void>>()

function publishEdit(docId, name, layer) {
  const key = keyOf(docId, name)
  updateEntry(key, layer)

  listeners.get(key)?.forEach(notify => notify())
}
```

Add a bulk publication API for restore operations.

Bound or release obsolete published entries when appropriate, while retaining required cross-tree consistency.

**Risk and test**

Low to medium. Multiple occurrences of the same image must update together.

Mount repeated names and unrelated images. Publish one edit and assert that only matching subscribers run. Test restore publication and newly mounted images.

---

## F31. Saving an annotation can recompose a hidden document screenshot

**Severity — P1**

**Location:** `annotate/saveLayer.ts:58–67`, `annotate/AnnotatedImage.tsx:85–125,151–168`, `annotate/ImageEditor.tsx:84–100`.

**Trigger and cost**

Every persisted edit publishes a version.

The document behind the full-screen annotation editor remains mounted. Its image node receives the publication, replans and can run `compose()` while obscured by the modal.

Repeated saves during an annotation session can repeatedly render work the user cannot see.

**Fix**

Continue publishing the latest saved layer immediately for consistency.

Defer expensive document-view composition while that particular screenshot is being edited or is outside the viewport.

```ts
if (isCovered || !nearViewport) {
  pendingVersion.current = version
  return
}
```

Compose the latest version once when the document becomes visible again.

If coverage is removed before the new composite is ready, keep the previous safe composite or an opaque placeholder.

**Risk and test**

Medium. Stale unredacted pixels must never appear when closing the modal.

Test multiple autosaves, close, failed saves, discard, redaction removal and multiple occurrences of an image.

---

## F32. Composite canvases perform a second render and synchronous drawing before paint

**Severity — P1**

**Location:** `annotate/AnnotatedImage.tsx:85–137`.

**Trigger and cost**

A composite mounts with `cssWidth = 0`.

ResizeObserver schedules a frame, which sets React state, which triggers a second render, followed by a layout effect that:

1. Calls `compose()`.
2. Allocates or receives an output canvas.
3. Resizes the destination canvas.
4. Copies the entire output into it.

Each width change repeats the process.

During resizing, many visible screenshots can perform expensive composition in successive frames.

**Fix**

Keep dimensions in refs and draw through an imperative scheduler.

```ts
const draw = () => {
  const target = resolvePixelSize(widthRef.current, dpr)

  if (sameRenderInputs(target, lastDraw.current)) return

  drawComposite(target)
}
```

Use ResizeObserver entries to schedule draws directly.

Where supported by the compositor, draw into the destination canvas and eliminate the second full-image copy.

Use a bounded queue for expensive redraws. Consider worker-backed composition for large images.

**Risk and test**

Medium. Verify high-DPI crispness, resizing, crop aspect ratio, failure handling and accurate redactions.

Count composition calls during resize and ensure identical pixel targets are skipped.

---

## F33. Per-image note placement duplicates layout measurements and observers

**Severity — P1**

**Location:** `editor/ImageView.tsx:27–58,65–66`, `editor/editor.css:405–433`.

**Trigger and cost**

Every local image:

- Walks ancestors using `getComputedStyle()`.
- Measures its own rectangle.
- Measures the same scrolling container.
- Installs a ResizeObserver on both elements.
- Potentially updates placement state before paint.

With 100 screenshots, the same scroller can have 100 observers.

Changing note placement can also change element height, prompting another observer notification.

**Fix**

Prefer CSS placement driven by editor-column dimensions using a shared container query or calculated layout rule.

Where exact image width matters, use one shared ResizeObserver and one measurement pass.

```ts
const right = measureScrollerRight()

for (const image of changedImages) {
  placements.set(image, right - measureRight(image) >= requiredSpace)
}
```

Perform all reads before writes. Skip the measurement entirely when the viewport forces notes below.

**Risk and test**

Medium. Narrow screenshots and full-width screenshots can have different available margin.

Test desktop and mobile breakpoints, side-by-side notes, narrow images, scrollbar appearance and responsive resizing.

---

## F34. Outline thumbnails load original screenshots and can expose unredacted pixels

**Severity — P1, with a separate privacy concern**

**Location:** `editor/outline/Outline.tsx:29–38,52–69`, `api.ts:134–137`, `shell/shell.css:170–171`.

**Trigger and cost**

The outline builds thumbnail URLs through `imageUrl()`, which returns original image bytes.

A 106 px thumbnail can load a full-resolution screenshot. Browser caching may avoid repeated transfers, but decoding and image memory can remain substantial.

For an annotated or redacted screenshot, the outline bypasses the safe composite path entirely.

**Fix**

Use a small, edit-aware thumbnail source.

```tsx
<SafeThumbnail
  docId={docId}
  name={name}
  width={106}
/>
```

Prefer a cached, versioned thumbnail generated from the composite. If server support is unavailable, reuse the document image's validated layer and render a small local composite.

Reserve thumbnail dimensions before loading.

**Risk and test**

High for privacy. Never fall back to original bytes when an edit layer is unknown or cannot be rendered.

Test a screenshot with an obvious opaque redaction. Verify document, outline and history thumbnails all hide the same content.

---

## F35. Image placeholders and remote images cause avoidable layout shifts

**Severity — P1**

**Location:** `annotate/AnnotatedImage.tsx:170–190`, `editor/ImageView.tsx:115–124`, `history/HistoryDrawer.tsx:113–128`.

**Trigger and cost**

Unresolved local images use a universal 16:9 placeholder. Portrait screenshots, tall process captures and cropped images will change height after loading.

Remote images have no intrinsic dimensions specified.

History thumbnails initially return `null`, then insert a fixed-size wrapper once the source resolves.

These changes move surrounding content and invalidate scroll geometry.

**Fix**

Reserve the real aspect ratio from cached image metadata and known crop dimensions.

```tsx
<div style={{ aspectRatio: `${width} / ${height}` }}>
  {content}
</div>
```

Persist known remote dimensions where available.

Render the history thumbnail frame immediately, filling it when the image is ready.

Keep existing lazy loading and asynchronous decoding.

**Risk and test**

Low. Test portrait, landscape, tall captures, crops, failed images and delayed loading. Measure layout shifts and verify that the current reading position stays stable.

---

# 5. Screenshot annotation interaction

## F36. Wheel zoom and middle-button pan update Zustand for every input event

**Severity — P0**

**Location:** `annotate/Stage.tsx:74–122`, `annotate/store.ts:363–380`.

**Trigger and cost**

The wheel handler calls `zoomBy()` or `panBy()` immediately.

Middle-button panning calls `panBy()` for every pointer movement.

Each successful operation creates a new `view` object and notifies store subscribers.

At 120 input events per second, this can produce 120 store updates and potentially as many React stage renders, even on a 60 Hz display.

Zoom also calls `getBoundingClientRect()` for every wheel event.

**Fix**

Accumulate input in refs and publish once per animation frame.

```ts
function onPan(dx: number, dy: number) {
  pending.dx += dx
  pending.dy += dy
  scheduleFrame()
}

function paint() {
  frame = 0
  store.getState().panBy(pending.dx, pending.dy)
  resetPending()
}
```

For zoom, compose the pending transformations in order when anchors differ. Preserve pointer-centered zoom.

Cache the workspace rectangle for a gesture and invalidate it when geometry changes.

For maximum responsiveness, apply the transient Konva transform imperatively and publish settled view state separately.

**Risk and test**

Medium. Incorrect batching can lose deltas, introduce drift or change zoom anchoring.

Replay high-frequency wheel, pinch and pointer traces. Compare final coordinates with the existing mathematical implementation. Verify no pending frame runs after unmount.

---

## F37. Clamped pan, zoom and viewport operations publish unchanged state

**Severity — P0**

**Location:** `annotate/store.ts:363–380`, `annotate/view.ts:43–80`, `annotate/Stage.tsx:78–81`.

**Trigger and cost**

Pan and zoom methods always create new view objects when they run, including:

- Panning against a boundary.
- Zooming past the maximum or minimum.
- Panning an image that fits within an axis.
- Receiving an unchanged viewport measurement.

The initial `measure()` and ResizeObserver's initial notification can publish identical dimensions separately.

These no-op operations still trigger Zustand subscriber checks.

**Fix**

Return the existing state when values are unchanged.

```ts
setViewport(next) {
  const previous = get().viewport

  if (previous.w === next.w && previous.h === next.h) return

  set({ viewport: next })
}
```

Apply an equivalent comparison to `view.zoom` and both origin coordinates.

Use ResizeObserver `contentRect` dimensions where appropriate.

**Risk and test**

Low. Preserve the difference between explicit zoom and fit mode.

Pan against a clamped boundary for 100 events. Require zero additional store notifications after reaching the boundary.

---

## F38. Pan and zoom animate layout properties on a large checkerboard

**Severity — P0**

**Location:** `annotate/Stage.tsx:138–147`, `annotate/annotate.css:101–106`.

**Trigger and cost**

Each view update changes:

```ts
left
top
width
height
```

The element also carries a checkerboard gradient and a large shadow.

During pan and zoom, these updates can cause avoidable layout and painting on a potentially very large surface.

**Fix**

Use a fixed layout origin and transform for movement.

```ts
style={{
  left: 0,
  top: 0,
  transformOrigin: '0 0',
  transform: `translate3d(${x}px, ${y}px, 0) scale(${scale})`,
}}
```

Alternatively, keep the checkerboard viewport-sized and adjust its visible clipping area. Cache the background separately from the shadow.

Preserve the intended checker size and border thickness when zooming.

**Risk and test**

Medium. Scaling the background directly can change checker size, shadow appearance and memory usage.

Use browser paint flashing and compare zoomed screenshots. Verify checker alignment, clipping and stage coordinates.

---

## F39. Preserved-item counting scans every item on every store notification

**Severity — P0**

**Location:** `annotate/ImageEditor.tsx:178`, `annotate/store.ts:145–147`.

**Trigger and cost**

The selector is:

```ts
useStore(store, s => preservedItemCount(s.history.present))
```

The calculation performs:

```ts
layer.items.filter(item => !isDrawable(item)).length
```

It runs whenever the store changes, including pan, zoom, selection, tool changes and viewport updates.

For 200 items and 120 view updates per second, that is approximately **24,000 `isDrawable()` calls per second**, potentially including schema checks.

The numeric result often stays unchanged, so React may skip rendering while the calculation still runs.

**Fix**

Subscribe to the items array and memoize the derived count inside the inspector footer.

```ts
const items = useEditor(s => s.history.present.items)

const preserved = useMemo(
  () => preservedItemCount({ items }),
  [items],
)
```

Alternatively, cache drawability per immutable item in a `WeakMap`.

**Risk and test**

Low. Unknown items must remain preserved and correctly counted.

Pan and zoom with 200 items. Require zero new drawability checks while the items array is unchanged.

---

## F40. Annotation saver emits identical saving states repeatedly

**Severity — P0 during continuous adjustments**

**Location:** `annotate/saveLayer.ts:108–111,143–155`, `annotate/ImageEditor.tsx:170–183,240–285`.

**Trigger and cost**

Every layer change calls:

```ts
saver.schedule(s.history.present)
```

Every schedule calls:

```ts
set({ status: 'saving', error: null })
```

The internal setter always creates a new state object and invokes `onState`.

That calls React's `setSave()` in `Ready`, even when the editor already displays Saving.

Dragging a slider through 60 values can produce 60 saver-state notifications, despite only one meaningful transition into Saving.

`Ready` then re-enters the entire annotation shell.

**Fix**

Deduplicate saver state.

```ts
function set(patch: Partial<SaverState>) {
  const next = { ...state, ...patch }

  if (
    next.status === state.status &&
    next.error === state.error &&
    next.wrote === state.wrote
  ) return

  state = next
  if (!disposed) onState(state)
}
```

Better still, expose saver state through a small external-store subscription consumed by the badge and error banner.

Keep the debounce reset on every edit.

**Risk and test**

Low. Ensure failures, retries, successful writes and the `wrote` flag remain accurate.

Schedule 100 changes inside one debounce interval. Expect one Saving notification and one Saved notification after persistence, barring genuine errors.

---

## F41. Annotation shell rerenders the stage, toolbar and inspector for save changes

**Severity — P1**

**Location:** `annotate/ImageEditor.tsx:154–183,237–285`, `annotate/Toolbar.tsx:46–68`.

**Trigger and cost**

`Ready` owns save state, closing state, preserved count and editing ID.

Each update reconstructs:

- Editor stage.
- Tool rail.
- History buttons.
- Zoom controls.
- Inspector.
- Suggestion controls.

The tool rail also rebuilds its registry entries and button tree.

Both suggestion callbacks are created inline.

The context value itself is stable.

**Fix**

Memoize the stage and independently subscribed components.

```ts
const EditorStage = memo(EditorStageImpl)
const ToolRail = memo(ToolRailImpl)
const HistoryButtons = memo(HistoryButtonsImpl)
const ZoomControls = memo(ZoomControlsImpl)
```

Pass `suggest` directly where the callback signature allows it.

Move preserved count into the footer and editing focus handling into a small subscriber.

Build the tool entries once if the registry is immutable.

**Risk and test**

Low. Verify save errors, focus recovery, hotkeys, active tools and toolbar updates. A save completion should not rerender the stage.

---

## F42. Every item change moves every Konva shape to the top

**Severity — P0**

**Location:** `annotate/useItemShapes.ts:88–119`.

**Trigger and cost**

For every change to `items` or `editingId`, the reconciliation loop performs:

```ts
shape.moveToTop()
shape.visible(item.id !== editingId)
```

This happens even for unchanged shapes in unchanged order.

Moving every shape to the top ultimately restores the same ordering while performing repeated internal child-list mutations.

Depending on Konva internals, the repeated reordering can approach O(N²) work per reconciliation.

For 100 shapes and 60 slider updates, the code requests 6,000 `moveToTop()` operations.

The loop also builds an `alive` set and scans the shape map.

**Fix**

Separate content updates from structural reconciliation.

```ts
if (getShapeItem(shape) !== item) {
  setShapeItem(shape, item)
}

if (shape.visible() !== shouldBeVisible) {
  shape.visible(shouldBeVisible)
}
```

Track the previous drawable ID sequence.

Only reorder when insertion, deletion, undo or explicit reordering changes that sequence.

```ts
if (orderChanged) {
  reconcileZOrder(previousOrder, nextOrder)
}
```

For common single-item changes, update only the changed shape.

Keep the base image at the bottom and preserve draft-shape ordering.

**Risk and test**

Medium. Incorrect layer order can visibly change overlapping annotations and masks.

Test overlapping opaque masks, arrows, text, undo/redo, removal, restored unknown items and editing visibility. Assert zero z-order mutations during a pure style change.

---

## F43. Drawing and dragging invalidate a layer containing the entire screenshot

**Severity — P0 for large images**

**Location:** `annotate/Stage.tsx:160–173`, `annotate/useItemShapes.ts:75–86`, `annotate/useCreateGesture.ts:67–91`.

**Trigger and cost**

The base screenshot and all editable items share the same Konva content layer.

A draft preview calls `layerNode.batchDraw()`. Dragging a shape also invalidates that layer.

Konva can coalesce drawing requests, but the dirty layer still contains the original screenshot and every annotation.

A large image or many blur items can turn a small pointer gesture into an expensive full-layer draw.

**Fix**

Separate static and active content.

```tsx
<Layer listening={false}>
  {/* Base image */}
</Layer>

<Layer>
  {/* Committed annotations */}
</Layer>

<Layer listening={false}>
  {/* Active draft */}
</Layer>

<Layer>
  {/* Handles and crop controls */}
</Layer>
```

For existing-item drags, consider a temporary interaction layer when visual ordering permits.

Keep clipping and transforms synchronized across layers.

Measure memory usage before adding many backing canvases.

**Risk and test**

Medium to high. Blur, mask, spotlight and overlapping annotation semantics must remain identical.

Compare rendered pixels before, during and after gestures. Instrument base-layer draw counts and require no base-image redraw during an ordinary draft drag at fixed zoom.

---

## F44. Drawing previews perform geometry reads and tool construction per pointer event

**Severity — P0**

**Location:** `annotate/useCreateGesture.ts:27–33,67–83,94–104`.

**Trigger and cost**

Every pointer movement calls:

```ts
stage.container().getBoundingClientRect()
tool.create(...)
setShapeItem(...)
layerNode.batchDraw()
```

`batchDraw()` limits paint frequency. It does not limit the geometry reads, item construction or intermediate shape mutations.

At 120 Hz, these operations can occur 120 times per second.

**Fix**

Keep the most recent pointer coordinates in a ref and process the preview once per frame.

```ts
function move(event: PointerEvent) {
  latestPointer = {
    x: event.clientX,
    y: event.clientY,
  }

  if (!frame) frame = requestAnimationFrame(preview)
}
```

Cache the workspace rectangle until its layout changes.

On pointerup, calculate the final item directly from the release coordinates. Cancel pending frames on completion, pointer cancellation and unmount.

**Risk and test**

Low to medium. The final shape must reflect the release point even when it occurs before the next frame.

Test rapid press-drag-release, out-of-bounds movement, cancellation, zoom and Shift-repeat drawing.

---

## F45. Crop overlay creates React state on every transform event

**Severity — P0**

**Location:** `annotate/CropOverlay.tsx:28–39,57–112`.

**Trigger and cost**

Both crop movement and resizing call:

```ts
setLive(current())
```

`current()` returns a fresh box object.

Each event can rerender the crop subtree, reconstructing the four dimming rectangles, crop rectangle and transformer props.

This is localized to `CropNodes`, which is good, but it remains a high-frequency React interaction.

**Fix**

Keep refs to the four dimming rectangles.

```ts
function updateShade(box: Box) {
  top.current?.setAttrs(...)
  bottom.current?.setAttrs(...)
  left.current?.setAttrs(...)
  right.current?.setAttrs(...)
}
```

Schedule updates with rAF or use Konva's own batching.

Keep `onChange(box)` at gesture completion.

An intermediate improvement is to rAF-throttle `setLive()` and deduplicate identical boxes.

**Risk and test**

Medium. The shaded area must stay aligned during drag and resize.

Test all anchors, minimum crop dimensions, out-of-bounds movement, Apply, Reset and Cancel. Require one committed history entry per applied crop.

---

## F46. Inspector sliders commit complete layers for every input event

**Severity — P0**

**Location:** `annotate/Inspector.tsx:56–73,119–137,165–229`, `annotate/store.ts:234–244`, `annotate/history.ts:46–59`.

**Trigger and cost**

Each slider input:

1. Creates a new item.
2. Maps the complete items array.
3. Calls `history.commit()`.
4. Performs layer equality checks.
5. Notifies store subscribers.
6. Schedules persistence.
7. Reconciles every shape.
8. Refreshes transformer state.

History coalescing reduces undo entries. It does not reduce the number of layer updates.

**Fix**

Use an ephemeral preview for slider drags.

```ts
onInput(value) {
  previewSelectedShape(value)
  updateLocalLabel(value)
}

onCommit(value) {
  store.getState().updateItem(id, applyValue(value))
}
```

Commit the final value on pointerup, keyboard completion or blur.

A simpler first step is to coalesce updates to one per rAF and skip unchanged values.

Keep previews flushable before Done, save, navigation and tool changes.

**Risk and test**

Medium to high. A final value can be lost if the modal closes or focus moves during an adjustment.

Test mouse, touch, keyboard sliders, undo, immediate Done, Ctrl+S and interrupted gestures. Verify that one drag produces one undoable edit.

---

## F47. Store actions publish intermediate states multiple times

**Severity — P1**

**Location:** `annotate/store.ts:186–187,228–232,246–275,282–319,324–341`, `annotate/useCreateGesture.ts:103–110`.

**Trigger and cost**

Several actions call Zustand `set()` multiple times:

| Action | Potential store notifications |
|---|---:|
| Add item | 2 |
| Remove item | 2 |
| Commit empty text | 3 |
| Apply crop | 2 |
| Pick preset on selection | 2 |
| Accept suggestions | Up to 4 |
| Create and immediately edit text | Up to 4 |

React may batch renders. Zustand subscribers still process each published state.

Intermediate states can also temporarily expose inconsistent selection, editing and history data.

**Fix**

Represent each logical action as one atomic update.

```ts
addItem(item, opts) {
  set(state => ({
    history: commit(
      state.history,
      appendItem(state.history.present, item),
      opts,
    ),
    selectedId: item.id,
  }))
}
```

Create compound actions for completing gestures and accepting suggestions.

Return the original state for no-op selection, color, history and tool updates.

**Risk and test**

Medium. Preserve history grouping, text creation, tool retention and crop-mode transitions.

Subscribe directly to the store and count publications. Test single-item creation, fresh text removal, multi-mask acceptance and undo/redo.

---

## F48. Transformer is forcibly refreshed for unrelated item changes

**Severity — P1**

**Location:** `annotate/Stage.tsx:59–67`.

**Trigger and cost**

The layout effect depends on `layer.items`.

Every items-array change calls:

```ts
tr.nodes(...)
tr.forceUpdate()
tr.getLayer()?.batchDraw()
```

This occurs when the changed item is unrelated to the selected shape and when no box transformer is needed.

**Fix**

Track the actual attached shape and its geometry.

```ts
if (attached.current !== selectedShape) {
  transformer.nodes(selectedShape ? [selectedShape] : [])
  attached.current = selectedShape
}
```

Force an update only when selected geometry changes or when Konva cannot detect a relevant internal change.

Retain explicit handling for crop transitions and removed shapes.

**Risk and test**

Medium. Transformer handles can drift or disappear after undo.

Test changing another item's color, moving selected shapes, resizing, deleting and undoing. Assert no transformer refresh for unrelated edits.

---

## F49. Inspector, history buttons and redaction panels subscribe too broadly

**Severity — P1**

**Location:** `annotate/Inspector.tsx:119–151`, `annotate/Toolbar.tsx:90–106`, `annotate/RedactionPanel.tsx:36–44`, `annotate/Stage.tsx:33–41`, `annotate/store.ts:72–84`.

**Trigger and cost**

The inspector subscribes to the complete layer and searches for the selected item.

History buttons subscribe to the full history object when only two booleans are required.

Both the stage and redaction panel calculate `pendingSuggestions()` independently. When suggestions exist, each builds sets and filters all suggestions on every layer change, including unrelated style adjustments.

**Fix**

Select the smallest meaningful values.

```ts
const undoable = useEditor(s => s.history.past.length > 0)
const redoable = useEditor(s => s.history.future.length > 0)
```

Use a shared memoized selector for selected items and pending suggestions.

```ts
selectPendingSuggestions(
  redaction,
  itemMembership,
  crop,
)
```

Keep item membership stable for style-only changes. Move source dimensions, crop and preserved counts into separate inspector sections.

Memoize the suggestion list and individual rows.

**Risk and test**

Medium. Accepted suggestions must reappear after undo and respect crop changes.

Test acceptance, dismissal, deletion, undo, redo, crop changes and unrelated color changes. Count filtering calls during a slider drag.

---

## F50. Annotation text editing measures every line on every keystroke

**Severity — P0 for multiline labels**

**Location:** `annotate/TextOverlay.tsx:37–40,64–75`.

**Trigger and cost**

Each text edit performs:

```ts
const lines = value.split('\n')
const textWidth = Math.max(
  size * 0.5,
  ...lines.map(line => env.measureText(line, font)),
)
```

A 30-line label can cause 30 canvas text measurements per keystroke.

The calculation also repeats on parent stage renders during pan and zoom, even when text and font have not changed.

**Fix**

Memoize text layout independently of viewport position and scale.

```ts
const metrics = useMemo(
  () => measureLines(value, font, env),
  [value, font, env],
)
```

For long labels, cache line widths by line text and font, or recalculate only changed lines.

Keep this cache bounded.

**Risk and test**

Low. Verify font changes, multiline labels, blank lines, Unicode, plate padding, zoom and IME input. Compare overlay dimensions with final rendered text.

---

## F51. Image editor loading adds unnecessary state changes and remounts its modal shell

**Severity — P1**

**Location:** `annotate/ImageEditor.tsx:37–54,74–102,289–332`.

**Trigger and cost**

`useLoad()` initializes with `{ status: 'loading' }`, then immediately sets another fresh loading object in its effect.

When loading finishes, the loading `Shell` is replaced by `Ready`, which mounts its own `Shell`.

This repeats:

- Focus capture.
- Body overflow handling.
- Root inert management.
- Global focus listener installation.
- Focus restoration and acquisition.

Asset loading also waits for pending writes before starting image decoding, although only the stored edit read needs that ordering.

**Fix**

Keep one modal shell across loading, ready, stale and error states.

```tsx
<Shell>
  {load.status === 'ready'
    ? <ReadyContent {...load} />
    : <LoadingOrError />}
</Shell>
```

Avoid resetting an already loading state. Begin asset decoding as soon as valid metadata is available.

```ts
const assetsPromise = loadAssets(docId, info)

const storedPromise = whenWritesSettled(key)
  .then(() => getEdit(docId, name))

const [assets, stored] = await Promise.all([
  assetsPromise,
  storedPromise,
])
```

**Risk and test**

Medium. Modal focus and stale-layer protection must remain correct.

Verify one inert setup and teardown per open session, Escape while loading, failed retry, immediate reopen after saving and stale source detection.

---

# 6. Process maps

## F52. Typing a map instruction rerenders the entire interactive canvas

**Severity — P0**

**Location:** `editor/FlowView.tsx:47–50,126–130,155–169`, `editor/flow/FlowCanvas.tsx:108–116,598–724`.

**Trigger and cost**

The instruction input stores its draft in `FlowBlockView`.

Every keystroke rerenders the node-view shell and its `FlowCanvas`.

The layout and scene data are memoized by graph, but the React SVG tree, hit targets, edge components and tool callbacks are still reconstructed.

A 100-character instruction can cause 100 unnecessary canvas renders.

**Fix**

Move the instruction draft into a dedicated form.

```tsx
<MapInstruction
  onSubmit={startChange}
  disabled={!aiAvailable}
/>
```

Memoize the canvas.

```ts
export const FlowCanvas = memo(FlowCanvasImpl)
```

Keep `graph`, `active`, `editable`, `onCommit` and `onStatus` stable whenever their meaning is unchanged.

**Risk and test**

Low. Preserve instruction retention when canceling a review and clearing after acceptance.

Type 100 characters into the instruction field. Require zero canvas renders and zero scene rebuilds.

---

## F53. Scene SVG recursively reconstructs the entire drawing on interaction changes

**Severity — P1**

**Location:** `editor/flow/SceneSvg.tsx:19–32`, `editor/flow/FlowCanvas.tsx:109–110,584–601`.

**Trigger and cost**

`sceneFromLayout()` is memoized, but `SceneSvg` recursively creates React elements, validates tags and attributes, and converts SVG property names on every render.

The root additionally receives a fresh `rootExtra` object.

Selecting, pressing, releasing, connecting, opening a panel or reporting status can retraverse the scene even when the graph is unchanged.

**Fix**

Memoize the recursive scene renderer and stabilize root extras.

```ts
const SceneNode = memo(function SceneNode({ node }) {
  // Validate and render immutable node.
})
```

Keep root interaction attributes separate from static children.

```tsx
<SceneRoot dragging={dragging} connecting={connecting}>
  <MemoSceneTree tree={tree} />
</SceneRoot>
```

Precompute allowlisted attribute-name mappings once.

Retain all tag and attribute validation.

**Risk and test**

Low to medium. Avoid overwriting imperative drag transforms during unrelated React renders.

Test selection, drag, rename, source edits, AI review and invalid scene input. Count scene-node renders while toggling interaction states.

---

## F54. Canvas rendering repeatedly searches nodes and rebuilds edge geometry

**Severity — P1**

**Location:** `editor/flow/FlowCanvas.tsx:129–133,595–666,727–756`, `editor/flow/canvas.ts:71–94`.

**Trigger and cost**

The node render loop performs a linear search for each placed node.

```ts
layout.nodes.map(placed =>
  graph.nodes.find(n => n.id === placed.id)
)
```

Edge titles perform two further searches each.

Every `EdgeHit` calculates its SVG path and potentially walks its polyline twice to find the midpoint.

Complexity is approximately O(N² + EN + edge points) per canvas render.

The current map size is bounded, so this is less urgent than document-wide scans.

**Fix**

Create graph-derived lookup tables and hit geometry once.

```ts
const nodesById = useMemo(
  () => new Map(graph.nodes.map(node => [node.id, node])),
  [graph],
)

const edgeHits = useMemo(
  () => buildEdgeHits(layout.edges, nodesById),
  [layout, nodesById],
)
```

Memoize node and edge hit components. Pass stable shared handlers accepting IDs.

**Risk and test**

Low. Verify edge labels, hit targets, selected states and keyboard navigation after graph changes.

---

## F55. A simple map click creates unnecessary gesture render transitions

**Severity — P1**

**Location:** `editor/flow/FlowCanvas.tsx:114–117,154–159,323–374`, `editor/flow/canvas.ts:245–271,290–310`.

**Trigger and cost**

A simple click transitions through:

```text
idle → pressing → idle
```

The canvas also sets selection and focus.

The `pressing` state is primarily used for event handling. The visible JSX distinguishes dragging, connecting and panels.

A click can therefore cause two gesture-state updates across pointerdown and pointerup, even when the selected node was already selected.

**Fix**

Keep the complete gesture machine in `gestureRef`.

Publish only the visual projection into React.

```ts
const visible = visualGesture(next)

if (!sameVisualGesture(previousVisible, visible)) {
  setVisualGesture(visible)
}
```

Treat `pressing` as visually idle while preserving its threshold and release semantics in the state machine.

**Risk and test**

Medium. Preserve click-versus-drag behavior, pointer capture and Escape handling.

Test sub-threshold moves, double-click rename, cancel, drag start, release and lost capture. Clicking an already selected node should perform no unnecessary rendering.

---

## F56. Map drag reads the SVG transformation matrix every frame

**Severity — P0, lower priority**

**Location:** `editor/flow/FlowCanvas.tsx:224–266,294–300,330–347`.

**Trigger and cost**

The map already schedules one animation frame and updates SVG elements imperatively.

Each frame still calls:

```ts
rootRef.current?.getScreenCTM().inverse()
```

It also performs snap-cell lookup and writes snap geometry even when the snapped cell has not changed.

`getScreenCTM()` can require current layout, especially following editor or page geometry changes.

There is no evidence that graph layout or React state is recomputed on every drag move.

**Fix**

Cache the inverse matrix for the gesture when geometry is stable.

Invalidate it on scrolling, resizing, viewBox changes and editor layout changes.

Track the previous snapped cell.

```ts
if (!sameCell(cell, previousCell)) {
  updateSnapRect(cell)
  updateBlockedState(cell)
}
```

Continue updating the drag transform every frame and resolve the final drop from current coordinates.

**Risk and test**

Medium. Stale coordinate transforms can produce incorrect drops during scroll or responsive changes.

Test dragging while scrolling a mobile map, resizing, zooming the browser, occupied cells and cancellation. Profile matrix reads before committing to more complex caching.

---

## F57. Map focus management performs repeated DOM searches

**Severity — P2**

**Location:** `editor/flow/FlowCanvas.tsx:195–219,323–357`.

**Trigger and cost**

`focusNow()` queries all hit targets, scans them, focuses the match and can repeat the complete operation on the next animation frame.

Pointerdown separately searches all scene-node groups and focuses the hit target.

A single interaction can perform several DOM searches and redundant focus calls.

**Fix**

Maintain maps of keyed element refs.

```ts
const nodeHits = useRef(new Map<string, SVGGElement>())
const edgeHits = useRef(new Map<string, SVGGElement>())
```

Focus existing targets directly. Use a pending-focus ID and a layout effect only when the desired node has not yet mounted.

Cache the scene element lookup when a new scene is committed.

**Risk and test**

Low to medium. Focus restoration must remain correct after deletion, rename, graph replacement and keyboard interaction.

---

## F58. Flow insertion chooser rerenders on every captured scroll event

**Severity — P0 while open**

**Location:** `editor/flow/FlowInsert.tsx:158–213`.

**Trigger and cost**

The chooser installs:

```ts
document.addEventListener('scroll', again, true)
```

Every scroll event increments React state.

This includes scrolling other scrollable elements and potentially the chooser's own list.

Each render calls `coordsAtPos()` and rebuilds the chooser's JSX.

There is no rAF scheduling.

**Fix**

Subscribe only to relevant scroll ancestors and viewport events.

Schedule one position update per frame.

```ts
const updatePosition = () => {
  const coords = editor.view.coordsAtPos(positionRef.current)
  applyPosition(anchorRef.current, coords)
}
```

Use an imperative wrapper ref or CSS variables for geometry. Keep chooser content mounted and memoized.

Ignore scroll events whose targets are descendants of the fixed chooser.

**Risk and test**

Medium. The chooser must follow the mapped placeholder while the document moves.

Test scrolling the chooser, scrolling the document, resizing and editing elsewhere. Require zero chooser-content renders caused solely by scrolling.

---

## F59. Flow insertion repeatedly collects headings and recreates the steps graph

**Severity — P1**

**Location:** `editor/flow/FlowInsert.tsx:55,159–165`, `editor/flow/steps.ts:18–25`.

**Trigger and cost**

While the chooser is open, each editor selector evaluation can traverse root blocks through `collectStepTitles()`.

Every chooser render calls:

```ts
graphFromSteps(titles)
```

This happens even in Generate mode and while typing an AI instruction.

The closed host correctly avoids collecting titles.

**Fix**

Select only the placeholder position in the host.

Mount a `FromSteps` component when that mode is selected. Subscribe to the existing outline index or cache root heading extraction by document identity.

```ts
const steps = useMemo(
  () => graphFromSteps(titles),
  [titles],
)
```

Keep instruction input in its own component.

**Risk and test**

Low. Verify numbered heading extraction, nested heading exclusion and the 12-step preview limit. Typing an instruction should trigger zero graph generation.

---

## F60. Source editing parses the full map on every keystroke

**Severity — P1**

**Location:** `editor/flow/SourcePanel.tsx:12–17,73–83`, `editor/flow/sourceDraft.ts:33–41`.

**Trigger and cost**

The draft is correctly localized to `SourcePanel`.

However:

```ts
useMemo(() => summarise(draft), [draft])
```

still parses the complete source after each character because the dependency changes on each input.

Malformed or temporarily incomplete source is repeatedly parsed while typing.

**Fix**

Keep the textarea synchronous and defer the diagnostic component.

```ts
const deferredDraft = useDeferredValue(draft)
```

```tsx
<MemoSourceHint draft={deferredDraft} />
```

Alternatively, debounce only the hint by approximately 100–150 ms.

Apply must always validate the current immediate draft.

**Risk and test**

Low. Ensure a delayed hint never permits invalid content to be applied.

Test rapid typing followed immediately by Apply, Ctrl+Enter, Escape and invalid syntax.

---

## F61. Flow review publishes a React update for every streamed character-count delta

**Severity — P1**

**Location:** `editor/flow/flowReviewController.ts:178–188`, `editor/flow/FlowReview.tsx:134–140,275–300`.

**Trigger and cost**

Each streamed delta creates a new controller state and notifies external-store subscribers just to update the character count.

A 100-delta response can cause 100 store notifications.

The graph is correctly parsed only at completion.

**Fix**

Accumulate the count in the controller and publish progress at 5–10 Hz.

```ts
received += event.text.length
scheduleProgressPublication()
```

Deliver success, failure, stale and cancellation immediately. Clear scheduled progress on retirement.

Place the progress subscription in the small counter if needed.

**Risk and test**

Low. Verify monotonic counts, immediate terminal outcomes and no late progress after cancellation.

---

## F62. Flow review toggles rebuild scenes and repeatedly query entering nodes

**Severity — P2**

**Location:** `editor/flow/FlowReview.tsx:29–38,65–81,108–110`.

**Trigger and cost**

Switching between Original and Proposed remounts the keyed drawing.

The `useMemo()` inside `MapDrawing` is discarded on each switch.

For every added node, the entrance effect independently executes:

```ts
[...root.querySelectorAll('g[data-node]')].find(...)
```

This creates O(added nodes × scene nodes) lookup work.

**Fix**

Cache the original and proposed scene trees in the proposal-level `Ready` component.

Keep the keyed DOM remount where needed for entrance behavior.

Build one element map per entrance.

```ts
const byId = new Map(
  [...root.querySelectorAll('g[data-node]')]
    .map(el => [el.getAttribute('data-node'), el]),
)
```

**Risk and test**

Low. Verify entrance ordering, reduced motion, repeated toggles and fresh proposal state after Retry.

---

## F63. Map state synchronization effects create avoidable follow-up renders

**Severity — P2**

**Location:** `editor/FlowView.tsx:55–58`, `editor/flow/FlowCanvas.tsx:137–150,795–804`, `editor/flow/FlowReview.tsx:149–166`.

**Trigger and cost**

Examples include:

- Read-only flow views setting a new `{ kind: 'view' }` even when already in view mode.
- A rename field initially mounting without its node, then setting the initial label after the node arrives.
- Invalid gestures being cleared in an effect after rendering.
- Review state becoming visually stale and subsequently updating controller state.

These paths can create a second render after a transition.

**Fix**

Avoid resetting an already identical mode.

Mount `RenameField` only when the target node exists.

```tsx
{renameNode && (
  <RenameField key={renameNode.id} node={renameNode} />
)}
```

Derive valid visible gestures synchronously. Retain effects for actual imperative cleanup, including aborting stale AI requests.

**Risk and test**

Low to medium. Test adding and immediately renaming a node, undoing the target while a dialog is open and switching to read-only mode during review.

---

# 7. Screenshot swapping and uploads

## F64. Choosing a swap placement can execute reprojection twice

**Severity — P1**

**Location:** `editor/swap/SwapDialog.tsx:211–219,308–317`, `editor/swap/swap.ts:119–123`.

**Trigger and cost**

Each radio input registers both:

```tsx
onChange={() => pick(p.value)}
onClick={() => pick(p.value)}
```

A changed radio selection can invoke both handlers.

Both may see the same previous render's plan and call `replan()` independently.

React batching may reduce the final render count while both reprojections still execute.

**Fix**

Use one event path that supports deliberate selection of the default placement.

For example, let `onChange` handle changed choices and have `onClick` handle only confirmation of the already selected choice.

```tsx
onChange={() => pick(p.value)}
onClick={() => {
  if (plan.placement === p.value) confirmExistingPlacement()
}}
```

Make the reducer return existing state when nothing has changed.

**Risk and test**

Medium. Selecting the already-active default is currently a valid confirmation action.

Test mouse, keyboard and touch selection. Assert exactly one reprojection per changed placement and correct Replace-button behavior.

---

## F65. Swap preview performs unnecessary reprojection and oversized synchronous composition

**Severity — P1**

**Location:** `editor/swap/swap.ts:90–116`, `editor/swap/SwapDialog.tsx:57–95,280–290`.

**Trigger and cost**

An aspect-changing image with existing marks can be reprojected twice during initial planning: first Stretch, then Fit.

Both preview canvases synchronously compose in layout effects.

Their target scale is based on width alone, despite the comment describing the longest side. Tall screenshots can generate unusually large canvases even though the preview frame is height-constrained.

**Fix**

Determine the default placement through the shared aspect-change rule before projecting.

```ts
const placement = requested ?? defaultPlacement(aspectChanged)
const result = reproject(oldLayer, target, placement)
```

Use one authoritative aspect-change implementation.

Bound preview resolution by both available dimensions.

```ts
const scale = Math.min(
  1,
  maxWidth * dpr / win.w,
  maxHeight * dpr / win.h,
)
```

Draw the visible New preview first and schedule the Old preview immediately afterward if opening latency is high.

Retain both rendered canvases for instant toggling.

**Risk and test**

Medium. Verify precise aspect thresholds, carried masks, crop positioning, tall captures and rapid Old/New switching.

---

## F66. Swap loading has a request waterfall and continues obsolete work

**Severity — P1**

**Location:** `editor/swap/SwapDialog.tsx:136–155`.

**Trigger and cost**

The current load sequence waits for:

1. Old metadata.
2. Pending writes.
3. Old layer and upload.
4. Both asset loads.
5. Reprojection.

Closing the dialog sets `live = false`, but the asynchronous sequence continues until its last check.

It can still start uploads and expensive decoding after cancellation.

Development StrictMode can expose duplicate effect-driven work.

**Fix**

Run independent operations concurrently after validation.

```ts
const oldInfo = getImageInfo(docId, name)
const uploaded = uploadOnce(docId, file)

const oldAssets = oldInfo.then(info => loadAssets(docId, info))
const nextAssets = uploaded.then(info => loadAssets(docId, info))

const stored = whenWritesSettled(key)
  .then(() => getEdit(docId, name))
```

Deduplicate the upload by swap request identity. Check cancellation between asynchronous stages and support AbortSignal for obsolete reads.

Preserve the existing contract that an upload may already have completed when the user cancels.

**Risk and test**

Medium. Ensure invalid files are never uploaded, one request produces at most one upload, and a canceled dialog cannot submit a replacement.

---

## F67. Swap focus restoration can scan the entire document for 40 frames

**Severity — P2**

**Location:** `editor/swap/SwapDialog.tsx:106–121,157–172`.

**Trigger and cost**

After a swap remounts the editor, `restoreFocus()` can repeatedly query all screenshot swap buttons and scan their ancestors.

It retries for up to 40 animation frames, approximately 667 ms at 60 Hz.

If the requested image no longer exists, all attempts are wasted.

**Fix**

Maintain a document-scoped registry of mounted image action buttons.

```ts
registerSwapButton(docId, name, element)
```

Store a pending focus request when the new editor is mounting. Fulfill it as the matching button registers.

Use a bounded fallback to the editor or header when the image is unavailable.

**Risk and test**

Low. Verify focus restoration after cancel, replacement, document remount and navigation without stealing focus from a newer action.

---

## F68. Multi-image upload generates excessive transactions and serial requests

**Severity — P1**

**Location:** `editor/imageInsert.ts:107–137`, `editor/Editor.tsx:86–94`.

**Trigger and cost**

For N successful uploads, the implementation dispatches approximately:

- N placeholder-add transactions.
- N placeholder-remove transactions.
- N image insertion transactions.

Ten images can therefore generate approximately 30 editor transactions.

Uploads also run serially despite being independently uploadable.

The skipped-file calculation uses repeated `images.includes()` calls.

**Fix**

Support batch placeholder metadata.

```ts
tr.setMeta(key, { addMany: placeholders })
```

Upload with a small bounded concurrency pool, such as three concurrent requests.

Preserve the original file order when committing results.

Remove a placeholder and insert its image within the same transaction wherever possible.

Partition dropped files in one pass.

**Risk and test**

Medium to high. Concurrent completion must preserve file ordering, mapped insertion positions and existing undo behavior.

Test out-of-order responses, typing during uploads, partial failures, duplicate files and document switching. Measure transaction counts.

---

# 8. History drawer

## F69. Opening History loads the print renderer before the user requests Preview

**Severity — P1**

**Location:** `App.tsx:15–16,255–266`, `history/HistoryDrawer.tsx:27`, `history/preview.ts:8–12`.

**Trigger and cost**

The history drawer is already lazy-loaded.

However, its module imports `preview.ts`, which statically imports `@snapdoc/markdown/print`.

The supplied source identifies the print renderer and Shiki as heavy dependencies.

The default tab is Changes, so opening History may wait for preview-specific code that the user never accesses.

`Suspense fallback={null}` provides no visible feedback while loading.

Actual chunk sizes require a production bundle inspection.

**Fix**

Move the print renderer import inside `previewHtml()`.

```ts
async function previewHtml(...) {
  const { toPrintHtml } = await import('@snapdoc/markdown/print')
  // Build the preview.
}
```

Separate thumbnail helpers from print rendering.

Preload the lightweight drawer on History-button pointer intent or keyboard focus, and show an immediate drawer shell with a loading indicator.

**Risk and test**

Low. Verify production chunk boundaries, offline chunk failures, initial Changes rendering and first Preview opening.

---

## F70. History opening forces layout and a second render before paint

**Severity — P1**

**Location:** `history/HistoryDrawer.tsx:270–275`, `history/history.css:19–52`.

**Trigger and cost**

The drawer mounts closed, then explicitly reads:

```ts
void root.current?.getBoundingClientRect()
setOpen(true)
```

This intentionally forces a style/layout boundary and schedules a second render to start the entrance transition.

It occurs on every drawer opening.

**Fix**

Use CSS `@starting-style` where supported, or the existing Web Animations approach used by process maps.

```css
.hist-panel {
  opacity: 1;
  transform: none;
}

@starting-style {
  .hist-panel {
    opacity: 0;
    transform: translateX(40px);
  }
}
```

Keep closing state for the exit transition. Preserve interruption and reduced-motion behavior.

**Risk and test**

Low to medium. Verify rapid opening and closing, transition reversal, focus placement and disabled animation.

---

## F71. History close-handler identity causes repeated focus resets and listener registration

**Severity — P1**

**Location:** `App.tsx:263`, `history/HistoryDrawer.tsx:279–288,316–323`.

**Trigger and cost**

The shell supplies:

```tsx
onClose={() => setHistoryOpen(false)}
```

This creates a new callback on every shell render.

The drawer's `onClose` depends on it. Its effect then reruns:

```ts
panel.current?.focus(...)
window.addEventListener('keydown', onKey)
```

A save completing while the drawer is open can therefore:

- Rerender the drawer.
- Remove and reinstall its Escape listener.
- Move focus from a selected version or action back to the panel.

**Fix**

Stabilize `closeHistory` in the shell.

```ts
const closeHistory = useCallback(
  () => setHistoryOpen(false),
  [],
)
```

Separate initial focus from event subscription.

```ts
useEffect(() => {
  panel.current?.focus({ preventScroll: true })
}, [])
```

Use a stable listener with the latest action held in a ref if required.

Apply the same callback stabilization to `SwapDialog`, whose key listener depends on its close callback.

**Risk and test**

Low. Focus an action in History, complete a save and verify the action retains focus. Assert one Escape listener installation per mount.

---

## F72. History selection renders stale detail, then clears it, then renders new detail

**Severity — P1**

**Location:** `history/HistoryDrawer.tsx:246–254,300–335,436–474`.

**Trigger and cost**

Choosing a new version sets `selected`.

The first render can still contain the previous version's `detail`.

The selection effect then clears detail, detail errors and confirmation state. When the request resolves, it sets the new detail.

A normal version switch can therefore produce three render stages:

```text
New selection with old detail
Loading detail
New detail
```

The previous request is ignored through `live`, but it is not aborted.

**Fix**

Store detail with its request identity.

```ts
const visibleDetail =
  resource?.versionId === selected
    ? resource.data
    : null
```

Key confirmation state to the selected version, or move it into a keyed detail component.

Use AbortController for superseded detail requests and a bounded cache keyed by document, version and comparison revision.

```ts
getVersion(docId, selected, { signal })
```

**Risk and test**

Medium. A cached version comparison becomes stale when the current document changes.

Rapidly select A → B → C with responses arriving out of order. Ensure only C can display or restore, and no stale confirmation survives.

---

## F73. History timeline rerenders and reformats every version for unrelated drawer state

**Severity — P1**

**Location:** `history/HistoryDrawer.tsx:70–109,394–404,434`, `history/describe.ts:107–113`.

**Trigger and cost**

Every drawer render maps every version again.

Each row calculates statistics, creates dates, formats timestamps and constructs callbacks.

Changing the preview tab, entering restore confirmation, loading detail and changing a busy state all rebuild the timeline.

For 500 versions, a three-stage selection cycle can format approximately 1,500 rows.

**Fix**

Memoize timeline and individual rows.

```tsx
<VersionRow
  key={version.id}
  version={version}
  selected={version.id === selected}
  summary={version.id === selected ? summary : null}
  onSelect={setSelected}
/>
```

Reuse an `Intl.DateTimeFormat` instance for tooltip formatting.

Preserve unchanged version references on list refresh.

For very large histories, introduce accessible list virtualization.

**Risk and test**

Low to medium. Preserve keyboard navigation, selection announcements and scrolling to selected items.

Switch versions in a 500-entry timeline. Expect only previously selected and newly selected rows to update.

---

## F74. History performs duplicate quadratic word-diff work

**Severity — P1**

**Location:** `history/HistoryDrawer.tsx:150–154,394–402`, `history/describe.ts:156–203,238–245,266–283`.

**Trigger and cost**

The selected version summary runs:

```ts
summarizeChange(detail.diff.lines)
```

The Changes panel separately runs:

```ts
pairWordRows(foldDiff(detail.diff.lines))
```

The first paired change can undergo word-level diff twice.

Each word diff allocates a two-dimensional longest-common-subsequence table, with a budget of 160,000 word pairs **per paired line**.

Fifty pairs near that limit represent approximately eight million matrix-cell calculations.

The Changes component also computes folded rows and word rows before checking whether the diff was truncated.

**Fix**

Create one memoized diff analysis per detail.

```ts
const analysis = useMemo(
  () => analyzeVersionDiff(detail.diff),
  [detail.diff],
)
```

Return shared folded rows, word segments and summary.

Skip detailed word analysis for truncated or unchanged diffs.

Add an aggregate comparison budget across the entire version. Defer expensive analysis to a worker or calculate visible rows first.

Hoist the cache above the tab switch so returning from Preview does not recompute it.

**Risk and test**

Medium. Preserve word pairing, whitespace, folding and summary wording.

Compare output against existing fixtures, large changed paragraphs, alternating add/delete runs and truncated diffs. Measure matrix-cell counts and main-thread duration.

---

## F75. History thumbnail and preview composition is eager, synchronous and repeated

**Severity — P1**

**Location:** `history/HistoryDrawer.tsx:112–128,162–165,211–226,473`, `history/preview.ts:19–70`.

**Trigger and cost**

Every image-change row mounts a thumbnail effect immediately.

Preview uses unbounded `Promise.all()` over all version images.

Edited images call `compose()` and then:

```ts
canvas.toDataURL('image/png')
```

PNG encoding is synchronous. Base64 output also increases encoded representation size by approximately one-third before string-storage overhead.

Switching between Changes and Preview unmounts the previous component, losing its local computed results.

Closing the drawer or switching versions suppresses late state updates but does not stop the ongoing composition pipeline.

**Fix**

Use:

- A shared per-version image index.
- Viewport-aware thumbnail loading.
- A bounded image processing queue.
- A cache keyed by original hash, version layer identity and requested size.
- Cancellation checks before decoding, composition and encoding.

Prefer asynchronous `canvas.toBlob()` and managed object URLs where compatible with the sandboxed iframe.

Cache safe preview HTML or its underlying assets for the current version.

**Risk and test**

High for image correctness and privacy. A version must always display its own layer.

Test switching versions during composition, returning to Preview, failed layers, redactions, mismatched originals and object URL cleanup. Verify no repeated composition when reopening an unchanged cached preview.

---

## F76. History list fetching is serialized behind settling and repeated after no-op saves

**Severity — P1**

**Location:** `history/HistoryDrawer.tsx:300–314,358–369`, `editor/useDocSession.ts:171–176`.

**Trigger and cost**

Initial History content waits for:

```text
Pending serialization → sync flush → version list → version detail
```

The first two operations may be unnecessary when the document is already settled.

Saving a manual version always refreshes the complete list, including when `created` is false.

**Fix**

Show an existing cached timeline immediately while settling and revalidating.

Where a clean state is guaranteed, begin list loading immediately. Track pending emitter work explicitly so a temporarily Saved sync state cannot conceal unflushed edits.

After manual version creation, insert the returned version locally. Avoid a full refresh when the response confirms no changes, provided the list remains current.

Preserve authoritative comparison after settling.

**Risk and test**

Medium. A stale comparison must never underpin an incorrect restore.

Test opening History immediately after typing, opening with a clean document, offline saves and repeated manual Save version actions.

---

# 9. Export tray and job events

## F77. Collapsed export tray renders every job

**Severity — P1**

**Location:** `exports/ExportTray.tsx:124–166`, `exports/exports.css:20–29`.

**Trigger and cost**

The tray hides its panel through:

```tsx
<div hidden={!open}>
  {jobs.map(...)}
</div>
```

The hidden panel remains in the React tree.

Every tray or parent render can reconstruct every job, metadata array, status chip, progress element and retry callback.

With 100 previous exports, ordinary shell renders can rebuild 100 invisible rows.

**Fix**

Keep the accessible tray shell, toggle and live region permanently mounted.

Mount the expensive panel contents only while expanded.

```tsx
<aside>
  <QueueAnnouncement />
  {open && <ExportJobList jobs={jobs} />}
  <ExportToggle />
</aside>
```

If the panel DOM must remain present for a testing contract, keep an empty hidden panel and mount its contents conditionally.

Memoize job rows and pass a shared retry command.

**Risk and test**

Low. Verify screen-reader announcements while collapsed, automatic opening on export, job history, downloads and retry behavior. Require zero job-row renders while collapsed.

---

## F78. Every job event invalidates the entire export store and sorts unrelated jobs

**Severity — P1**

**Location:** `exports/store.ts:31–53,73–79`, `exports/ExportTray.tsx:125–129`, `exports/events.ts:67–72`.

**Trigger and cost**

`isNewer()` accepts equal positions.

Identical replayed jobs can therefore produce new job objects and a new jobs dictionary.

The tray subscribes to the complete dictionary and computes:

```ts
Object.values(jobs)
  .filter(...)
  .sort(...)
```

A job update for another document still invalidates the active tray.

For J total known jobs and K current-document jobs, each update can cost O(J + K log K).

A reconnect replay can repeat this many times.

**Fix**

Maintain a document-indexed store.

```ts
interface JobsForDocument {
  byId: Record<string, ExportJob>
  orderedIds: readonly string[]
  activeCount: number
}
```

Preserve identity for identical payloads.

```ts
if (current && equalJob(current, incoming)) return state
```

Still accept equal-position updates when relevant metadata differs.

Update ordering only for new jobs or actual ordering changes. Batch replay bursts where practical.

**Risk and test**

Medium. Retry ordering and terminal-state protection must remain correct.

Replay identical jobs 100 times. Expect zero changes after the first. Test late rendering events, enriched terminal payloads and unrelated-document events.

---

## F79. Export announcements create an additional render cycle

**Severity — P2**

**Location:** `exports/ExportTray.tsx:100–117,129`, `exports/useExporter.ts:54–65,77–83`.

**Trigger and cost**

After jobs change, `useQueueAnnouncement()`:

- Clones and reverses the jobs array.
- Scans all jobs.
- Updates the seen map.
- Sets message state when a transition deserves an announcement.

That state update rerenders the whole tray.

The exporter also scans requested IDs on every store notification, including open-state changes. A successful request separately calls `upsert`, `setOpen` and `announce`.

**Fix**

Compute announcements when merging job events, or isolate the effect in a small live-region component.

```tsx
<ExportLiveRegion docId={docId} />
```

Process changed jobs only.

Add an atomic store action for accepting a requested job and opening the tray.

Retain special handling for a completion event arriving before the POST response.

**Risk and test**

Medium. Duplicate or missing announcements are accessibility regressions.

Test cached completion, early SSE completion, repeated event replay, failures, cancellation and historical jobs. Require one completion toast per requested job.

---

## F80. Export tray publishes layout information even when desktop CSS does not use it

**Severity — P2**

**Location:** `exports/ExportTray.tsx:132–145`, `exports/exports.css:152–173`.

**Trigger and cost**

Opening the tray always installs a ResizeObserver, reads its bounding rectangle and writes a CSS variable to `document.documentElement`.

Only the narrow-screen stylesheet consumes that variable.

On mobile, repeated root-level custom-property updates can invalidate styles over a large subtree.

**Fix**

Enable the observer only while the tray is open and the screen is narrow.

Use `ResizeObserverEntry.borderBoxSize` or a suitable fallback.

Write only changed heights to the narrowest common ancestor of the affected content.

```ts
if (height !== previousHeight) {
  workspace.style.setProperty('--export-tray-h', `${height}px`)
}
```

**Risk and test**

Low. Verify the caret remains visible above the mobile tray, including after orientation changes. Desktop tray opening should produce no manuscript-padding measurement.

---

## F81. Export stream can reconnect unnecessarily on document switches

**Severity — P2**

**Location:** `App.tsx:74–75`, `exports/useExporter.ts:30–51`, `exports/events.ts:90–101`.

**Trigger and cost**

The stream subscription depends on whether `docId` is non-null.

`Shell` supplies the ready document ID. During document switching, `ready` temporarily becomes null.

This can disconnect the only subscriber, close the EventSource and reopen it once the new document is ready.

The reconnect can trigger a job replay and another full list fetch.

**Fix**

Own the shared stream at a stable application-level export service while the workspace is active.

```ts
useEffect(() => subscribeJobEvents(handleJob), [])
```

Keep the per-document list fetch separate.

If the stream must close when no document is open, delay closure briefly to bridge normal document transitions.

Cache recently loaded per-document job lists and revalidate deliberately.

**Risk and test**

Low to medium. Verify no duplicate EventSources, correct reconnect after genuine failure and uninterrupted job completion during navigation.

---

# 10. Bundle, loading and paint

## F82. Full annotation editor and Konva are statically reachable at startup

**Severity — P2, highest bundle priority**

**Location:** `App.tsx:8`, `annotate/index.ts:2–6`, `annotate/ImageEditor.tsx:13–24`, `annotate/Stage.tsx:9–21`, `editor/ImageView.tsx:4`.

**Trigger and cost**

The application imports `ImageEditor` statically.

Its dependency graph includes `react-konva`, the stage, crop controls, inspector, annotation history, toolbar, redaction UI and annotation CSS.

Users opening a text-only document pay for the eager dependency graph despite never opening the screenshot editor.

The annotation barrel is also imported by `ImageView`, creating another dependency path that should be checked after splitting.

**Fix**

Load the editor modal dynamically.

```ts
const loadImageEditor = () => import('./annotate/ImageEditor')

const ImageEditor = lazy(() =>
  loadImageEditor().then(m => ({ default: m.ImageEditor })),
)
```

Import read-only image components directly.

```ts
import { AnnotatedImage } from '../annotate/AnnotatedImage'
```

Keep Konva-specific modules out of the read-only path.

Preload the modal chunk on edit-button hover, focus or pointer intent. Show an immediate modal loading surface on click.

**Risk and test**

Low to medium. Verify first-open responsiveness, CSS loading and chunk errors.

Inspect the production bundle graph. A text-only initial load should contain no Konva or full annotation-editor modules through this dependency path.

---

## F83. Interactive process-map editing and AI proposal modules load eagerly

**Severity — P2**

**Location:** `editor/extensions.ts:13–19`, `editor/FlowView.tsx:10–18`, `editor/Editor.tsx:14–15`, `editor/flow/FlowInsert.tsx:11–19`.

**Trigger and cost**

The node-view registration statically imports the entire interactive map canvas, source panel and flow review.

`FlowInsertHost` also statically imports the chooser and AI review.

A document without maps still has these features in its startup dependency graph.

Additionally, every valid editable flow block mounts the interactive canvas even when inactive.

**Fix**

Keep a lightweight node-view shell.

Dynamically import:

- `FlowCanvas`.
- `SourcePanel`.
- `FlowReview`.
- The full Flow insertion chooser.

Keep the lightweight placeholder subscription eager.

Separate static display rendering from editing behavior where beneficial. For inactive maps, use a cached static scene and upgrade on focus or pointer intent.

Ensure the first interaction remains available during upgrading.

**Risk and test**

Medium. Lazy activation can lose the first click or keyboard action.

Test first pointerdown, initial drag, keyboard focus, slash insertion, raw-source fallback and reduced motion. Verify map-free startup excludes interactive map UI chunks.

---

## F84. Swap dialog and swap-specific styles load before any swap

**Severity — P2**

**Location:** `App.tsx:11–13`, `editor/ImageView.tsx:7–9`, `editor/swap/swap.ts:13`, `editor/swap/SwapDialog.tsx:13–39`.

**Trigger and cost**

The swap dialog is statically imported.

Even after making the dialog lazy, `ImageView` imports `SWAP_ACCEPT` from a module containing reprojection logic, and the complete swap stylesheet.

`App` also imports `asRestoreResult` from that module.

Actual removal depends on bundler tree-shaking.

**Fix**

Split lightweight constants and response conversion from the heavy planning module.

```ts
swap/constants.ts
swap/result.ts
swap/SwapDialog.tsx
swap/planning.ts
```

Keep only the image action's small styles in the eager editor stylesheet.

Lazy-load the dialog and preload it when the user activates the file picker.

**Risk and test**

Low. Verify MIME filtering, swap placement, preview styles and first-open latency.

---

## F85. AI review and export panel code are eagerly imported

**Severity — P2**

**Location:** `editor/Editor.tsx:6–10`, `editor/Toolbar.tsx:6`, `editor/ai/useAiReview.ts:10–13`, `App.tsx:14`, `exports/index.ts:1–3`.

**Trigger and cost**

The root editor imports the AI review controller, replacement validation and review card even when AI is disabled.

The export tray's entire job panel loads up front despite initially being collapsed.

These are secondary bundle opportunities after annotation and flow editing.

**Fix**

Keep the lightweight AI status chip, availability selector and keyboard bridge eager.

Load review UI and execution code when availability and user intent warrant it. Extract constants such as shared error messages into lightweight modules to avoid accidental eager dependencies through flow review.

Keep the export button, stream subscription, toggle and accessible live region eager. Lazy-load the full job panel.

**Risk and test**

Medium. AI keyboard shortcuts, streamed result delivery and export completion must work before optional chunks finish loading.

Test disabled AI, demo AI, immediate Ctrl+J, export cache hits and first-open tray behavior.

---

## F86. Font imports overlap and application-wide font loading can be narrowed

**Severity — P2**

**Location:** `main.tsx:3–7`, `App.tsx:3–6`, `annotate/useImageAssets.ts:60–70`.

**Trigger and cost**

Inter 500 and 700 CSS are imported in both entry files.

A modern bundler will generally deduplicate identical modules. Duplicate imports do not establish duplicate font downloads.

The broader startup stylesheet still declares multiple font weights, italic faces and two font families.

**Fix**

Consolidate ownership of font imports in the entry point.

Review which font subsets and weights the application actually requires. Prioritize the body and heading faces. Defer optional faces only when doing so preserves editor layout and annotation text accuracy.

Keep the annotation font readiness guarantee.

**Risk and test**

Low to medium. Font metric changes can shift headings and alter annotation bounds.

Inspect cold-load font requests and compare visual snapshots of prose, code, flow labels and annotation text.

---

## F87. Screenshot shadows and large painted surfaces warrant targeted paint reduction

**Severity — P2**

**Location:** `editor/editor.css:360–403`, `index.css:41–42`, `annotate/annotate.css:101–106`, `history/history.css:27–43`.

**Trigger and cost**

Document screenshots have a static shadow and an additional hover shadow on a pseudo-element.

Large screenshot collections can increase rasterization and scrolling paint costs, particularly on mobile or high-DPI displays.

The hover effect already animates opacity, which is appropriate.

No large continuously animated blur filter or repeated layout-property CSS animation is evident in the supplied styles.

**Fix**

Profile paint and rasterization before changing the visual design.

If screenshot shadow painting is expensive:

- Reduce shadow blur radius on mobile.
- Disable the secondary lift effect on constrained devices.
- Apply paint containment to suitable noneditable image internals.
- Keep visual changes limited to opacity or transforms.

Avoid forcing every screenshot onto its own permanent GPU layer.

**Risk and test**

Low. Verify shadows, focus outlines, side-note clipping and scroll smoothness using paint flashing and a screenshot-heavy document.

---

# 11. Additional event-cycle cleanup

## F88. Toast dismissal timers cause unnecessary local renders after dismissal or eviction

**Severity — P2**

**Location:** `shell/Toast.tsx:21–35`.

**Trigger and cost**

A manual dismissal does not cancel its scheduled timeout.

When the timeout eventually fires:

```ts
all.filter(t => t.id !== id)
```

creates a new array even if the toast is already gone.

The same happens for toasts evicted by the four-item limit.

This produces a redundant provider render. The context API is stable, so there is no strong evidence of a shell-wide toast cascade.

**Fix**

Track outstanding timeouts by toast ID and clear them on manual dismissal, eviction and unmount.

Return the existing array when the ID is absent.

```ts
setItems(items =>
  items.some(item => item.id === id)
    ? items.filter(item => item.id !== id)
    : items,
)
```

**Risk and test**

Low. Use fake timers to verify manual dismissal, queue eviction, automatic dismissal and provider unmount.

---

## F89. Placeholder plugins map unchanged decoration sets for irrelevant transactions

**Severity — P2**

**Location:** `editor/imageInsert.ts:22–40`, `editor/flow/insert.ts:32–48`, `editor/slash/state.ts:38–54`.

**Trigger and cost**

The placeholder plugins call `previous.map()` on transactions even when the document has not changed.

ProseMirror may internally return early for empty mappings, so this is a small optimization.

The open slash plugin also resolves positions and reconstructs its query on unrelated metadata transactions.

**Fix**

Return the existing state for transactions that cannot affect it.

```ts
if (!tr.docChanged && !meta) return previous
```

For slash state, retain selection checks when the selection actually changed.

```ts
if (!tr.docChanged && !tr.selectionSet && !meta) {
  return previous
}
```

Handle relevant metadata first.

**Risk and test**

Low. Test simultaneous uploads, slash navigation, placeholder removal, selection changes and appended transactions.

---

## F90. Tab focus traps repeatedly enumerate all visible controls

**Severity — P2**

**Location:** `history/HistoryDrawer.tsx:341–356`, `annotate/ImageEditor.tsx:103–114`, `editor/swap/SwapDialog.tsx:194–209`.

**Trigger and cost**

Every Tab press queries all focusable descendants and filters them through `offsetParent`.

This is particularly costly in History, where every version is a button.

Geometry reads can require layout after preceding changes.

**Fix**

Use focus sentinels at the start and end of each modal, or a shared focus-scope implementation with proper disabled and hidden-element handling.

Keep programmatic initial focus and restoration separate.

For small dialogs, retain the existing implementation unless profiling reveals a problem.

**Risk and test**

Medium for accessibility. Test forward and reverse tabbing, dynamically disabled controls, iframes, restore confirmation and focus return.

---

# 12. Expected interaction costs after optimization

These are proposed acceptance targets, not measured performance results.

| Interaction | Current inferred behavior | Target |
|---|---|---|
| Ordinary paragraph keystroke | Document scans, possible downstream outline remount | Zero full-document outline and decoration scans |
| Selection-only transaction | Decoration and selector work | Zero serialization and full-document traversal |
| Typing above 100 headings | Up to 99 downstream row remounts | Zero unchanged-row remounts |
| Steady scroll | Geometry reads for every heading per frame | Cached offsets and binary search |
| Normal isolated save | Up to four broad shell render opportunities | Zero editor-wrapper renders |
| Body-only save | One PUT and one list GET | One PUT, zero list GETs |
| Slash row hover | One ProseMirror transaction per changed row | Zero editor transactions |
| AI preview delta | Editor-wide state update | Card-only update, frame-bounded |
| Annotation pan | One store update per input event | At most one effective update per frame |
| Annotation slider | Full layer update per value | Local preview and one settled commit |
| Shape style change | Every shape reordered | Zero z-order mutations |
| Map instruction typing | Canvas render per character | Zero canvas renders |
| Collapsed export tray | All job rows reconciled | Zero job-row renders |
| History version switch | Up to three detail render stages | Immediate loading or cached data, then one result |
| Screenshot-heavy document open | All edited screenshots begin planning | Visible and near-visible screenshots prioritized |

## Recommended performance verification suite

Use a production profiling build for timings. Keep development StrictMode enabled for correctness and cleanup testing.

### Representative datasets

| Dataset | Purpose |
|---|---|
| 100 headings, 2,000 body blocks | Outline and editor transaction performance |
| 200,000-character Markdown document | Serialization and AI validation |
| 50 screenshots, including edited 4K captures | Decoding, layout and composition |
| 200 annotation items, including blur and masks | Konva reconciliation and slider performance |
| 10 embedded process maps | Node-view and AI availability updates |
| 500 history versions | Timeline, focus and diff performance |
| 200 export jobs across several documents | Store filtering and hidden rendering |

### Instrumentation

Measure these separately:

- React Profiler commits for `Shell`, `Editor`, `Toolbar`, `Outline`, `EditorStage`, `FlowCanvas`, `HistoryDrawer` and `ExportTray`.
- ProseMirror transaction counts, separated into document, selection and metadata transactions.
- Calls and duration for `headingsOf`, decoration construction, `getJSON`, `pmToMarkdown`, `compose`, `place` and `sceneFromLayout`.
- Zustand notifications and expensive selector invocation counts.
- Geometry reads and forced-layout duration.
- Konva layer draws and z-order mutations.
- Network request counts, including canceled and duplicated requests.
- Long tasks, frame duration, memory growth and image decoding concurrency.
- Production initial JavaScript and CSS chunk composition.

### Suggested budgets

These are engineering targets.

- Ordinary typing should keep application-controlled synchronous work below **4 ms at p95** on the target desktop hardware.
- Continuous pointer interactions should remain within **16.7 ms per frame at 60 Hz**, with a preferred application work budget below 8 ms.
- At 120 Hz, aim for less than **8.3 ms total frame time**.
- No editor remount during autosave.
- No full-document scan for selection-only transactions.
- No redundant document-list GET after an ordinary body-text save.
- No hidden export job rendering.
- No unredacted fallback during image loading or composition failure.

---

# Ranked top 10

Ranking considers interaction frequency, likely user-visible impact, scalability and implementation risk.

| Rank | Finding | Change | Severity | Expected impact | Risk |
|---:|---|---|---|---|---|
| 1 | F01 | Remove full-document code decoration scans | P0 | Very high across typing and selection | Medium |
| 2 | F02–F03 | Maintain an incremental outline with stable row identities | P0 | Very high in long documents | Medium–high |
| 3 | F04–F07 | Cache heading geometry and isolate outline rows and subscriptions | P0 | Very high for scrolling | Medium |
| 4 | F13–F17 | Isolate editor from shell and save state, eliminate automatic list refetch | P1 | Very high across ordinary editing | Low–medium |
| 5 | F42, F46, F48 | Stop full Konva reordering and commit slider edits at gesture boundaries | P0 | Very high for annotation | Medium |
| 6 | F36–F39, F43–F45 | Frame-batch annotation pan, zoom, previews and isolate static drawing | P0 | Very high for pointer responsiveness | Medium |
| 7 | F08–F11, F21–F22 | Reduce editor selector work and remove slash-hover transactions | P0 | High across typing and menus | Medium |
| 8 | F18–F19 | Reduce complete Markdown serialization frequency and redundant encoding | P0 | High for large documents | Medium–high |
| 9 | F28–F34 | Lazy-load edited screenshots, cache metadata and avoid hidden composition | P1 | High for screenshot-heavy documents | Medium–high |
| 10 | F24–F25, F52–F53 | Isolate AI streaming and map input from expensive editor and SVG trees | P0 | High during AI and map editing | Low–medium |

For the first implementation pass, I would ship ranks 1–4 together. They address the core experience of writing, navigating and saving documents, and remove several independent sources of repeated work before optimizing individual UI components.

# Don't bother

These areas already have sensible implementations or offer limited performance returns.

- **Rebuilding the editor extensions.** `Editor.tsx:79` already initializes them once per editor mount.
- **Replacing the emitter outright.** It already prevents unconditional full serialization on every transaction. Tune and optimize it while preserving synchronous flush.
- **Removing the two history-isolation dispatches.** `flow/commit.ts` and `ai/replacement.ts` deliberately isolate undo groups. Make metadata transactions cheap instead.
- **Rewriting process-map drag handling.** `FlowCanvas.tsx` already uses refs, pointer capture, rAF scheduling and imperative transforms. Its React work is concentrated at gesture transitions.
- **Replacing Zustand.** The annotation context and store identities are stable. Narrow selectors and eliminate redundant publications.
- **Memoizing every icon and button.** Prevent the expensive parent renders first.
- **Removing all CSS shadows and transitions.** Most animation already uses transforms and opacity. Target measured paint bottlenecks.
- **Making the annotation wheel listener passive.** It intentionally prevents default scrolling and zooming. Batch its work while keeping cancellation available.
- **Removing the shared export EventSource.** The shared stream is useful. Improve its lifetime and store update handling.
- **Lazy-loading browser Tesseract.** No browser Tesseract import appears in the supplied source. OCR is requested through a server endpoint.
- **Adding custom React node-view comparators everywhere.** The source does not demonstrate that every image, raw node or flow node rerenders on unrelated transactions. Profile actual node-view updates before overriding Tiptap's update behavior.
- **Disabling StrictMode.** Its development-only checks can expose duplicate effects. Fix the effects and measure production behavior separately.
- **Increasing server performance first.** The measured endpoint timings are already small. Eliminating frontend work and unnecessary requests has substantially greater potential here.