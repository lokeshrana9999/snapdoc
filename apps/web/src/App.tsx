import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { DocSummary, ImageName, ReplaceImageRequest, ReplaceImageResponse, RestoreResponse, VersionSummary } from '@snapdoc/contracts';
import '@fontsource/inter/500.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/400-italic.css';
import '@fontsource/jetbrains-mono/500.css';
import { createVersion, listDocs, replaceImage, restoreVersion } from './api';
import { ImageEditor } from './annotate';
import { Editor } from './editor/Editor';
import { useDocSession } from './editor/useDocSession';
import { SwapDialog } from './editor/swap/SwapDialog';
import { asRestoreResult } from './editor/swap/swap';
import { onSwapRequest, type SwapRequest } from './editor/swap/swapBus';
import { ExportButton, ExportTray, useExporter } from './exports';
// Loaded on first open: the preview pulls in the print renderer (and Shiki for code blocks).
const HistoryDrawer = lazy(() => import('./history').then((m) => ({ default: m.HistoryDrawer })));
import './shell/shell.css';
import { Banner } from './shell/Banner';
import { Icon } from './shell/Icon';
import { Sidebar } from './shell/Sidebar';
import { ToastProvider, useToast } from './shell/Toast';
import { TopBar } from './shell/TopBar';
import { navigateToDoc, useDocRoute } from './shell/useDocRoute';
import { useFileDropGuard } from './shell/useFileDropGuard';
import { useSaveState } from './sync';
import { perfRender } from './perf';

function useDocList() {
  const [docs, setDocs] = useState<DocSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current; // an older, slower response must not overwrite a newer list
    listDocs().then(
      (list) => {
        if (mine !== latest.current) return;
        setError(null);
        setDocs(list);
      },
      (e: unknown) => {
        if (mine !== latest.current) return;
        setError(e instanceof Error ? `Could not load documents (${e.message}).` : 'Could not load documents.');
      },
    );
  }, []);
  useEffect(refresh, [refresh]);
  return { docs, error, refresh };
}

const formatTime = (ms: number) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function Shell() {
  perfRender('Shell');
  useFileDropGuard();
  const routeId = useDocRoute();
  const { docs, error, refresh } = useDocList();
  const activeId = routeId ?? docs?.[0]?.id ?? null;
  const controls = useDocSession(activeId);
  const { session } = controls;
  const [editing, setEditing] = useState<{ name: ImageName; alt: string } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  /** The header slot the editor's Outline button is portalled into when the window is 1000 px or narrower. */
  const [outlineSlot, setOutlineSlot] = useState<HTMLElement | null>(null);
  /** The last restore, offered for Undo until dismissed or the document changes. */
  const [restored, setRestored] = useState<{ undoVersionId: string; when: string; kind: 'restore' | 'swap' } | null>(null);
  /** A picture chosen for "Swap image", waiting in the Swap screenshot dialog. */
  const [swapping, setSwapping] = useState<SwapRequest | null>(null);
  const [undoing, setUndoing] = useState(false);
  const toast = useToast();

  // Land on the first document, and leave a stale or invalid hash behind.
  useEffect(() => {
    if (!routeId && docs?.[0]) navigateToDoc(docs[0].id, { replace: true });
  }, [routeId, docs]);

  const ready = session.status === 'ready' && session.docId === activeId ? session : null;
  const exporter = useExporter(ready?.docId ?? null, ready?.sync ?? null, controls.flushPending);
  const saveState = useSaveState(ready?.sync ?? null);
  // A saved edit can change the title (first heading): refresh the list when a save lands.
  useEffect(() => {
    if (saveState.lastSavedAt) refresh();
  }, [saveState.lastSavedAt, refresh]);
  useEffect(() => {
    setEditing(null);
    setHistoryOpen(false);
    setRestored(null);
    setSwapping(null);
  }, [activeId]);
  useEffect(() => onSwapRequest(setSwapping), []);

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
      if (activeRef.current !== docId) return null;
      // Nothing changed on the server: keep the editor (and its undo history) as it is.
      if (result.changed) await applyRestore(result);
      refresh();
      return result;
    } finally {
      setRestoring(false);
    }
  }, [ready, settle, applyRestore, refresh]);

  const onRestored = useCallback((result: RestoreResponse, from: VersionSummary) => {
    setHistoryOpen(false);
    if (result.changed) setRestored({ undoVersionId: result.undoVersionId, when: from.createdAt, kind: 'restore' });
    else toast.show('The document already matches that version');
  }, [toast]);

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
  }, [restored, runRestore, toast]);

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
      if (activeRef.current !== docId) return null;
      await applyRestore(asRestoreResult(result, request.layer));
      refresh();
      setRestored({ undoVersionId: result.undoVersionId, when: result.version.createdAt, kind: 'swap' });
      return result;
    } finally {
      setRestoring(false);
    }
  }, [ready, settle, applyRestore, refresh]);

  /** Closing the image editor after a change is a natural checkpoint: version text and image together. */
  const closeImageEditor = useCallback((wrote: boolean) => {
    setEditing(null);
    if (!wrote || !ready) return;
    const { docId } = ready;
    void (async () => {
      if (await settle()) await createVersion(docId, { kind: 'auto', label: 'image edit' });
    })().catch((e: unknown) => console.warn('[history] auto-version after image edit failed', e));
  }, [ready, settle]);

  const title = docs?.find((d) => d.id === activeId)?.title ?? activeId ?? 'snapdoc';
  useEffect(() => {
    document.title = `${title} - snapdoc`;
  }, [title]);

  const editImage = useCallback((name: ImageName, alt: string) => setEditing({ name, alt }), []);

  return (
    <div className="snap-shell">
      <TopBar
        title={title}
        sync={ready?.sync ?? null}
        documents={<Sidebar docs={docs} error={error} activeId={activeId} onRetry={refresh} />}
        outlineSlotRef={setOutlineSlot}
      >
        <button type="button" aria-label="History" disabled={!ready} onClick={() => setHistoryOpen(true)} className="t-btn snap-collapse">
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
        <SwapDialog docId={ready.docId} request={swapping} replace={runSwap} onClose={() => setSwapping(null)} />
      )}
      {ready && editing && <ImageEditor docId={ready.docId} name={editing.name} alt={editing.alt} onClose={closeImageEditor} />}
      {ready && historyOpen && (
        <Suspense fallback={null}>
          <HistoryDrawer
            docId={ready.docId}
            title={title}
            settle={settle}
            restore={runRestore}
            hasUnsavedChanges={saveState.status !== 'saved'}
            onClose={() => setHistoryOpen(false)}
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
