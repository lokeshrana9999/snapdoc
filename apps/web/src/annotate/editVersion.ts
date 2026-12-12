/**
 * Tiny pub-sub that tells the document view an image's edit layer changed.
 * The editor publishes every saved layer (or null after a delete); AnnotatedImage re-renders
 * from the published layer without another request. Module-level so the editor modal and
 * the image node views, which live in different React trees, share it.
 */
import { useSyncExternalStore } from 'react';
import type { DocId, EditLayer, ImageName } from '@snapdoc/contracts';
import { invalidateImageInfo } from './imageInfo';

export interface PublishedEdit {
  version: number;
  /** The layer as last saved in this tab; null when it was deleted. */
  layer: EditLayer | null;
}

const entries = new Map<string, PublishedEdit>();
const listeners = new Set<() => void>();

const keyOf = (docId: DocId, name: ImageName) => `${docId}/${name}`;

export function publishEdit(docId: DocId, name: ImageName, layer: EditLayer | null): void {
  const key = keyOf(docId, name);
  // The image's edit hash changed on the server: a cached list would still carry the old one.
  invalidateImageInfo(docId);
  entries.set(key, { version: (entries.get(key)?.version ?? 0) + 1, layer });
  for (const fn of [...listeners]) fn();
}

/** The layer saved by this tab since load, if any. Newer than anything fetched earlier. */
export function getPublishedEdit(docId: DocId, name: ImageName): PublishedEdit | undefined {
  return entries.get(keyOf(docId, name));
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Bumps whenever a layer for this image is saved, so AnnotatedImage can re-render. */
export function useEditVersion(docId: DocId, name: ImageName): number {
  return useSyncExternalStore(subscribe, () => entries.get(keyOf(docId, name))?.version ?? 0);
}
