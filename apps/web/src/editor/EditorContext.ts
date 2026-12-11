import { createContext, useContext } from 'react';
import type { DocId, ImageName } from '@snapdoc/contracts';

/** What node views need from the surrounding editor, without threading props through Tiptap. */
export interface EditorEnv {
  docId: DocId;
  /** Open the full-screen image editor. */
  editImage(name: ImageName, alt: string): void;
}

export const EditorEnvContext = createContext<EditorEnv | null>(null);

export function useEditorEnv(): EditorEnv {
  const env = useContext(EditorEnvContext);
  if (!env) throw new Error('useEditorEnv outside <Editor>');
  return env;
}
