/**
 * Whether AI is ready, as one boolean. The map toolbar and the `/flow` chooser need only this, so
 * they do not subscribe to the whole status (a manual refresh flips `refreshing` twice and would
 * otherwise re-render every mounted map). Starts the shared first probe, like `useAiStatus`.
 */
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { aiStatusStore, ensureAiStatus } from '../../ai/useAiStatus';

export const selectAiAvailable = (state: { status: { available: boolean } | null }): boolean => state.status?.available === true;

export function useAiAvailable(): boolean {
  useEffect(ensureAiStatus, []);
  return useStore(aiStatusStore, selectAiAvailable);
}
