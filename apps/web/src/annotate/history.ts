/**
 * Undo/redo as a snapshot stack of immutable layers. Pure functions, no React: every
 * commit is one entry, and rapid edits of the same control (a slider) coalesce into one.
 */
import type { EditLayer } from '@snapdoc/contracts';

/** Entries kept for undo. Layers share their unchanged items, so snapshots are cheap. */
export const MAX_HISTORY = 200;
/** Default idle gap within which commits with the same coalesce key merge. */
export const COALESCE_MS = 1000;

export interface History {
  past: readonly EditLayer[];
  present: EditLayer;
  future: readonly EditLayer[];
  /** Key and time of the commit that produced `present`, for coalescing. */
  key: string | null;
  at: number;
}

export interface CommitOptions {
  /** Commits with the same key within `window` ms of the previous one replace it. */
  coalesce?: string;
  window?: number;
  now?: number;
}

export function createHistory(layer: EditLayer): History {
  return { past: [], present: layer, future: [], key: null, at: 0 };
}

export const canUndo = (h: History): boolean => h.past.length > 0;
export const canRedo = (h: History): boolean => h.future.length > 0;

/** Same crop and the very same item objects in the same order: nothing worth an entry. */
export function sameLayer(a: EditLayer, b: EditLayer): boolean {
  if (a === b) return true;
  if (a.items.length !== b.items.length) return false;
  if (a.items.some((item, i) => item !== b.items[i])) return false;
  const ca = a.crop;
  const cb = b.crop;
  if (ca === cb) return true;
  return !!ca && !!cb && ca.x === cb.x && ca.y === cb.y && ca.w === cb.w && ca.h === cb.h;
}

export function commit(h: History, next: EditLayer, opts: CommitOptions = {}): History {
  if (sameLayer(h.present, next)) return h;
  const now = opts.now ?? Date.now();
  const key = opts.coalesce ?? null;
  const merge = key !== null && key === h.key && now - h.at <= (opts.window ?? COALESCE_MS) && h.past.length > 0;
  if (merge) {
    const base = h.past[h.past.length - 1] as EditLayer;
    // The merged edit ended up where it started (eg a slider dragged back): drop the entry.
    if (sameLayer(base, next)) return { past: h.past.slice(0, -1), present: next, future: [], key: null, at: now };
    return { past: h.past, present: next, future: [], key, at: now };
  }
  const past = [...h.past, h.present];
  if (past.length > MAX_HISTORY) past.shift();
  return { past, present: next, future: [], key, at: now };
}

export function undo(h: History): History {
  const prev = h.past[h.past.length - 1];
  if (!prev) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future], key: null, at: 0 };
}

export function redo(h: History): History {
  const next = h.future[0];
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future: h.future.slice(1), key: null, at: 0 };
}
