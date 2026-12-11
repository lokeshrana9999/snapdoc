// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { clearDraft, getDraft } from './drafts';
import { createDocSync, type DocSync, type DocSyncOptions } from './docSync';
import { advance, conflictFor, doc, DOC_ID, mockApi, settle, useFakeClock } from './testUtils';

let sync: DocSync | undefined;

beforeEach(async () => {
  await clearDraft(DOC_ID);
  useFakeClock();
});

afterEach(() => {
  sync?.dispose();
  sync = undefined;
  vi.useRealTimers();
});

function setup(extra: Partial<DocSyncOptions> = {}, initialMarkdown = 'base', rev = 1) {
  const m = mockApi();
  const onConflict = vi.fn();
  const target = new EventTarget();
  sync = createDocSync({ docId: DOC_ID, initial: doc(rev, initialMarkdown), api: m.api, onConflict, target, ...extra });
  return { ...m, onConflict, target, sync };
}

describe('pagehide while a PUT is in flight', () => {
  it('records the in-flight text in the draft so a reload can tell it is not stale', async () => {
    const { calls, sync } = setup();
    sync.change('A');
    await advance(400);
    expect(calls).toHaveLength(1);
    sync.change('B');
    await sync.draftsSettled();
    expect(await getDraft(DOC_ID)).toMatchObject({ markdown: 'B', baseRev: 1, pendingMarkdown: 'A' });
  });

  it('keepalive flush fires the newer text at once instead of chaining on the in-flight PUT', async () => {
    const { calls, sync } = setup();
    sync.change('A');
    await advance(400);
    sync.change('B');
    void sync.flush({ keepalive: true });
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ markdown: 'B', baseRev: 1, keepalive: true });
    // a second hidden/pagehide event for the same text does not send it again
    void sync.flush({ keepalive: true });
    await settle();
    expect(calls).toHaveLength(2);
  });

  it('keepalive flush with nothing newer than the in-flight text sends nothing extra', async () => {
    const { calls, sync } = setup();
    sync.change('A');
    await advance(400);
    void sync.flush({ keepalive: true });
    await settle();
    expect(calls).toHaveLength(1);
  });

  it('adopts the server text silently when the fired PUT wins and the in-flight one gets a 409', async () => {
    const { calls, sync, onConflict } = setup();
    sync.change('A');
    await advance(400);
    sync.change('B');
    void sync.flush({ keepalive: true });
    await settle();
    calls[1]?.ok(2); // the keepalive PUT of B landed first
    calls[0]?.conflict(conflictFor(2, 'B')); // so A is rejected against B
    await settle();
    expect(onConflict).not.toHaveBeenCalled();
    expect(sync.getState()).toMatchObject({ status: 'saved', rev: 2 });
  });
});

describe('409 against our own text', () => {
  it('adopts silently after a lost response and retry', async () => {
    const { calls, sync, onConflict } = setup();
    sync.change('x');
    await advance(400);
    calls[0]?.fail(new TypeError('response lost')); // the server applied it, we never heard
    await settle();
    await advance(1000);
    expect(calls).toHaveLength(2);
    calls[1]?.conflict(conflictFor(2, 'x'));
    await settle();
    expect(onConflict).not.toHaveBeenCalled();
    expect(sync.getState()).toMatchObject({ status: 'saved', rev: 2 });
    expect(await getDraft(DOC_ID)).toBeUndefined();
  });

  it('adopts the rev and sends text typed since as a follow-up', async () => {
    const { calls, sync, onConflict } = setup();
    sync.change('one');
    await advance(400);
    sync.change('two');
    calls[0]?.conflict(conflictFor(2, 'one'));
    await settle();
    expect(onConflict).not.toHaveBeenCalled();
    await advance(400);
    expect(calls[1]).toMatchObject({ markdown: 'two', baseRev: 2 });
  });

  it('still reports a real conflict', async () => {
    const { calls, sync, onConflict } = setup();
    sync.change('mine');
    await advance(400);
    calls[0]?.conflict(conflictFor(2, 'someone else'));
    await settle();
    expect(onConflict).toHaveBeenCalledTimes(1);
    expect(sync.getState().status).toBe('conflict');
  });
});

