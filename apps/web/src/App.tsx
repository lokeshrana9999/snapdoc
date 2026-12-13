import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { ImageName, ReplaceImageRequest, ReplaceImageResponse, RestoreResponse, VersionSummary } from '@snapdoc/contracts';
import '@fontsource/inter/500.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/400-italic.css';
import '@fontsource/jetbrains-mono/500.css';
import { createVersion, replaceImage, restoreVersion } from './api';
import { loadImageEditor } from './annotate/loadImageEditor';
// The editor modal's stylesheet stays with the page's: the loading frame below uses it, and a late
// stylesheet would change the order of the cascade. Only the modal's code is loaded on demand.
import './annotate/annotate.css';
import { Editor } from './editor/Editor';
import { useDocSession } from './editor/useDocSession';
import { loadSwapDialog } from './editor/swap/loadSwapDialog';
import { asRestoreResult } from './editor/swap/result';
import { onSwapRequest, type SwapRequest } from './editor/swap/swapBus';
import { ExportButton, ExportTray, useExporter } from './exports';
// Loaded on demand, none of it needed for the first paint: the image editor (konva, react-konva and
// the whole editing UI), the swap dialog (reprojection and previews) and the history drawer (its
// preview pulls in the print renderer, and Shiki for code blocks).
const ImageEditor = lazy(() => loadImageEditor().then((m) => ({ default: m.ImageEditor })));
const SwapDialog = lazy(() => loadSwapDialog().then((m) => ({ default: m.SwapDialog })));
const loadHistory = () => import('./history');
const HistoryDrawer = lazy(() => loadHistory().then((m) => ({ default: m.HistoryDrawer })));
/** Start loading the drawer when the pointer or focus reaches the History button, before the click. */
const preloadHistory = () => void loadHistory().catch(() => undefined);
import './shell/shell.css';
import { Banner } from './shell/Banner';
import { Icon } from './shell/Icon';
import { Sidebar } from './shell/Sidebar';
import { ToastProvider, useToast } from './shell/Toast';
import { TopBar } from './shell/TopBar';
import { navigateToDoc, useDocRoute } from './shell/useDocRoute';
import { useFileDropGuard } from './shell/useFileDropGuard';
import { useDocList, useSaveStatus, type DocSync } from './sync';
import type { HistoryDrawerProps } from './history';
import { perfRender } from './perf';

/**
 * State that belongs to one open document: it reads as null once another document (another `owner`,
 * the open document's sync) is open, and so needs no effect to reset it (an effect would cost a
 * second render on every document switch). The setter is stable and files the value under the
 * owner of the latest render.
 */
function useOwned<T>(owner: object | null): [T | null, (value: T | null) => void] {
  const [held, setHeld] = useState<{ owner: object | null; value: T } | null>(null);
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const set = useCallback((value: T | null) => setHeld(value === null ? null : { owner: ownerRef.current, value }), []);
  return [held && held.owner === owner ? held.value : null, set];
}

/**
 * History needs to know whether there is unsaved work; only this wrapper (mounted while History is
 * open) follows the save status, so `Shell` and the editor never re-render for it.
 */
function ConnectedHistoryDrawer({ sync, ...props }: Omit<HistoryDrawerProps, 'hasUnsavedChanges'> & { sync: DocSync }) {
  const status = useSaveStatus(sync);
  return <HistoryDrawer {...props} hasUnsavedChanges={status !== 'saved'} />;
}

/**
 * What the image editor shows while its chunk loads: the editor's own loading frame (same full-screen
 * surface and text as "Loading image…" in ImageEditor), so opening an image looks the same as before
 * even on the first open. It is a status, not a dialog: the editor's dialog (focus trap, inert page)
 * takes over when the code arrives.
 */
function ImageEditorLoading({ label }: { label: string }) {
  return (
    <div className="snap-an" role="status" aria-label={label}>
      <div className="snap-an-center">
        <p className="t-body">Loading image…</p>
      </div>
    </div>
  );
}

