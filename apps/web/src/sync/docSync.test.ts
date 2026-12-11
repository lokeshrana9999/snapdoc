// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { clearDraft, getDraft } from './drafts';
import { createDocSync, type DocSync } from './docSync';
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
  vi.unstubAllGlobals();
});

function setup(initialMarkdown = 'base', rev = 1, extra: Partial<Parameters<typeof createDocSync>[0]> = {}) {
  const m = mockApi();
  const onConflict = vi.fn();
  const target = new EventTarget();
  sync = createDocSync({
    docId: DOC_ID,
    initial: doc(rev, initialMarkdown),
    api: m.api,
    onConflict,
    target,
    ...extra,
  });
  return { ...m, onConflict, target, sync };
}

describe('draft and debounce', () => {
  it('writes the draft immediately and sends nothing before the debounce', async () => {
    const { calls, sync } = setup();
    sync.change('hello');
    await sync.draftsSettled();
    expect(await getDraft(DOC_ID)).toMatchObject({ markdown: 'hello', baseRev: 1 });
    expect(calls).toHaveLength(0);
    expect(sync.getState().status).toBe('unsaved');
  });

  it('has the draft in IndexedDB at the moment the PUT is issued', async () => {
    const { calls, sync } = setup();
    sync.change('hello');
    await advance(400);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.draftAtCall).toEqual({ baseRev: 1, markdown: 'hello' });
  });

  it('debounces bursts into one PUT with the latest text', async () => {
    const { calls, sync } = setup();
    sync.change('a');
    await advance(300);
    sync.change('ab');
    await advance(300);
    expect(calls).toHaveLength(0);
    await advance(100);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ markdown: 'ab', baseRev: 1, keepalive: false });
  });

  it('sends within the 2 s max wait during continuous typing', async () => {
    const { calls, sync } = setup();
    for (let i = 1; i <= 7; i++) {
      sync.change('x'.repeat(i));
      await advance(300);
    }
    // 2100 ms of typing, each pause shorter than the debounce: max wait forced a send at 2000 ms.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.markdown).toBe('x'.repeat(7));
  });

  it('serializes draft writes so the newest text wins', async () => {
    const { sync } = setup();
    for (const t of ['a', 'ab', 'abc', 'abcd', 'abcde']) sync.change(t);
    await sync.draftsSettled();
    expect((await getDraft(DOC_ID))?.markdown).toBe('abcde');
  });

  it('typing back to the saved text sends nothing and drops the draft', async () => {
    const { calls, sync } = setup('base');
    sync.change('base!');
    await sync.draftsSettled();
    sync.change('base');
    await advance(1000);
    expect(calls).toHaveLength(0);
    expect(await getDraft(DOC_ID)).toBeUndefined();
    expect(sync.getState().status).toBe('saved');
  });
});

