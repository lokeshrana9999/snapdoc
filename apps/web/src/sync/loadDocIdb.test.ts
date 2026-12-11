// @vitest-environment node
// IndexedDB is mocked here to fail: opening a document must still work.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadDocWithDraft } from './loadDoc';
import { doc, DOC_ID } from './testUtils';

const h = vi.hoisted(() => ({
  draft: undefined as undefined | { docId: string; baseRev: number; markdown: string; savedAt: number },
  getFails: true,
}));

vi.mock('./drafts', () => ({
  putDraft: vi.fn(async () => {}),
  getDraft: vi.fn(async () => {
    if (h.getFails) throw new Error('IDB unavailable');
    return h.draft;
  }),
  clearDraft: vi.fn(async () => {
    throw new Error('IDB unavailable');
  }),
}));

beforeEach(() => {
  h.getFails = true;
  h.draft = undefined;
});

describe('loadDocWithDraft with a broken IndexedDB', () => {
  it('falls back to the server copy when reading the draft fails', async () => {
    const r = await loadDocWithDraft(DOC_ID, { getDoc: async () => doc(3, 'server') });
    expect(r).toMatchObject({ source: 'server', markdown: 'server' });
  });

  it('still opens when clearing an identical draft fails', async () => {
    h.getFails = false;
    h.draft = { docId: DOC_ID, baseRev: 2, markdown: 'same', savedAt: 1 };
    const r = await loadDocWithDraft(DOC_ID, { getDoc: async () => doc(3, 'same') });
    expect(r).toMatchObject({ source: 'server', markdown: 'same' });
  });
});
