/**
 * The document list (`GET /api/docs`) as a small store, so a saved edit can patch it in place
 * instead of refetching it. Framework-agnostic; `useDocList` binds it to React.
 *
 * A summary holds `id`, `title` (first H1, else the id), `rev` and `updatedAt`. After a save the
 * client already knows all three: the markdown it sent, and the `rev` and `updatedAt` of the
 * response. The only visible one is the title, so a body-only save changes nothing here: the state
 * object stays the same and nothing re-renders. The list is fetched on load and on Retry only.
 */
import type { DocId, DocSummary } from '@snapdoc/contracts';
import type { SavedDoc } from './docSync';
import { deriveTitle } from './docTitle';

export interface DocListState {
  /** null until the first fetch succeeds. */
  docs: DocSummary[] | null;
  error: string | null;
}

export interface DocListStore {
  getState(): DocListState;
  subscribe(fn: () => void): () => void;
  /** Fetch the list. A slower, older response never overwrites a newer one. */
  refresh(): void;
  /**
   * The server holds `saved` for document `id`. Patches that summary: the title is re-derived from
   * the markdown. Unless `touch` is set, a save that leaves the title alone changes nothing
   * (`rev` and `updatedAt` of that row then stay as fetched; nothing shows them). A restore or
   * swap passes `touch` to keep the whole row exact.
   */
  applySaved(id: DocId, saved: SavedDoc, opts?: { touch?: boolean }): void;
}

/**
 * The list with the summary of `id` brought up to `saved`: the same array when nothing visible
 * changes (or the list does not hold `id`, or `saved` is older than the row), a copy with one new
 * row otherwise. Other rows keep their identity.
 */
export function patchDocSummary(
  docs: DocSummary[] | null,
  id: DocId,
  saved: SavedDoc,
  { touch = false }: { touch?: boolean } = {},
): DocSummary[] | null {
  if (!docs) return docs;
  const index = docs.findIndex((d) => d.id === id);
  const current = docs[index];
  if (!current || saved.rev < current.rev) return docs;
  const title = deriveTitle(saved.markdown, id);
  const sameTitle = title === current.title;
  if (sameTitle && !touch) return docs;
  if (sameTitle && saved.rev === current.rev && saved.updatedAt === current.updatedAt) return docs;
  const next = docs.slice();
  next[index] = { ...current, title, rev: saved.rev, updatedAt: saved.updatedAt };
  return next;
}

export function createDocListStore(list: () => Promise<DocSummary[]>): DocListStore {
  let state: DocListState = { docs: null, error: null };
  const listeners = new Set<() => void>();
  let latest = 0;
  /** Saves that landed while the newest fetch was out: its answer may predate them. */
  let during = new Map<DocId, { saved: SavedDoc; touch: boolean }>();
  let fetching = false;

  function set(next: DocListState): void {
    if (next.docs === state.docs && next.error === state.error) return;
    state = next;
    for (const fn of [...listeners]) fn();
  }

  return {
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    refresh() {
      const mine = ++latest; // an older, slower response must not overwrite a newer list
      during = new Map();
      fetching = true;
      list().then(
        (fetched) => {
          if (mine !== latest) return;
          fetching = false;
          let docs: DocSummary[] | null = fetched;
          for (const [id, { saved, touch }] of during) docs = patchDocSummary(docs, id, saved, { touch });
          during = new Map();
          set({ docs, error: null });
        },
        (e: unknown) => {
          if (mine !== latest) return;
          fetching = false;
          set({
            docs: state.docs,
            error: e instanceof Error ? `Could not load documents (${e.message}).` : 'Could not load documents.',
          });
        },
      );
    },
    applySaved(id, saved, opts) {
      const touch = opts?.touch ?? false;
      if (fetching) during.set(id, { saved, touch });
      const docs = patchDocSummary(state.docs, id, saved, { touch });
      if (docs !== state.docs) set({ docs, error: state.error });
    },
  };
}
