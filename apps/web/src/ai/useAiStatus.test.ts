// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiStatus } from '@snapdoc/contracts';

vi.mock('./aiClient', () => ({ getAiStatus: vi.fn(), refreshAiStatus: vi.fn() }));

import { getAiStatus, refreshAiStatus } from './aiClient';
import { __setAiStatusForTests, aiStatusStore, ensureAiStatus, PROBE_FAILED, refreshAiStatusInStore } from './useAiStatus';

const READY: AiStatus = { available: true, reason: 'ready', provider: 'claude-cli', version: '2.1.336' };
const SIGNED_OUT: AiStatus = { available: false, reason: 'not_logged_in', provider: 'claude-cli' };

const getMock = vi.mocked(getAiStatus);
const refreshMock = vi.mocked(refreshAiStatus);

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  getMock.mockReset();
  refreshMock.mockReset();
  __setAiStatusForTests(null);
});

describe('ai status store', () => {
  it('starts as null (checking) and probes once for any number of subscribers', async () => {
    getMock.mockResolvedValue(READY);
    expect(aiStatusStore.getState().status).toBeNull();
    ensureAiStatus();
    ensureAiStatus();
    ensureAiStatus();
    expect(getMock).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(aiStatusStore.getState().status).toEqual(READY));
    ensureAiStatus();
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it('never blocks: ensureAiStatus returns before the probe settles', () => {
    getMock.mockReturnValue(new Promise(() => undefined));
    expect(ensureAiStatus()).toBeUndefined();
    expect(aiStatusStore.getState().status).toBeNull();
  });

  it('a failed probe becomes probe_failed', async () => {
    getMock.mockRejectedValue(new Error('offline'));
    ensureAiStatus();
    await vi.waitFor(() => expect(aiStatusStore.getState().status).toEqual(PROBE_FAILED));
    expect(PROBE_FAILED).toEqual({ available: false, reason: 'probe_failed', provider: 'claude-cli' });
  });

  it('refresh calls the refresh endpoint, flags refreshing, and replaces the status', async () => {
    __setAiStatusForTests(SIGNED_OUT);
    const d = deferred<AiStatus>();
    refreshMock.mockReturnValue(d.promise);
    const p = refreshAiStatusInStore();
    expect(aiStatusStore.getState().refreshing).toBe(true);
    expect(aiStatusStore.getState().status).toEqual(SIGNED_OUT); // popover keeps its content meanwhile
    d.resolve(READY);
    await p;
    expect(aiStatusStore.getState()).toMatchObject({ status: READY, refreshing: false });
    expect(getMock).not.toHaveBeenCalled();
  });

  it('a failed refresh becomes probe_failed and never rejects', async () => {
    __setAiStatusForTests(READY);
    refreshMock.mockRejectedValue(new Error('boom'));
    await expect(refreshAiStatusInStore()).resolves.toBeUndefined();
    expect(aiStatusStore.getState()).toMatchObject({ status: PROBE_FAILED, refreshing: false });
  });

  it('a slow first probe cannot overwrite a newer refresh', async () => {
    const first = deferred<AiStatus>();
    getMock.mockReturnValue(first.promise);
    ensureAiStatus();
    refreshMock.mockResolvedValue(READY);
    await refreshAiStatusInStore();
    expect(aiStatusStore.getState().status).toEqual(READY);
    first.resolve(SIGNED_OUT);
    await first.promise;
    await Promise.resolve();
    expect(aiStatusStore.getState().status).toEqual(READY);
  });

  it('the test helper with a status marks the store started (no probe), and null resets it', () => {
    __setAiStatusForTests(READY);
    ensureAiStatus();
    expect(getMock).not.toHaveBeenCalled();
    __setAiStatusForTests(null);
    getMock.mockReturnValue(new Promise(() => undefined));
    ensureAiStatus();
    expect(getMock).toHaveBeenCalledTimes(1);
  });
});