describe('saving', () => {
  it('clears the draft once the server acknowledges the text', async () => {
    const { calls, sync } = setup();
    sync.change('hello');
    await advance(400);
    expect(sync.getState().status).toBe('saving');
    calls[0]?.ok(2);
    await settle();
    expect(sync.getState()).toMatchObject({ status: 'saved', rev: 2 });
    expect(sync.getState().lastSavedAt).not.toBeNull();
    expect(await getDraft(DOC_ID)).toBeUndefined();
  });

  it('coalesces changes made during a PUT into one follow-up with the returned rev', async () => {
    const { calls, sync } = setup();
    sync.change('one');
    await advance(400);
    expect(calls).toHaveLength(1);

    sync.change('two');
    await advance(500);
    sync.change('three');
    await advance(500);
    expect(calls).toHaveLength(1); // still one in flight

    calls[0]?.ok(2);
    await advance(400);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ markdown: 'three', baseRev: 2 });

    calls[1]?.ok(3);
    await settle();
    expect(calls).toHaveLength(2);
    expect(sync.getState()).toMatchObject({ status: 'saved', rev: 3 });
  });

  it('keeps the draft when a newer change arrived during the PUT', async () => {
    const { calls, sync } = setup();
    sync.change('one');
    await advance(400);
    sync.change('two');
    await sync.draftsSettled();
    calls[0]?.ok(2); // server acknowledged 'one', not 'two'
    await sync.draftsSettled();
    await settle();
    // Draft must still hold 'two', now based on the new rev (not marked stale on reload).
    expect(await getDraft(DOC_ID)).toMatchObject({ markdown: 'two', baseRev: 2 });
    expect(sync.getState().status).not.toBe('saved');
    await advance(400);
    expect(calls[1]).toMatchObject({ markdown: 'two', baseRev: 2 });
    calls[1]?.ok(3);
    await settle();
    expect(await getDraft(DOC_ID)).toBeUndefined();
  });

  it('notifies subscribers on state changes and stops after unsubscribe', async () => {
    const { calls, sync } = setup();
    const fn = vi.fn();
    const off = sync.subscribe(fn);
    sync.change('x');
    expect(fn).toHaveBeenCalled();
    off();
    fn.mockClear();
    await advance(400);
    calls[0]?.ok(2);
    await settle();
    expect(fn).not.toHaveBeenCalled();
  });

  it('dispose cancels pending timers', async () => {
    const { calls, sync } = setup();
    sync.change('x');
    sync.dispose();
    await advance(5000);
    expect(calls).toHaveLength(0);
    expect(await getDraft(DOC_ID)).toMatchObject({ markdown: 'x' }); // draft stays as the safety net
  });
});

describe('offline retry', () => {
  it('goes offline on a network error, backs off, then succeeds and clears the draft', async () => {
    const { calls, sync } = setup();
    sync.change('hello');
    await advance(400);
    calls[0]?.fail(new TypeError('Failed to fetch'));
    await settle();
    expect(sync.getState()).toMatchObject({ status: 'offline', error: 'Failed to fetch' });
    expect(await getDraft(DOC_ID)).toMatchObject({ markdown: 'hello' });

    await advance(999);
    expect(calls).toHaveLength(1);
    await advance(1);
    expect(calls).toHaveLength(2); // retry after 1 s
    calls[1]?.fail(new ApiError(503, 'unavailable', 'down'));
    await settle();
    expect(sync.getState().status).toBe('offline');

    await advance(2000);
    expect(calls).toHaveLength(3); // then 2 s
    calls[2]?.ok(2);
    await settle();
    expect(sync.getState().status).toBe('saved');
    expect(await getDraft(DOC_ID)).toBeUndefined();
  });

  it('caps the backoff at 30 s', async () => {
    const { calls, sync } = setup();
    sync.change('x');
    await advance(400);
    const delays = [1000, 2000, 4000, 8000, 16000, 30000, 30000];
    for (const [i, d] of delays.entries()) {
      calls[i]?.fail(new TypeError('nope'));
      await settle();
      await advance(d - 1);
      expect(calls).toHaveLength(i + 1);
      await advance(1);
      expect(calls).toHaveLength(i + 2);
    }
  });

  it('retries immediately on the online event', async () => {
    const { calls, sync, target } = setup();
    sync.change('x');
    await advance(400);
    calls[0]?.fail(new TypeError('offline'));
    await settle();
    expect(calls).toHaveLength(1);
    target.dispatchEvent(new Event('online'));
    await settle();
    expect(calls).toHaveLength(2);
  });

  it('sends the latest text on retry, not the text of the failed attempt', async () => {
    const { calls, sync } = setup();
    sync.change('one');
    await advance(400);
    calls[0]?.fail(new TypeError('offline'));
    await settle();
    sync.change('two');
    await advance(1000);
    expect(calls[1]).toMatchObject({ markdown: 'two', baseRev: 1 });
  });

  it('does not keep a debounce timer racing the backoff while offline', async () => {
    const { calls, sync } = setup();
    sync.change('one');
    await advance(400);
    calls[0]?.fail(new TypeError('offline'));
    await settle();
    sync.change('two');
    await advance(500);
    expect(calls).toHaveLength(1); // backoff (1 s) governs, not the 400 ms debounce
  });
});

