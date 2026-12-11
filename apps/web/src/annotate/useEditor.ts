import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import type { EditLayer } from '@snapdoc/contracts';
import type { EditorState, EditorStore } from './store';

export const EditorStoreContext = createContext<EditorStore | null>(null);

export function useEditorStore(): EditorStore {
  const store = useContext(EditorStoreContext);
  if (!store) throw new Error('useEditorStore outside <EditorStoreContext.Provider>');
  return store;
}

/** Select a slice of the editor state; re-renders only when that slice changes. */
export function useEditor<T>(selector: (state: EditorState) => T): T {
  return useStore(useEditorStore(), selector);
}

/** The current layer (the history's present). */
export const useLayer = (): EditLayer => useEditor((s) => s.history.present);
