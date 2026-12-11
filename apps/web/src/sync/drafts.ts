/**
 * Write-ahead drafts in IndexedDB. A draft is the latest text the user typed for a document
 * plus the server revision it was edited from; it is removed only once the server has
 * acknowledged that exact text.
 */
import { del, get, set } from 'idb-keyval';
import type { DocId } from '@snapdoc/contracts';

export interface Draft {
  docId: DocId;
  /** Server revision the draft was edited from. */
  baseRev: number;
  markdown: string;
  /**
   * Text of the PUT that was in flight (or last sent, unacknowledged) when this draft was
   * written; that PUT was based on `baseRev`. If the server now holds exactly this text, the
   * PUT was applied (rev moved on) and the draft is still the user's newest work, not stale.
   */
  pendingMarkdown?: string;
  /** Epoch ms of the write. */
  savedAt: number;
}

const key = (docId: DocId): string => `snapdoc:draft:${docId}`;

export function putDraft(draft: Draft): Promise<void> {
  return set(key(draft.docId), draft);
}

export async function getDraft(docId: DocId): Promise<Draft | undefined> {
  const d = await get<Draft>(key(docId));
  if (!d || typeof d.markdown !== 'string' || typeof d.baseRev !== 'number') return undefined;
  return d;
}

export function clearDraft(docId: DocId): Promise<void> {
  return del(key(docId));
}