describe('conflict', () => {
  async function toConflict() {
    const ctx = setup('base', 1);
    ctx.sync.change('mine');
    await advance(400);
    ctx.calls[0]?.conflict(conflictFor(5, 'theirs'));
    await settle();
    return ctx;
  }

  it('reports the conflict, stops saving and keeps the draft', async () => {
    const { sync, calls, onConflict } = await toConflict();
    expect(sync.getState().status).toBe('conflict');
    expect(onConflict).toHaveBeenCalledTimes(1);
    expect(onConflict.mock.calls[0]?.[0]).toMatchObject({ current: { rev: 5, markdown: 'theirs' } });
    expect(onConflict.mock.calls[0]?.[1]).toBe('mine');

    sync.change('mine, more');
    await advance(5000);
    expect(calls).toHaveLength(1);
    expect(sync.getState().status).toBe('conflict');
    expect(await getDraft(DOC_ID)).toMatchObject({ markdown: 'mine, more' });
  });

  it("resolve('mine') PUTs the local text with the server's current rev", async () => {
    const { sync, calls } = await toConflict();
    sync.change('mine, more');
    const p = sync.resolve('mine');
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ markdown: 'mine, more', baseRev: 5 });
    calls[1]?.ok(6);
    await expect(p).resolves.toBe('mine, more');
    await settle();
    expect(sync.getState()).toMatchObject({ status: 'saved', rev: 6 });
    expect(await getDraft(DOC_ID)).toBeUndefined();
  });

  it("resolve('mine') can conflict again", async () => {
    const { sync, calls, onConflict } = await toConflict();
    const p = sync.resolve('mine');
    await settle();
    calls[1]?.conflict(conflictFor(9, 'newer theirs'));
    await p;
    await settle();
    expect(sync.getState().status).toBe('conflict');
    expect(onConflict).toHaveBeenCalledTimes(2);
  });

  it("resolve('theirs') adopts the server text, clears the draft and resumes saving", async () => {
    const { sync, calls } = await toConflict();
    await expect(sync.resolve('theirs')).resolves.toBe('theirs');
    await sync.draftsSettled();
    expect(await getDraft(DOC_ID)).toBeUndefined();
    expect(sync.getState()).toMatchObject({ status: 'saved', rev: 5 });

    sync.change('theirs + edit');
    await advance(400);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ markdown: 'theirs + edit', baseRev: 5 });
  });

  it('resolve outside a conflict is a no-op', async () => {
    const { sync, calls } = setup();
    sync.change('x');
    await expect(sync.resolve('theirs')).resolves.toBe('x');
    await advance(400);
    expect(calls).toHaveLength(1);
  });
});

describe('flush', () => {
  it('sends immediately when there are unsaved changes, and not otherwise', async () => {
    const { calls, sync } = setup();
    void sync.flush();
    await settle();
    expect(calls).toHaveLength(0);

    sync.change('x');
    void sync.flush();
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.keepalive).toBe(false);
  });

  it('waits for the request in flight, then sends the newer text', async () => {
    const { calls, sync } = setup();
    sync.change('one');
    await advance(400);
    sync.change('two');
    const p = sync.flush();
    await settle();
    expect(calls).toHaveLength(1);
    calls[0]?.ok(2);
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ markdown: 'two', baseRev: 2 });
    calls[1]?.ok(3);
    await p;
  });

  it('passes keepalive to the real client for a small body and drops it above 60 KiB', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ rev: 2, updatedAt: 'x', written: true }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const target = new EventTarget();
    sync = createDocSync({ docId: DOC_ID, initial: doc(1, 'base'), target });

    sync.change('small edit');
    await sync.flush({ keepalive: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/docs/test-doc');
    expect(init.keepalive).toBe(true);
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>)['If-Match']).toBe('"1"');

    sync.change('y'.repeat(70 * 1024));
    await sync.flush({ keepalive: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, init2] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(init2.keepalive).toBe(false);
    expect((init2.headers as Record<string, string>)['If-Match']).toBe('"2"');
  });
});
