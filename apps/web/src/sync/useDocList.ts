import { useEffect, useState, useSyncExternalStore } from 'react';
import { listDocs } from '../api';
import { createDocListStore, type DocListState, type DocListStore } from './docList';

/**
 * The document list, fetched once on mount. `store.applySaved` patches it after a save and
 * `store.refresh` refetches it (Retry); both are stable, so they can be passed down as props.
 */
export function useDocList(): DocListState & { store: DocListStore } {
  const [store] = useState(() => createDocListStore(listDocs));
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  useEffect(() => store.refresh(), [store]);
  return { ...state, store };
}
