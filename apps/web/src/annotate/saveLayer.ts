/**
 * Saving an edit layer: empty layers delete the stored edit, anything else is PUT.
 *
 * All writes for one image go through a module-level promise chain, so two editor instances
 * (one closing, one opening) can never race, and a reader can wait for pending writes
 * (`whenWritesSettled`) before it fetches the layer. `createSaver` adds the debounce,
 * "latest wins" coalescing and the page-hide flush on top.
 */
import { isEmptyLayer } from '@snapdoc/annotate';
import type { DocId, EditLayer, ImageName } from '@snapdoc/contracts';
import { deleteEdit, putEdit } from '../api';
import { publishEdit } from './editVersion';

export const SAVE_DEBOUNCE_MS = 600;
/** Browsers cap keepalive request bodies at 64 KiB; stay below it. */
export const KEEPALIVE_MAX_BYTES = 60 * 1024;

/** A layer with no items and no effective crop is the same as no layer at all. */
export function planSave(layer: EditLayer): 'put' | 'delete' {
  return isEmptyLayer(layer) ? 'delete' : 'put';
}

// ---------------------------------------------------------------------------
// Per-image write chain
// ---------------------------------------------------------------------------

const chains = new Map<string, Promise<unknown>>();

/** Run `task` after every earlier write for `key` has finished (successfully or not). */
export function enqueueWrite<T>(key: string, task: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.then(task, task);
  const tail = next.catch(() => undefined);
  chains.set(key, tail);
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return next;
}

/** Resolves once no write for `key` is queued or in flight (failures do not matter here). */
export async function whenWritesSettled(key: string): Promise<void> {
  // Loop: a write may be queued while we wait.
  for (let tail = chains.get(key); tail; tail = chains.get(key)) await tail;
}

export const writeKey = (docId: DocId, name: ImageName): string => `${docId}/${name}`;

function fitsKeepalive(layer: EditLayer): boolean {
  return new TextEncoder().encode(JSON.stringify(layer)).length <= KEEPALIVE_MAX_BYTES;
}

export interface PersistOptions {
  /** Let the request outlive the page (page hide). Ignored for bodies over 60 KiB. */
  keepalive?: boolean;
}

export function persistLayer(docId: DocId, name: ImageName, layer: EditLayer, opts: PersistOptions = {}): Promise<void> {
  return enqueueWrite(writeKey(docId, name), async () => {
    if (planSave(layer) === 'delete') {
      await deleteEdit(docId, name);
      publishEdit(docId, name, null);
    } else {
      await putEdit(docId, name, layer, { keepalive: Boolean(opts.keepalive) && fitsKeepalive(layer) });
      publishEdit(docId, name, layer);
    }
  });
}

// ---------------------------------------------------------------------------
// Saver
// ---------------------------------------------------------------------------

export type SaveStatus = 'saved' | 'saving' | 'error';

export interface SaverState {
  status: SaveStatus;
  error: string | null;
  /** True once at least one write reached the server. */
  wrote: boolean;
}

export interface Saver {
  /** Queue the latest layer; written after the debounce. */
  schedule(layer: EditLayer): void;
  /** Write now and resolve true when nothing is left unsaved. Failed writes are retried. */
  flush(): Promise<boolean>;
  /** Page is hiding: send what is pending with keepalive, without waiting for a response. */
  flushOnHide(): void;
  getState(): SaverState;
  /** Called when the published state really changed (not for a repeat of the same status). For useSyncExternalStore. */
  subscribe(listener: () => void): () => void;
  /** Stop for good and drop anything not yet sent (a write already in flight cannot be recalled). */
  dispose(): void;
}

export interface SaverOptions {
  persist(layer: EditLayer, opts?: PersistOptions): Promise<void>;
  onState(state: SaverState): void;
  debounceMs?: number;
}

export function createSaver({ persist, onState, debounceMs = SAVE_DEBOUNCE_MS }: SaverOptions): Saver {
  let state: SaverState = { status: 'saved', error: null, wrote: false };
  /** What listeners were last told. A new state that equals it is not published again. */
  let published: SaverState = state;
  let pending: EditLayer | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();

  const set = (patch: Partial<SaverState>) => {
    const next = { ...state, ...patch };
    // Every edit schedules a save, so "saving" is asked for on each slider tick or nudge. Only a
    // real change of status, error or wrote is news: otherwise the editor would re-render for nothing.
    state =
      next.status === state.status && next.error === state.error && next.wrote === state.wrote ? state : next;
    if (disposed) return;
    if (state.status === published.status && state.error === published.error && state.wrote === published.wrote) return;
    published = state;
    onState(state);
    for (const listener of [...listeners]) listener();
  };
  /** The write reached the server. Published with the status change that follows it. */
  const markWrote = () => {
    if (!state.wrote) state = { ...state, wrote: true };
  };
  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  function drain(): Promise<void> {
    if (running) return running;
    if (!pending) return Promise.resolve();
    running = (async () => {
      try {
        while (pending && !disposed) {
          const layer = pending;
          pending = null;
          try {
            await persist(layer);
            markWrote();
          } catch (e) {
            // Keep it for the retry unless a newer layer superseded it meanwhile.
            if (!disposed) pending ??= layer;
            set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
            return;
          }
        }
        set({ status: 'saved', error: null });
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return {
    schedule(layer) {
      if (disposed) return;
      pending = layer;
      clearTimer();
      set({ status: 'saving', error: null });
      timer = setTimeout(() => void drain(), debounceMs);
    },
    async flush() {
      clearTimer();
      if (pending || running) set({ status: 'saving', error: null });
      await drain();
      return state.status !== 'error';
    },
    flushOnHide() {
      if (!pending || disposed) return;
      clearTimer();
      const layer = pending;
      pending = null;
      persist(layer, { keepalive: true }).then(
        () => {
          markWrote();
          if (!pending && !running) set({ status: 'saved', error: null });
        },
        (e: unknown) => {
          pending ??= layer;
          set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
        },
      );
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      clearTimer();
      pending = null;
      disposed = true;
    },
  };
}
