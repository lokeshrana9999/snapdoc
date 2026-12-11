/**
 * One shared AI availability store for the whole tab (a vanilla Zustand store, so tests run it in
 * Node). The first subscriber starts a single probe; nothing waits on it. While `status` is null
 * the UI shows "checking", and a failed probe becomes `probe_failed`, so the editor is never
 * blocked by AI being unreachable.
 */
import { useCallback, useEffect } from 'react';
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { AiStatus } from '@snapdoc/contracts';
import { getAiStatus, refreshAiStatus } from './aiClient';

export const PROBE_FAILED: AiStatus = { available: false, reason: 'probe_failed', provider: 'claude-cli' };

interface AiStatusState {
  status: AiStatus | null;
  /** True while a manual refresh is in flight. */
  refreshing: boolean;
}

export const aiStatusStore = createStore<AiStatusState>(() => ({ status: null, refreshing: false }));

let started = false;
/** Only the newest request may write the store, so a slow first probe cannot overwrite a refresh. */
let seq = 0;

async function load(fetcher: () => Promise<AiStatus>): Promise<void> {
  const mine = ++seq;
  let next: AiStatus;
  try {
    next = await fetcher();
  } catch {
    next = PROBE_FAILED;
  }
  if (mine === seq) aiStatusStore.setState({ status: next, refreshing: false });
}

/** Starts the first probe if nobody has yet. Safe to call from every subscriber. */
export function ensureAiStatus(): void {
  if (started) return;
  started = true;
  void load(getAiStatus);
}

/** Forces a new probe and updates the shared status. Never rejects. */
export function refreshAiStatusInStore(): Promise<void> {
  started = true;
  aiStatusStore.setState({ refreshing: true });
  return load(refreshAiStatus);
}

export function useAiStatus(): { status: AiStatus | null; refresh(): Promise<void>; refreshing: boolean } {
  const status = useStore(aiStatusStore, (s) => s.status);
  const refreshing = useStore(aiStatusStore, (s) => s.refreshing);
  useEffect(ensureAiStatus, []);
  const refresh = useCallback(() => refreshAiStatusInStore(), []);
  return { status, refresh, refreshing };
}

/** Test helper: put the store in a known state. `null` resets it, so the next subscriber probes again. */
export function __setAiStatusForTests(status: AiStatus | null): void {
  seq++;
  started = status !== null;
  aiStatusStore.setState({ status, refreshing: false });
}
