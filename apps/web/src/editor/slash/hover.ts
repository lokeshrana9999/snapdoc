/**
 * The row the mouse is over in the slash menu, kept outside ProseMirror.
 *
 * Moving the highlight with the mouse used to dispatch a transaction per row, which ran every
 * plugin and every editor-state subscriber for something that is not the document's business.
 * Now the hovered row lives here: the menu reads it with `useSyncExternalStore`, and the key
 * handler (Enter, Tab, arrows) reads it too, so "hover a row, press Enter" still runs that row.
 * Keyboard arrows still move the plugin state's `index`, and clear the hover.
 */
import type { SlashState } from './state';

/** A hovered row, valid only for the `/query` it was hovered in. */
export interface HoverRecord {
  from: number;
  query: string;
  index: number;
}

export interface SlashHover {
  get(): HoverRecord | null;
  set(next: HoverRecord | null): void;
  subscribe(listener: () => void): () => void;
}

export function createSlashHover(): SlashHover {
  let current: HoverRecord | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set(next) {
      if (next === current) return;
      if (next && current && next.from === current.from && next.query === current.query && next.index === current.index) return;
      current = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The highlighted row: the hovered one while it belongs to this `/query`, else the plugin's `index`. */
export function activeIndex(state: SlashState, hover: HoverRecord | null): number {
  return hover && hover.from === state.from && hover.query === state.query ? hover.index : state.index;
}
