/**
 * Full-screen image editor modal. This file is the shell: it loads the image and its stored
 * layer, guards against edits made on different pixels, then runs an EditorSession (store +
 * debounced saver) around the stage, toolbar and inspector.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { emptyLayer } from '@snapdoc/annotate';
import type { DocId, EditLayer, ImageName } from '@snapdoc/contracts';
import { getEdit } from '../api';
import { Icon } from '../shell/Icon';
import './annotate.css';
import { CropBar } from './CropOverlay';
import { Inspector } from './Inspector';
import { SuggestButton } from './RedactionPanel';
import { useRedactions } from './useRedactions';
import { createSaver, persistLayer, whenWritesSettled, writeKey, type SaverState } from './saveLayer';
import { EditorStage } from './Stage';
import { createEditorStore, preservedItemCount } from './store';
import { HistoryButtons, ToolRail, ZoomControls } from './Toolbar';
import { EditorStoreContext } from './useEditor';
import { useHotkeys } from './useHotkeys';
import { getImageInfo, loadAssets, type ImageAssets } from './useImageAssets';

export interface ImageEditorProps {
  docId: DocId;
  name: ImageName;
  alt?: string;
  /** `saved` is true when at least one edit reached the server during this session. */
  onClose(saved: boolean): void;
}

type Loaded = { assets: ImageAssets; stored: EditLayer | null };
type LoadState = { status: 'loading' } | { status: 'error'; error: Error } | ({ status: 'ready' } & Loaded);

function useLoad(docId: DocId, name: ImageName): [LoadState, () => void] {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    (async () => {
      const info = await getImageInfo(docId, name);
      // A closing editor may still be writing this layer: read only after it landed.
      await whenWritesSettled(writeKey(docId, name));
      const [assets, stored] = await Promise.all([loadAssets(docId, info), getEdit(docId, name)]);
      if (live) setState({ status: 'ready', assets, stored });
    })().catch((e: unknown) => live && setState({ status: 'error', error: e instanceof Error ? e : new Error(String(e)) }));
    return () => {
      live = false;
    };
  }, [docId, name, attempt]);
  return [state, () => setAttempt((n) => n + 1)];
}

/** A stored layer belongs to other pixels than the image now on disk. */
function isStale(stored: EditLayer, info: ImageAssets['info']): boolean {
  const s = stored.source;
  return s.sha256 !== info.sha256 || s.width !== info.width || s.height !== info.height;
}

const primary = 't-btn t-primary';
const secondary = 't-btn t-line';

interface ShellProps {
  label: string;
  onEscape?: () => void;
  /** Changes when something that held focus went away (eg the text editor): refocus the dialog. */
  focusKey?: string | null;
  children: ReactNode;
}

function Shell({ label, onEscape, focusKey, children }: ShellProps) {
  const ref = useRef<HTMLDivElement>(null);
  /** Keep focus inside the dialog: if it fell to <body> (a removed textarea, a click on the canvas) take it back. */
  const refocus = useCallback(() => {
    setTimeout(() => {
      const el = ref.current;
      if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    }, 0);
  }, []);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // The page behind (the Tiptap editor) must not receive keys or focus while the modal is open.
    const root = document.getElementById('root');
    const wasInert = root?.hasAttribute('inert') ?? false;
    root?.setAttribute('inert', '');
    ref.current?.focus({ preventScroll: true });
    document.addEventListener('focusout', refocus);
    return () => {
      document.removeEventListener('focusout', refocus);
      document.body.style.overflow = overflow;
      if (!wasInert) root?.removeAttribute('inert');
      previous?.focus?.({ preventScroll: true });
    };
  }, [refocus]);

  useEffect(refocus, [focusKey, refocus]);
  const trap = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && onEscape) return onEscape();
    if (e.key !== 'Tab' || !ref.current) return;
    const items = [...ref.current.querySelectorAll<HTMLElement>('button, input, textarea, select, [tabindex]:not([tabindex="-1"])')].filter(
      (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
    );
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
    else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
  };
  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={trap}
      className="snap-an"
    >
      {children}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="snap-an-center">{children}</div>;
}

/** The one save-state region: a verb and an icon next to the colour; the text changes only on a real state change. */
function SaveBadge({ state, onRetry }: { state: SaverState; onRetry(): void }) {
  if (state.status === 'error') {
    return (
      <button type="button" onClick={onRetry} title={state.error ?? undefined} className="t-btn t-danger snap-an-save">
        <Icon name="alert" />
        Save failed – retry
      </button>
    );
  }
  const saving = state.status === 'saving';
  return (
    <span role="status" className={`t-chip snap-an-save ${saving ? 't-chip--caution' : 't-chip--action'}`}>
      <Icon name={saving ? 'clock' : 'check'} size={14} />
      {saving ? 'Saving…' : 'Saved'}
    </span>
  );
}

