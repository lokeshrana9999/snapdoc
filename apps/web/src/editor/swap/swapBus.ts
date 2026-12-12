/**
 * Tells the shell that a picture was chosen to swap into a document image. The image node views
 * live inside Tiptap and know nothing of the document session (saved revision, restore path), so
 * like editVersion.ts this is a module-level hand-off: the node view publishes, the shell (which
 * owns the session and renders the dialog) listens.
 */
import type { ImageName } from '@snapdoc/contracts';

export interface SwapRequest {
  name: ImageName;
  alt: string;
  /** The file the user picked. */
  file: File;
  /** The "Swap image" button; focus returns to it when the dialog closes. */
  opener: HTMLElement | null;
}

type Listener = (request: SwapRequest) => void;

const listeners = new Set<Listener>();

export function requestSwap(request: SwapRequest): void {
  for (const fn of [...listeners]) fn(request);
}

export function onSwapRequest(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
