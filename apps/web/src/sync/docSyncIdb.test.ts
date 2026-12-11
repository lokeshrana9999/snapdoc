// @vitest-environment node
// IndexedDB is mocked here: a hung database and write coalescing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocSync, type DocSync } from './docSync';
import { advance, doc, DOC_ID, mockApi, useFakeClock } from './testUtils';

const h = vi.hoisted(() => ({ hang: false, puts: [] as string[] }));

vi.mock('./drafts', () => ({
  putDraft: vi.fn((d: { markdown: string }) => {
    h.puts.push(d.markdown);
    return h.hang ? new Promise<void>(() => {}) : Promise.resolve();
  }),
  getDraft: vi.fn(async () => undefined),
  clearDraft: vi.fn(async () => {}),
}));

let sync: DocSync | undefined;

beforeEach(() => {
  h.hang = false;
  h.puts.length = 0;
  useFakeClock();
});

afterEach(() => {
  sync?.dispose();
  sync = undefined;
  vi.useRealTimers();
});

describe('draft queue', () => {
  it('writes only the latest snapshot when several changes are queued', async () => {
    const m = mockApi();
    sync = createDocSync({ docId: DOC_ID, initial: doc(1, 'base'), api: m.api, target: new EventTarget() });
    for (const t of ['a', 'ab', 'abc', 'abcd']) sync.change(t);
    await sync.draftsSettled();
    expect(h.puts).toEqual(['abcd']);
  });

  it('a hung IndexedDB delays the PUT by at most 1.5 s, it does not block saving', async () => {
    h.hang = true;
    const m = mockApi();
    sync = createDocSync({ docId: DOC_ID, initial: doc(1, 'base'), api: m.api, target: new EventTarget() });
    sync.change('x');
    await advance(400);
    expect(m.calls).toHaveLength(0);
    await advance(1499);
    expect(m.calls).toHaveLength(0);
    await advance(1);
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0]).toMatchObject({ markdown: 'x', baseRev: 1 });
  });
});