/** One editing session: store, saver and the editor chrome, for an image whose assets are loaded. */
function Ready({
  docId,
  name,
  alt,
  assets,
  stored,
  discardStored,
  onClose,
}: ImageEditorProps & { assets: ImageAssets; stored: EditLayer | null; discardStored: boolean }) {
  const replacing = discardStored && stored !== null;
  const [initial] = useState<EditLayer>(() =>
    stored && !replacing
      ? stored
      : emptyLayer({ sha256: assets.info.sha256, width: assets.info.width, height: assets.info.height }),
  );
  const [store] = useState(() => createEditorStore(initial));
  const [save, setSave] = useState<SaverState>({ status: 'saved', error: null, wrote: false });
  const [saver] = useState(() =>
    createSaver({ persist: (layer, opts) => persistLayer(docId, name, layer, opts), onState: setSave }),
  );
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const preserved = useStore(store, (s) => preservedItemCount(s.history.present));
  const editingId = useStore(store, (s) => s.editing?.id ?? null);

  useEffect(() => {
    const unsubscribe = store.subscribe((s, prev) => {
      if (s.history.present !== prev.history.present) saver.schedule(s.history.present);
    });
    // The user agreed to drop the old edits: do it now, not only if they draw something.
    if (replacing) saver.schedule(initial);
    const warn = (e: BeforeUnloadEvent) => {
      if (saver.getState().status !== 'saved') e.preventDefault();
    };
    // The tab is going away or hidden: send what is pending so it survives.
    const hide = () => saver.flushOnHide();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hide();
    };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubscribe();
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('pagehide', hide);
      document.removeEventListener('visibilitychange', onVisibility);
      // Unmounted without an explicit close: still write what is pending (through the shared chain).
      void saver.flush();
    };
  }, [store, saver, replacing, initial]);

  /** Commit an in-progress text edit (blur does it) before reading or saving the layer. */
  const settleText = () => {
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement) active.blur();
  };

  const requestClose = useCallback(async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    settleText();
    setClosing(true);
    try {
      const ok = await saver.flush();
      if (ok) onCloseRef.current(saver.getState().wrote);
    } finally {
      closingRef.current = false;
      setClosing(false);
    }
  }, [saver]);
  /** "Close without saving": whatever was not sent yet is dropped, never written later. */
  const discard = useCallback(() => {
    settleText();
    saver.dispose();
    onCloseRef.current(saver.getState().wrote);
  }, [saver]);
  const flush = useCallback(() => {
    settleText();
    void saver.flush();
  }, [saver]);
  useHotkeys(store, { close: requestClose, save: flush });
  const suggest = useRedactions(store, docId, name);

  return (
    <EditorStoreContext.Provider value={store}>
      <Shell label={`Edit image ${alt || name}`} focusKey={editingId}>
        <header className="snap-an-head">
          <div className="snap-an-title">
            <span className="snap-an-name">{name}</span>
            {alt && <span className="snap-an-alt">{alt}</span>}
          </div>
          <HistoryButtons />
          <div className="snap-an-sep" aria-hidden="true" />
          <ZoomControls />
          <div className="snap-an-sep" aria-hidden="true" />
          <div className="snap-an-group">
            <SuggestButton onSuggest={() => void suggest()} />
          </div>
          <div className="snap-an-end">
            <SaveBadge state={save} onRetry={flush} />
            <button type="button" onClick={() => void requestClose()} disabled={closing} className={primary}>
              {closing ? 'Saving…' : 'Done'}
            </button>
          </div>
        </header>
        <div className="snap-an-body">
          <div className="snap-an-work">
            <main className="snap-an-stage">
              <EditorStage assets={assets} />
              <CropBar />
              {save.status === 'error' && (
                <div role="alert" className="snap-an-float snap-an-banner">
                  <Icon name="alert" />
                  <span>Couldn't save your edits{save.error ? ` (${save.error})` : ''}. They are still here.</span>
                  <button type="button" onClick={flush} className={primary}>
                    Retry
                  </button>
                  <button type="button" onClick={discard} className={secondary}>
                    Close without saving
                  </button>
                </div>
              )}
            </main>
            <ToolRail />
          </div>
          <Inspector preserved={preserved} onSuggest={() => void suggest()} />
        </div>
      </Shell>
    </EditorStoreContext.Provider>
  );
}

export function ImageEditor(props: ImageEditorProps) {
  const { docId, name, alt, onClose } = props;
  const [load, retry] = useLoad(docId, name);
  // `fresh`: the user confirmed dropping a stale layer.
  const [fresh, setFresh] = useState(false);

  let body: ReactNode;
  if (load.status === 'loading') {
    body = <Centered><p className="t-body">Loading image…</p></Centered>;
  } else if (load.status === 'error') {
    body = (
      <Centered>
        <div className="t-card snap-an-dialog">
          <p className="snap-an-error">Couldn't open the image editor: {load.error.message}</p>
          <div className="snap-an-actions">
            <button type="button" className={primary} onClick={retry}>Retry</button>
            <button type="button" className={secondary} onClick={() => onClose(false)}>Close</button>
          </div>
        </div>
      </Centered>
    );
  } else if (load.stored && isStale(load.stored, load.assets.info) && !fresh) {
    body = (
      <Centered>
        <div className="t-card snap-an-dialog">
          <h2>These edits belong to a different version of this image</h2>
          <p>
            The saved annotations were drawn on pixels that no longer match this file, so they would land in the wrong place.
            Start fresh to discard them, or cancel to leave everything as it is.
          </p>
          <div className="snap-an-actions">
            <button type="button" className={secondary} onClick={() => onClose(false)}>Cancel</button>
            <button type="button" className={primary} onClick={() => setFresh(true)}>Discard old edits and start fresh</button>
          </div>
        </div>
      </Centered>
    );
  } else {
    return createPortal(
      <Ready key={`${docId}/${name}`} {...props} assets={load.assets} stored={load.stored} discardStored={fresh} />,
      document.body,
    );
  }
  return createPortal(<Shell label={`Edit image ${alt || name}`} onEscape={() => onClose(false)}>{body}</Shell>, document.body);
}
