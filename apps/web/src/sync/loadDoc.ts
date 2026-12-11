import type { DocDetail, DocId } from '@snapdoc/contracts';
import { getDoc } from '../api';
import { clearDraft, getDraft, type Draft } from './drafts';

export interface LoadedDoc {
  /** The server's copy. Pass it as `initial` to createDocSync. */
  doc: DocDetail;
  /** What the editor should show: the server text, or a newer local draft. */
  markdown: string;
  /**
   * 'draft' means unsaved local work was recovered: pass `markdown` as `initialDraft` to
   * createDocSync so it is saved next. Opening a 'server' doc must not call change().
   */
  source: 'server' | 'draft';
  /**
   * A draft edited from an older revision than the server now has. Never applied silently:
   * the UI offers it (it stays in IndexedDB until the next edit overwrites the slot, so keep
   * `staleDraft.markdown` in memory if the user may want it). Discard with `discardDraft`.
   */
  staleDraft?: Draft;
}

export interface LoadDeps {
  getDoc: (id: DocId) => Promise<DocDetail>;
}

/** IndexedDB trouble (private mode, quota, blocked upgrade) must never stop a doc from opening. */
async function safeGetDraft(docId: DocId): Promise<Draft | undefined> {
  try {
    return await getDraft(docId);
  } catch (e) {
    console.warn('[sync] could not read draft', e);
    return undefined;
  }
}

async function safeClearDraft(docId: DocId): Promise<void> {
  try {
    await clearDraft(docId);
  } catch (e) {
    console.warn('[sync] could not clear draft', e);
  }
}

export async function loadDocWithDraft(
  docId: DocId,
  deps: LoadDeps = { getDoc },
): Promise<LoadedDoc> {
  const doc = await deps.getDoc(docId);
  const draft = await safeGetDraft(docId);
  if (!draft) return { doc, markdown: doc.markdown, source: 'server' };

  if (draft.markdown === doc.markdown) {
    await safeClearDraft(docId);
    return { doc, markdown: doc.markdown, source: 'server' };
  }
  if (draft.baseRev === doc.rev) {
    return { doc, markdown: draft.markdown, source: 'draft' };
  }
  // The save that was in flight when the draft was written got applied: the server's text is
  // exactly that save, so the draft is the newest work on top of it.
  if (draft.pendingMarkdown !== undefined && draft.pendingMarkdown === doc.markdown && doc.rev > draft.baseRev) {
    return { doc, markdown: draft.markdown, source: 'draft' };
  }
  return { doc, markdown: doc.markdown, source: 'server', staleDraft: draft };
}

/** Drop the stored draft (the user declined a stale draft). */
export function discardDraft(docId: DocId): Promise<void> {
  return clearDraft(docId);
}