describe('offline state after reverting', () => {
  it('returns to saved and stops retrying when the text is back to the saved text', async () => {
    const { calls, sync } = setup();
    sync.change('x');
    await advance(400);
    calls[0]?.fail(new TypeError('offline'));
    await settle();
    expect(sync.getState().status).toBe('offline');
    sync.change('base');
    expect(sync.getState()).toMatchObject({ status: 'saved', error: null });
    await advance(60_000);
    expect(calls).toHaveLength(1);
    expect(await getDraft(DOC_ID)).toBeUndefined();
  });

  it('a retry that finds nothing to save also resets the status', async () => {
    const { calls, sync } = setup();
    sync.change('x');
    await advance(400);
    sync.change('base'); // reverted while the PUT is in flight
    calls[0]?.fail(new TypeError('offline'));
    await settle();
    expect(sync.getState().status).toBe('offline');
    await advance(1000);
    expect(calls).toHaveLength(1);
    expect(sync.getState()).toMatchObject({ status: 'saved', error: null });
  });
});

describe('permanent errors', () => {
  it('a 4xx stops auto-retry, shows unsaved with the error, and retries on the next change', async () => {
    const { calls, sync } = setup();
    sync.change('x');
    await advance(400);
    calls[0]?.fail(new ApiError(422, 'invalid', 'bad body'));
    await settle();
    expect(sync.getState()).toMatchObject({ status: 'unsaved', error: 'bad body' });
    await advance(120_000);
    expect(calls).toHaveLength(1);
    expect(await getDraft(DOC_ID)).toMatchObject({ markdown: 'x' });

    sync.change('xy');
    await advance(400);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ markdown: 'xy' });
    calls[1]?.ok(2);
    await settle();
    expect(sync.getState()).toMatchObject({ status: 'saved', error: null });
  });

  it('flush retries after a permanent error', async () => {
    const { calls, sync } = setup();
    sync.change('x');
    await advance(400);
    calls[0]?.fail(new ApiError(413, 'too_large', 'too big'));
    await settle();
    void sync.flush();
    await settle();
    expect(calls).toHaveLength(2);
  });

  it('an unparseable response is permanent too', async () => {
    const { calls, sync } = setup();
    sync.change('x');
    await advance(400);
    const e = new Error('Unexpected token <');
    e.name = 'SyntaxError';
    calls[0]?.fail(e);
    await settle();
    expect(sync.getState().status).toBe('unsaved');
    await advance(120_000);
    expect(calls).toHaveLength(1);
  });

  it('408, 429 and 5xx stay retryable', async () => {
    for (const status of [408, 429, 500]) {
      const { calls, sync } = setup();
      sync.change(`x${status}`);
      await advance(400);
      calls[0]?.fail(new ApiError(status, 'e', 'm'));
      await settle();
      expect(sync.getState().status).toBe('offline');
      await advance(1000);
      expect(calls).toHaveLength(2);
      sync.dispose();
    }
  });
});

describe('initialDraft', () => {
  it('saves recovered text next without the caller calling change()', async () => {
    const { calls, sync } = setup({ initialDraft: 'recovered' });
    expect(sync.getState().status).toBe('unsaved');
    await sync.draftsSettled();
    expect(await getDraft(DOC_ID)).toMatchObject({ markdown: 'recovered', baseRev: 1 });
    await advance(400);
    expect(calls[0]).toMatchObject({ markdown: 'recovered', baseRev: 1 });
  });

  it('is not applied when absent: opening alone never sends', async () => {
    const { calls, sync } = setup();
    await advance(10_000);
    expect(calls).toHaveLength(0);
    expect(sync.getState().status).toBe('saved');
  });
});

describe('dispose with a request in flight', () => {
  it('ignores a late success: no follow-up PUT, no state change, draft kept', async () => {
    const { calls, sync } = setup();
    sync.change('one');
    await advance(400);
    sync.change('two');
    const before = sync.getState();
    sync.dispose();
    calls[0]?.ok(2);
    await settle();
    await advance(10_000);
    expect(calls).toHaveLength(1);
    expect(sync.getState()).toBe(before);
    expect(await getDraft(DOC_ID)).toMatchObject({ markdown: 'two' });
  });

  it('ignores a late failure: no retry timer', async () => {
    const { calls, sync } = setup();
    sync.change('one');
    await advance(400);
    sync.dispose();
    calls[0]?.fail(new TypeError('offline'));
    await settle();
    await advance(60_000);
    expect(calls).toHaveLength(1);
  });

  it('ignores a late 409: onConflict is not called', async () => {
    const { calls, sync, onConflict } = setup();
    sync.change('one');
    await advance(400);
    sync.dispose();
    calls[0]?.conflict(conflictFor(2, 'other'));
    await settle();
    expect(onConflict).not.toHaveBeenCalled();
  });
});
