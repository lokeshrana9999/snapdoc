import { useSyncExternalStore } from 'react';
import type { DocSync, SaveState, SaveStatus } from './docSync';

const NO_SYNC: SaveState = { status: 'saved', lastSavedAt: null, rev: 0, error: null };
const noop = (): void => {};
const noUnsubscribe = (): (() => void) => noop;
const noState = (): SaveState => NO_SYNC;
const noStatus = (): SaveStatus => 'saved';

/**
 * Subscribe a component to a DocSync. Returns the save status plus the last-saved time;
 * `null` (no document open) reads as 'saved'. The component re-renders on every published state;
 * `docSync` publishes only a state that differs from the last one.
 */
export function useSaveState(sync: DocSync | null): SaveState {
  return useSyncExternalStore(sync ? sync.subscribe : noUnsubscribe, sync ? sync.getState : noState, noState);
}

/**
 * Just the status. For a consumer that does not show the revision or the saved time: it re-renders
 * when the status changes, not on every acknowledged save.
 */
export function useSaveStatus(sync: DocSync | null): SaveStatus {
  const getStatus = sync ? () => sync.getState().status : noStatus;
  return useSyncExternalStore(sync ? sync.subscribe : noUnsubscribe, getStatus, noStatus);
}
