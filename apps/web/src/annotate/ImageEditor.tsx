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
import { CropBar } from './CropOverlay';
import { Inspector } from './Inspector';
import { persistLayer, createSaver, type SaverState } from './saveLayer';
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

const primary =
  'rounded-md bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 disabled:opacity-50';
const secondary =
  'rounded-md border border-neutral-600 px-4 py-1.5 text-sm text-neutral-100 hover:bg-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400';

function Shell({ label, onEscape, children }: { label: string; onEscape?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, []);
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
      className="fixed inset-0 z-[1000] flex flex-col bg-neutral-950 text-neutral-100 outline-none"
    >
      {children}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 items-center justify-center p-6 text-center">{children}</div>;
}

function SaveBadge({ state, onRetry }: { state: SaverState; onRetry(): void }) {
  if (state.status === 'error') {
    return (
      <button type="button" onClick={onRetry} title={state.error ?? undefined} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm text-red-300 hover:bg-red-950/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400">
        <span className="h-2 w-2 rounded-full bg-red-400" />
        Save failed – retry
      </button>
    );
  }
  const saving = state.status === 'saving';
  return (
    <span role="status" className="flex items-center gap-2 px-2 text-sm text-neutral-300">
      <span className={`h-2 w-2 rounded-full ${saving ? 'animate-pulse bg-amber-400' : 'bg-emerald-400'}`} />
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
  const [saver] = useState(() => createSaver({ persist: (layer) => persistLayer(docId, name, layer), onState: setSave }));
  const [closing, setClosing] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const preserved = useStore(store, (s) => preservedItemCount(s.history.present));

  useEffect(() => {
    const unsubscribe = store.subscribe((s, prev) => {
      if (s.history.present !== prev.history.present) saver.schedule(s.history.present);
    });
    // The user agreed to drop the old edits: do it now, not only if they draw something.
    if (replacing) saver.schedule(initial);
    const warn = (e: BeforeUnloadEvent) => {
      if (saver.getState().status !== 'saved') e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      unsubscribe();
      window.removeEventListener('beforeunload', warn);
      void saver.flush();
    };
  }, [store, saver, replacing, initial]);

  const requestClose = useCallback(async () => {
    (document.activeElement as HTMLElement | null)?.blur?.(); // commits an in-progress text edit
    setClosing(true);
    const ok = await saver.flush();
    setClosing(false);
    if (ok) onCloseRef.current(saver.getState().wrote);
  }, [saver]);
  const flush = useCallback(() => void saver.flush(), [saver]);
  useHotkeys(store, { close: requestClose, save: flush });

  return (
    <EditorStoreContext.Provider value={store}>
      <Shell label={`Edit image ${alt || name}`}>
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-neutral-700 bg-neutral-900 px-3">
          <div className="min-w-0 flex-1 truncate text-sm">
            <span className="font-medium">{name}</span>
            {alt && <span className="ml-2 text-neutral-400">{alt}</span>}
          </div>
          <HistoryButtons />
          <div className="h-5 w-px bg-neutral-700" />
          <ZoomControls />
          <div className="flex flex-1 items-center justify-end gap-3">
            <SaveBadge state={save} onRetry={flush} />
            <button type="button" onClick={() => void requestClose()} disabled={closing} className={primary}>
              {closing ? 'Saving…' : 'Done'}
            </button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1">
          <ToolRail />
          <main className="relative min-w-0 flex-1 bg-neutral-800">
            <EditorStage assets={assets} />
            <CropBar />
            {save.status === 'error' && (
              <div role="alert" className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-red-500/50 bg-red-950/95 px-4 py-2.5 text-sm text-red-100 shadow-lg">
                <span>Couldn't save your edits{save.error ? ` (${save.error})` : ''}. They are still here.</span>
                <button type="button" onClick={flush} className={primary}>
                  Retry
                </button>
                <button type="button" onClick={() => onCloseRef.current(save.wrote)} className={secondary}>
                  Close without saving
                </button>
              </div>
            )}
          </main>
          <Inspector preserved={preserved} />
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
    body = <Centered><p className="text-neutral-300">Loading image…</p></Centered>;
  } else if (load.status === 'error') {
    body = (
      <Centered>
        <div className="max-w-md space-y-4">
          <p className="text-red-300">Couldn't open the image editor: {load.error.message}</p>
          <div className="flex justify-center gap-2">
            <button type="button" className={primary} onClick={retry}>Retry</button>
            <button type="button" className={secondary} onClick={() => onClose(false)}>Close</button>
          </div>
        </div>
      </Centered>
    );
  } else if (load.stored && isStale(load.stored, load.assets.info) && !fresh) {
    body = (
      <Centered>
        <div className="max-w-md space-y-4">
          <h2 className="text-lg font-semibold">These edits belong to a different version of this image</h2>
          <p className="text-sm leading-relaxed text-neutral-300">
            The saved annotations were drawn on pixels that no longer match this file, so they would land in the wrong place.
            Start fresh to discard them, or cancel to leave everything as it is.
          </p>
          <div className="flex justify-center gap-2">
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
