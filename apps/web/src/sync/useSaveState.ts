import { useSyncExternalStore } from 'react';
import type { DocSync, SaveState } from './docSync';

const NO_SYNC: SaveState = { status: 'saved', lastSavedAt: null, rev: 0, error: null };
const noop = (): void => {};
const noUnsubscribe = (): (() => void) => noop;

/**
 * Subscribe a component to a DocSync. Returns the save status plus the last-saved time;
 * `null` (no document open) reads as 'saved'.
 */
export function useSaveState(sync: DocSync | null): SaveState {
  return useSyncExternalStore(
    sync ? sync.subscribe : noUnsubscribe,
    sync ? sync.getState : () => NO_SYNC,
    () => NO_SYNC,
  );
}