const formatTime = (ms: number) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function Shell() {
  perfRender('Shell');
  useFileDropGuard();
  const renameRef = useRef<((title: string) => void) | null>(null);
  const routeId = useDocRoute();
  const { docs, error, store: docList } = useDocList();
  const { refresh, applySaved } = docList;
  const activeId = routeId ?? docs?.[0]?.id ?? null;
  const deletedId = useRef<string | null>(null);
  // A saved edit can change the title (first heading): the list is patched from what was saved, not refetched.
  const controls = useDocSession(activeId, applySaved);
  const { session } = controls;
  const ready = session.status === 'ready' && session.docId === activeId ? session : null;
  // Overlay state belongs to the open document (the `ready` sync): another document reads it as null.
  const owner = ready?.sync ?? null;
  const [editing, setEditing] = useOwned<{ name: ImageName; alt: string }>(owner);
  const [historyOpen, setHistoryOpen] = useOwned<true>(owner);
  /** The header slot the editor's Outline button is portalled into when the window is 1000 px or narrower. */
  const [outlineSlot, setOutlineSlot] = useState<HTMLElement | null>(null);
  /** The last restore, offered for Undo until dismissed or the document changes. */
  const [restored, setRestored] = useOwned<{ undoVersionId: string; when: string; kind: 'restore' | 'swap' }>(owner);
  /** A picture chosen for "Swap image", waiting in the Swap screenshot dialog. */
  const [swapping, setSwapping] = useOwned<SwapRequest>(owner);
  const [undoing, setUndoing] = useState(false);
  const toast = useToast();

  // Land on the first document, and leave a stale or invalid hash behind.
  useEffect(() => {
    if (routeId && deletedId.current === routeId && docs && !docs.some(d => d.id === routeId)) {
      deletedId.current = null;
      if (docs[0]) navigateToDoc(docs[0].id, { replace: true });
      else window.location.replace('#');
    } else if (!routeId && docs?.[0]) navigateToDoc(docs[0].id, { replace: true });
  }, [routeId, docs]);

  const exporter = useExporter(ready?.docId ?? null, ready?.sync ?? null, controls.flushPending);
  useEffect(() => onSwapRequest(setSwapping), [setSwapping]);

  const { settle, applyRestore } = controls;
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  /** While true the editor takes no typing: nothing can land between "send pending edits" and the restore. */
  const [restoring, setRestoring] = useState(false);

  /**
   * Restore a version of the open document: lock the editor, send what was typed, restore, load the
   * result. Returns null when the user switched documents meanwhile (the result is then not applied).
   */
  const runRestore = useCallback(async (versionId: string): Promise<RestoreResponse | null> => {
    if (!ready) throw new Error('no document is open');
    const { docId } = ready;
    setRestoring(true);
    try {
      if (!(await settle())) throw new Error('your latest changes are not saved yet');
      const result = await restoreVersion(docId, versionId);
      // The response holds the new rev, updatedAt and text: the list row is patched from it, no refetch.
      applySaved(docId, result, { touch: true });
      if (activeRef.current !== docId) return null;
      // Nothing changed on the server: keep the editor (and its undo history) as it is.
      if (result.changed) await applyRestore(result);
      return result;
    } finally {
      setRestoring(false);
    }
  }, [ready, settle, applyRestore, applySaved]);

  const onRestored = useCallback((result: RestoreResponse, from: VersionSummary) => {
    setHistoryOpen(null);
    if (result.changed) setRestored({ undoVersionId: result.undoVersionId, when: from.createdAt, kind: 'restore' });
    else toast.show('The document already matches that version');
  }, [toast, setHistoryOpen, setRestored]);

  const undoRestore = useCallback(async () => {
    if (!restored) return;
    setUndoing(true);
    try {
      if (await runRestore(restored.undoVersionId)) {
        setRestored(null);
        toast.show(restored.kind === 'swap' ? 'Swap undone' : 'Restore undone');
      }
    } catch (e) {
      toast.show(`Could not undo the ${restored.kind === 'swap' ? 'swap' : 'restore'}: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setUndoing(false);
    }
  }, [restored, runRestore, toast, setRestored]);

  /**
   * Swap a screenshot: the same lock as a restore (nothing typed between "send pending edits" and the
   * write), the saved revision as `baseRev`, then the server's markdown is adopted by the restore path
   * and the banner offers Undo (restoring the version the server recorded before the swap).
   */
  const runSwap = useCallback(async (name: ImageName, build: (baseRev: number) => ReplaceImageRequest): Promise<ReplaceImageResponse | null> => {
    if (!ready) throw new Error('no document is open');
    const { docId, sync } = ready;
    setRestoring(true);
    try {
      if (!(await settle())) throw new Error('your latest changes are not saved yet');
      const request = build(sync.getState().rev);
      const result = await replaceImage(docId, name, request);
      applySaved(docId, result, { touch: true }); // rev, updatedAt and text are in the response: no refetch
      if (activeRef.current !== docId) return null;
      await applyRestore(asRestoreResult(result, request.layer));
      setRestored({ undoVersionId: result.undoVersionId, when: result.version.createdAt, kind: 'swap' });
      return result;
    } finally {
      setRestoring(false);
    }
  }, [ready, settle, applyRestore, applySaved, setRestored]);

  /** Closing the image editor after a change is a natural checkpoint: version text and image together. */
  const closeImageEditor = useCallback((wrote: boolean) => {
    setEditing(null);
    if (!wrote || !ready) return;
    const { docId } = ready;
    void (async () => {
      if (await settle()) await createVersion(docId, { kind: 'auto', label: 'image edit' });
    })().catch((e: unknown) => console.warn('[history] auto-version after image edit failed', e));
  }, [ready, settle, setEditing]);

  const title = docs?.find((d) => d.id === activeId)?.title ?? activeId ?? 'snapdoc';
  useEffect(() => {
    document.title = `${title} - snapdoc`;
  }, [title]);

  // Stable handlers: the props that reach the editor and the header must not change between renders.
  const editImage = useCallback((name: ImageName, alt: string) => setEditing({ name, alt }), [setEditing]);
  const openHistory = useCallback(() => setHistoryOpen(true), [setHistoryOpen]);
  const closeHistory = useCallback(() => setHistoryOpen(null), [setHistoryOpen]);
  const closeSwap = useCallback(() => setSwapping(null), [setSwapping]);

  return (
    <div className="snap-shell">
      <TopBar
        title={title}
        sync={owner}
        documents={<Sidebar docs={docs} error={error} activeId={activeId} onRetry={refresh} deletedId={deletedId} settle={settle} renameRef={renameRef} />}
        outlineSlotRef={setOutlineSlot}
      >
        <button
          type="button"
          aria-label="History"
          disabled={!ready}
          onClick={openHistory}
          onPointerEnter={preloadHistory}
          onFocus={preloadHistory}
          className="t-btn snap-collapse"
        >
          <Icon name="clock" />
          <span className="snap-lbl">History</span>
        </button>
        <ExportButton exporter={exporter} />
      </TopBar>
      <main className="snap-main">
        {ready && restored && (
          <Banner
            tone="info"
            actions={[
              { label: undoing ? 'Undoing…' : 'Undo', primary: true, onClick: () => void (!undoing && undoRestore()) },
              { label: 'Dismiss', onClick: () => setRestored(null) },
            ]}
          >
            {restored.kind === 'swap'
              ? 'Swapped the screenshot. The previous image and marks were saved as a version.'
              : `Restored the version from ${formatTime(Date.parse(restored.when))}. Your previous state was saved as a version.`}
          </Banner>
        )}
        {ready?.staleDraft && (
          <Banner
            tone="warn"
            actions={[
              { label: 'Restore', primary: true, onClick: controls.restoreStaleDraft },
              { label: 'Discard', onClick: controls.discardStaleDraft },
            ]}
          >
            Restore unsaved changes from {formatTime(ready.staleDraft.savedAt)}? They were made before this document was last saved.
          </Banner>
        )}
        {ready?.conflict && (
          <Banner
            tone="danger"
            actions={[
              { label: 'Keep mine', primary: true, onClick: controls.keepMine },
              { label: 'Use theirs', onClick: controls.acceptTheirs },
            ]}
          >
            This document changed in another tab. Your last save attempt was kept as a version.
          </Banner>
        )}
        {ready && (
          <Editor
            key={`${ready.docId}:${ready.load.n}`}
            docId={ready.docId}
            sync={ready.sync}
            markdown={ready.load.markdown}
            setPending={controls.setPending}
            onEditImage={editImage}
            readOnly={restoring}
            renameRef={renameRef}
            outlineSlot={outlineSlot}
          />
        )}
        {session.status === 'loading' && <p className="snap-message">Opening document...</p>}
        {session.status === 'error' && (
          <div className="snap-message snap-message--error">
            <Icon name="alert" /> Could not open this document: {session.message}{' '}
            <button type="button" onClick={controls.retry}>
              Try again
            </button>
          </div>
        )}
        {!activeId && !error && docs?.length === 0 && <p className="snap-message">No documents yet.</p>}
      </main>
      {ready && <ExportTray docId={ready.docId} exporter={exporter} title={title} />}
      {ready && swapping && (
        // The chunk is requested when "Swap image" is clicked, before the file picker closes, so
        // this boundary is normally never seen.
        <Suspense fallback={null}>
          <SwapDialog docId={ready.docId} request={swapping} replace={runSwap} onClose={closeSwap} />
        </Suspense>
      )}
      {ready && editing && (
        <Suspense fallback={<ImageEditorLoading label={`Edit image ${editing.alt || editing.name}`} />}>
          <ImageEditor docId={ready.docId} name={editing.name} alt={editing.alt} onClose={closeImageEditor} />
        </Suspense>
      )}
      {ready && historyOpen && (
        <Suspense fallback={null}>
          <ConnectedHistoryDrawer
            sync={ready.sync}
            docId={ready.docId}
            title={title}
            settle={settle}
            restore={runRestore}
            onClose={closeHistory}
            onRestored={onRestored}
          />
        </Suspense>
      )}
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}
