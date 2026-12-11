// @vitest-environment node
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearDraft, getDraft, putDraft } from './drafts';
import { discardDraft, loadDocWithDraft } from './loadDoc';
import { doc, DOC_ID } from './testUtils';

const deps = (rev: number, markdown: string) => ({ getDoc: async () => doc(rev, markdown) });

beforeEach(async () => {
  await clearDraft(DOC_ID);
});

describe('loadDocWithDraft', () => {
  it('returns the server copy when there is no draft', async () => {
    const r = await loadDocWithDraft(DOC_ID, deps(3, 'server'));
    expect(r).toMatchObject({ source: 'server', markdown: 'server' });
    expect(r.staleDraft).toBeUndefined();
  });

  it('applies a draft with the same baseRev and different text', async () => {
    await putDraft({ docId: DOC_ID, baseRev: 3, markdown: 'local edit', savedAt: 1 });
    const r = await loadDocWithDraft(DOC_ID, deps(3, 'server'));
    expect(r).toMatchObject({ source: 'draft', markdown: 'local edit' });
    expect(r.doc.markdown).toBe('server');
    expect(r.staleDraft).toBeUndefined();
  });

  it('never applies a draft from an older revision: returns it as staleDraft', async () => {
    await putDraft({ docId: DOC_ID, baseRev: 2, markdown: 'old local', savedAt: 1 });
    const r = await loadDocWithDraft(DOC_ID, deps(3, 'server'));
    expect(r).toMatchObject({ source: 'server', markdown: 'server' });
    expect(r.staleDraft).toMatchObject({ baseRev: 2, markdown: 'old local' });
  });

  it('applies a draft whose in-flight save was applied by the server (lineage)', async () => {
    // Typed B while PUT A (based on rev 3) was in flight; page unloaded; the server applied A at rev 4.
    await putDraft({ docId: DOC_ID, baseRev: 3, markdown: 'B', pendingMarkdown: 'A', savedAt: 1 });
    const r = await loadDocWithDraft(DOC_ID, deps(4, 'A'));
    expect(r).toMatchObject({ source: 'draft', markdown: 'B' });
    expect(r.staleDraft).toBeUndefined();
  });

  it('keeps a draft stale when the server text is not its in-flight save', async () => {
    await putDraft({ docId: DOC_ID, baseRev: 3, markdown: 'B', pendingMarkdown: 'A', savedAt: 1 });
    const r = await loadDocWithDraft(DOC_ID, deps(4, 'someone else'));
    expect(r).toMatchObject({ source: 'server', markdown: 'someone else' });
    expect(r.staleDraft).toMatchObject({ markdown: 'B' });
  });

  it('clears a draft identical to the server text', async () => {
    await putDraft({ docId: DOC_ID, baseRev: 2, markdown: 'same', savedAt: 1 });
    const r = await loadDocWithDraft(DOC_ID, deps(3, 'same'));
    expect(r).toMatchObject({ source: 'server', markdown: 'same' });
    expect(r.staleDraft).toBeUndefined();
    expect(await getDraft(DOC_ID)).toBeUndefined();
  });

  it('discardDraft removes the stored draft', async () => {
    await putDraft({ docId: DOC_ID, baseRev: 1, markdown: 'x', savedAt: 1 });
    await discardDraft(DOC_ID);
    expect(await getDraft(DOC_ID)).toBeUndefined();
  });
});
