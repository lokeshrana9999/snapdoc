import { useEffect } from 'react';

const hasFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files');

/**
 * A file dropped anywhere outside the editor would make the browser navigate to it and throw
 * the open document (and any unsaved text) away. Cancel those drops at the window.
 */
export function useFileDropGuard(): void {
  useEffect(() => {
    const guard = (e: DragEvent): void => {
      if (hasFiles(e)) e.preventDefault();
    };
    window.addEventListener('dragover', guard);
    window.addEventListener('drop', guard);
    return () => {
      window.removeEventListener('dragover', guard);
      window.removeEventListener('drop', guard);
    };
  }, []);
}
