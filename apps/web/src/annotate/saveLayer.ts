/**
 * Saving an edit layer: empty layers delete the stored edit, anything else is PUT.
 * `createSaver` adds the debounce, a single request in flight and "latest wins" coalescing.
 */
import { isEmptyLayer } from '@snapdoc/annotate';
import type { DocId, EditLayer, ImageName } from '@snapdoc/contracts';
import { deleteEdit, putEdit } from '../api';
import { publishEdit } from './editVersion';

export const SAVE_DEBOUNCE_MS = 600;

/** A layer with no items and no effective crop is the same as no layer at all. */
export function planSave(layer: EditLayer): 'put' | 'delete' {
  return isEmptyLayer(layer) ? 'delete' : 'put';
}

export async function persistLayer(docId: DocId, name: ImageName, layer: EditLayer): Promise<void> {
  if (planSave(layer) === 'delete') {
    await deleteEdit(docId, name);
    publishEdit(docId, name, null);
  } else {
    await putEdit(docId, name, layer);
    publishEdit(docId, name, layer);
  }
}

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
  getState(): SaverState;
  dispose(): void;
}

export interface SaverOptions {
  persist(layer: EditLayer): Promise<void>;
  onState(state: SaverState): void;
  debounceMs?: number;
}

export function createSaver({ persist, onState, debounceMs = SAVE_DEBOUNCE_MS }: SaverOptions): Saver {
  let state: SaverState = { status: 'saved', error: null, wrote: false };
  let pending: EditLayer | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let disposed = false;

  const set = (patch: Partial<SaverState>) => {
    state = { ...state, ...patch };
    if (!disposed) onState(state);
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
        while (pending) {
          const layer = pending;
          pending = null;
          try {
            await persist(layer);
            state = { ...state, wrote: true };
          } catch (e) {
            // Keep it for the retry unless a newer layer superseded it meanwhile.
            pending ??= layer;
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
    getState: () => state,
    dispose() {
      clearTimer();
      disposed = true;
    },
  };
}
