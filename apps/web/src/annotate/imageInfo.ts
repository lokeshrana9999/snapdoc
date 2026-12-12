/**
 * Which images a document holds (name, hash, size, edit hash): one list per document, shared.
 *
 * Images mount in waves as the document scrolls, and each one asks for its own entry. The list is
 * therefore kept as a completed index (a map by name) next to the request in flight: the first
 * caller starts the request, callers that arrive meanwhile join it, and callers that arrive later
 * read the index, until it expires or something this tab did changes the images.
 *
 * Why it is safe to keep: the index is dropped (`invalidateImageInfo`) when this tab publishes an
 * edit layer (editVersion.ts), uploads a picture, swaps one or restores a version (api.ts tells us),
 * and it expires after `INFO_TTL_MS` for what other tabs do. A request that was in flight when the
 * index was dropped finishes for its own callers but is never stored.
 */
import type { DocId, ImageInfo, ImageName } from '@snapdoc/contracts';
import { listImages, onImagesChanged } from '../api';

/** How long a completed index is trusted. Short: another tab can change an image without telling us. */
export const INFO_TTL_MS = 10_000;

type Index = ReadonlyMap<ImageName, ImageInfo>;

const completed = new Map<DocId, { byName: Index; at: number }>();
const inFlight = new Map<DocId, Promise<Index>>();

function load(docId: DocId): Promise<Index> {
  const joined = inFlight.get(docId);
  if (joined) return joined;
  const request: Promise<Index> = listImages(docId)
    .then((list) => {
      const byName: Index = new Map(list.map((info) => [info.name, info]));
      // Dropped while it was on its way (an upload, a swap, a published edit): its answer may be older than the change.
      if (inFlight.get(docId) === request) completed.set(docId, { byName, at: Date.now() });
      return byName;
    })
    .finally(() => {
      if (inFlight.get(docId) === request) inFlight.delete(docId);
    });
  inFlight.set(docId, request);
  return request;
}

/** Forget what is known about `docId`'s images (all documents when omitted), including a request on its way. */
export function invalidateImageInfo(docId?: DocId): void {
  if (docId === undefined) {
    completed.clear();
    inFlight.clear();
    return;
  }
  completed.delete(docId);
  inFlight.delete(docId);
}

onImagesChanged((docId) => invalidateImageInfo(docId));

const notFound = (name: ImageName): Error => new Error(`Image ${name} not found`);

/**
 * The entry for one image. A name the fresh index does not know is asked again (the picture may have
 * been added since), so a missing image costs one request per call, as before.
 */
export function getImageInfo(docId: DocId, name: ImageName): Promise<ImageInfo> {
  const hit = completed.get(docId);
  if (hit && Date.now() - hit.at < INFO_TTL_MS) {
    const info = hit.byName.get(name);
    if (info) return Promise.resolve(info);
    completed.delete(docId);
  } else if (hit) {
    completed.delete(docId);
  }
  return load(docId).then((byName) => {
    const info = byName.get(name);
    if (!info) throw notFound(name);
    return info;
  });
}
