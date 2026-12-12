// @vitest-environment node
import 'fake-indexeddb/auto';
import type { DocSummary } from '@snapdoc/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDraft } from './drafts';
import { createDocListStore, patchDocSummary } from './docList';
import { createDocSync, type DocSync } from './docSync';
import { advance, doc, DOC_ID, mockApi, settle, useFakeClock } from './testUtils';

const summary = (id: string, title: string, rev = 1): DocSummary => ({ id, title, rev, updatedAt: `t${rev}` });
const LIST = [summary('a', 'Alpha'), summary('b', 'Beta'), summary('c', 'Gamma')];
const saved = (markdown: string, rev: number, updatedAt = `t${rev}`) => ({ markdown, rev, updatedAt });

describe('patchDocSummary', () => {
  it('changes the title when the first heading changed, keeps the other rows and bumps rev and updatedAt', () => {
    const next = patchDocSummary(LIST, 'b', saved('# Beta renamed\n\nbody', 2))!;
    expect(next).not.toBe(LIST);
    expect(next.map((d) => d.title)).toEqual(['Alpha', 'Beta renamed', 'Gamma']);
    expect(next[1]).toEqual({ id: 'b', title: 'Beta renamed', rev: 2, updatedAt: 't2' });
    expect(next[0]).toBe(LIST[0]);
    expect(next[2]).toBe(LIST[2]);
    expect(LIST[1]?.title).toBe('Beta'); // the old list is untouched
  });

  it('returns the same array for a body-only save', () => {
    expect(patchDocSummary(LIST, 'b', saved('# Beta\n\nnew body text', 2))).toBe(LIST);
  });

  it('falls back to the id when the heading is removed', () => {
    const next = patchDocSummary(LIST, 'b', saved('just text', 2))!;
    expect(next[1]?.title).toBe('b');
  });

  it('touch keeps rev and updatedAt exact even when the title is the same, and is a no-op when they match', () => {
    const next = patchDocSummary(LIST, 'b', saved('# Beta\n\nrestored', 5, 'later'), { touch: true })!;
    expect(next[1]).toEqual({ id: 'b', title: 'Beta', rev: 5, updatedAt: 'later' });
    expect(patchDocSummary(LIST, 'b', saved('# Beta', 1, 't1'), { touch: true })).toBe(LIST);
  });

  it('ignores an unknown id, an empty list and a save older than the row', () => {
    expect(patchDocSummary(LIST, 'zzz', saved('# New', 9))).toBe(LIST);
    expect(patchDocSummary(null, 'a', saved('# New', 9))).toBeNull();
    const newer = [summary('a', 'Alpha', 7)];
    expect(patchDocSummary(newer, 'a', saved('# Older rename', 3))).toBe(newer);
  });
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createDocListStore', () => {
  it('loads the list once and clears an earlier error', async () => {
    const list = vi.fn().mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce(LIST);
    const store = createDocListStore(list);
    store.refresh();
    await settle(2);
    expect(store.getState()).toEqual({ docs: null, error: 'Could not load documents (503).' });
    store.refresh();
    await settle(2);
    expect(store.getState()).toEqual({ docs: LIST, error: null });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('keeps the last list when a refresh fails', async () => {
    const list = vi.fn().mockResolvedValueOnce(LIST).mockRejectedValueOnce(new Error('offline'));
    const store = createDocListStore(list);
    store.refresh();
    await settle(2);
    store.refresh();
    await settle(2);
    expect(store.getState().docs).toBe(LIST);
    expect(store.getState().error).toContain('offline');
  });

  it('does not let an older, slower response overwrite a newer one', async () => {
    const first = deferred<DocSummary[]>();
    const second = deferred<DocSummary[]>();
    const list = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const store = createDocListStore(list);
    store.refresh();
    store.refresh();
    second.resolve([summary('a', 'Newer')]);
    await settle(2);
    first.resolve([summary('a', 'Older')]);
    await settle(2);
    expect(store.getState().docs?.[0]?.title).toBe('Newer');
  });

  it('applySaved: a heading edit changes the title and notifies; no fetch', async () => {
    const list = vi.fn().mockResolvedValue(LIST);
    const store = createDocListStore(list);
    store.refresh();
    await settle(2);
    const listener = vi.fn();
    store.subscribe(listener);
    store.applySaved('a', saved('# Alpha 2\n\nbody', 2));
    expect(store.getState().docs?.map((d) => d.title)).toEqual(['Alpha 2', 'Beta', 'Gamma']);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(1); // only the first load
  });

  it('applySaved: a body-only save leaves the state object alone, notifies nobody and fetches nothing', async () => {
    const list = vi.fn().mockResolvedValue(LIST);
    const store = createDocListStore(list);
    store.refresh();
    await settle(2);
    const before = store.getState();
    const listener = vi.fn();
    store.subscribe(listener);
    for (let rev = 2; rev < 102; rev++) store.applySaved('a', saved(`# Alpha\n\nbody ${rev}`, rev));
    expect(store.getState()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('applySaved before the first list arrives is not lost: the answer is patched with it', async () => {
    const pending = deferred<DocSummary[]>();
    const store = createDocListStore(() => pending.promise);
    store.refresh();
    store.applySaved('a', saved('# Renamed while loading', 2));
    expect(store.getState().docs).toBeNull();
    pending.resolve(LIST); // a response that was cut before the save
    await settle(2);
    expect(store.getState().docs?.[0]?.title).toBe('Renamed while loading');
  });

  it('applySaved during a refresh does not overwrite a fresher answer', async () => {
    const pending = deferred<DocSummary[]>();
    const store = createDocListStore(() => pending.promise);
    store.refresh();
    store.applySaved('a', saved('# Stale rename', 2));
    pending.resolve([summary('a', 'Fresh', 5)]);
    await settle(2);
    expect(store.getState().docs?.[0]).toMatchObject({ title: 'Fresh', rev: 5 });
  });
});

describe('a save loop feeding the list', () => {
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

  async function open(markdown: string) {
    const list = vi.fn().mockResolvedValue([summary(DOC_ID, 'Title v1')]);
    const store = createDocListStore(list);
    store.refresh();
    await settle(2);
    const m = mockApi();
    sync = createDocSync({
      docId: DOC_ID,
      initial: doc(1, markdown),
      api: m.api,
      target: new EventTarget(),
      onSaved: (s) => store.applySaved(DOC_ID, s),
    });
    return { list, store, calls: m.calls, sync };
  }

  async function saveAs(ctx: Awaited<ReturnType<typeof open>>, markdown: string, rev: number, updatedAt: string) {
    ctx.sync.change(markdown);
    await advance(500);
    ctx.calls.at(-1)!.ok(rev, updatedAt);
    await settle();
  }

  it('a heading edit shows the new title right after the save, without GET /api/docs', async () => {
    const ctx = await open('# Title v1\n\nbody');
    await saveAs(ctx, '# Title v2\n\nbody', 2, 'u2');
    expect(ctx.store.getState().docs?.[0]).toEqual({ id: DOC_ID, title: 'Title v2', rev: 2, updatedAt: 'u2' });
    expect(ctx.list).toHaveBeenCalledTimes(1);
  });

  it('body-only saves change nothing in the list and fetch nothing', async () => {
    const ctx = await open('# Title v1\n\nbody');
    const before = ctx.store.getState();
    const listener = vi.fn();
    ctx.store.subscribe(listener);
    await saveAs(ctx, '# Title v1\n\nbody 2', 2, 'u2');
    await saveAs(ctx, '# Title v1\n\nbody 3', 3, 'u3');
    expect(ctx.sync.getState()).toMatchObject({ status: 'saved', rev: 3 });
    expect(ctx.store.getState()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(ctx.list).toHaveBeenCalledTimes(1);
  });
});
