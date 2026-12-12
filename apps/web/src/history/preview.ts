/**
 * Read-only preview of a version: the print HTML of its markdown (the same renderer as the PDF),
 * with each image composited from the version's own edit layer. Shown in a sandboxed iframe.
 *
 * Fail closed, like the document view: an image whose layer cannot be drawn (other pixels on
 * disk now, or compositing failed) shows its alt text, never the unedited original.
 *
 * What is drawn is remembered (cache.ts): a composited image by its original's hash, its layer's hash
 * and its size, a preview page by the version and the keys of its images. The composites run one at a
 * time with a turn of the event loop between them, and the PNG is encoded off the main thread
 * (`toBlob`), so opening a version with many images never freezes the drawer. The print renderer
 * (Shiki and the markdown pipeline) is loaded when a preview is first asked for, not with the drawer.
 */
import { compose, isEmptyLayer, outputWindow } from '@snapdoc/annotate';
import type { DocId, ImageName, VersionDetail } from '@snapdoc/contracts';
import { imageUrl } from '../api';
import { createDomCanvas, getImageInfo, loadAssets } from '../annotate/useImageAssets';
import { createCachedProducer, createSerialQueue, imageKey, previewKey, SizedLru } from './cache';

type VersionImage = NonNullable<VersionDetail['images']>[number];

/** Widest composite drawn for the preview, in pixels. */
const PREVIEW_MAX_WIDTH = 1400;
/** Widest composite drawn for a thumbnail in the history list, in pixels (shown at about half). */
const THUMB_MAX_WIDTH = 240;

const absolute = (path: string) => new URL(path, window.location.href).href;

/** A composited image: a bounded number, and a bounded total size (a 1400 px PNG is megabytes of text). */
const previewImages = createCachedProducer(new SizedLru(24, 40_000_000));
const thumbImages = createCachedProducer(new SizedLru(64, 8_000_000));
/** Whole preview pages (they embed their images, so only a few). */
const pages = new SizedLru(3, 24_000_000);
/** Every composite and PNG encode of the drawer goes through here, one at a time. */
const enqueue = createSerialQueue();

/** What drawing `image` takes: nothing (it cannot be shown), a URL (no edits), or a composite. */
type Drawing = { kind: 'none' } | { kind: 'plain'; url: string } | { kind: 'composite'; layer: NonNullable<VersionImage['layer']> };

function drawingOf(docId: DocId, image: VersionImage): Drawing {
  if (!image.layer || isEmptyLayer(image.layer)) {
    return image.sha256 === null ? { kind: 'none' } : { kind: 'plain', url: absolute(imageUrl(docId, image.name as ImageName)) };
  }
  return image.originalMatches ? { kind: 'composite', layer: image.layer } : { kind: 'none' };
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('could not read the image'));
    reader.readAsDataURL(blob);
  });
}

/** PNG data URL of a canvas. The encode runs off the main thread where `toBlob` exists. */
async function encodePng(canvas: HTMLCanvasElement): Promise<string> {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (blob) return readAsDataUrl(blob);
  }
  return canvas.toDataURL('image/png');
}

/** The source of one image as the version had it, or undefined when it cannot be shown without its edits. */
function imageSource(
  docId: DocId,
  image: VersionImage,
  maxWidth: number,
  producer: ReturnType<typeof createCachedProducer>,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const drawing = drawingOf(docId, image);
  if (drawing.kind === 'none') return Promise.resolve(undefined);
  if (drawing.kind === 'plain') return Promise.resolve(drawing.url);
  const name = image.name as ImageName;
  return producer.run(
    imageKey(docId, image, maxWidth),
    async (wanted) => {
      // Metadata and pixels load alongside each other (the info list is one request for all the
      // images asking in this turn); only the drawing waits its turn.
      const info = await getImageInfo(docId, name);
      const assets = await loadAssets(docId, info);
      return enqueue(async () => {
        if (!wanted()) return undefined; // the version was left while this waited in line
        const win = outputWindow(drawing.layer, info.width, info.height);
        const canvas = compose({
          image: assets.image,
          source: assets.env.source,
          env: assets.env,
          layer: drawing.layer,
          scale: Math.min(1, maxWidth / win.w),
          createCanvas: createDomCanvas,
        }) as HTMLCanvasElement;
        return encodePng(canvas);
      });
    },
    signal,
  );
}

/** What the history list can show for one image of a version right now. */
export type ThumbState = { state: 'none' } | { state: 'ready'; src: string } | { state: 'pending' };

/**
 * The thumbnail if it needs no work (an unedited image is just its URL; a drawn one may be cached),
 * 'none' when it can never be shown (no pixels, or today's original is not the version's), else 'pending'.
 */
export function peekThumbnail(docId: DocId, detail: VersionDetail, name: string): ThumbState {
  const image = detail.images?.find((i) => i.name === name);
  if (!image) return { state: 'none' };
  const drawing = drawingOf(docId, image);
  if (drawing.kind === 'none') return { state: 'none' };
  if (drawing.kind === 'plain') return { state: 'ready', src: drawing.url };
  const key = imageKey(docId, image, THUMB_MAX_WIDTH);
  const hit = key === null ? undefined : thumbImages.peek(key);
  return hit === undefined ? { state: 'pending' } : { state: 'ready', src: hit };
}

/**
 * A small picture of one image as this version had it, for the history list. Same fail-closed rule
 * as the preview: an image that cannot be drawn with its edits gives `undefined`, never the original.
 * `signal` says the caller left: queued drawing nobody else waits for is skipped.
 */
export async function thumbnailSource(docId: DocId, detail: VersionDetail, name: string, signal?: AbortSignal): Promise<string | undefined> {
  const image = detail.images?.find((i) => i.name === name);
  if (!image) return undefined;
  try {
    return await imageSource(docId, image, THUMB_MAX_WIDTH, thumbImages, signal);
  } catch (error) {
    console.warn('[history] could not draw a thumbnail of', name, error);
    return undefined;
  }
}

/** The preview page if it was built before (same version, title and image layers), else undefined. */
export function peekPreviewHtml(docId: DocId, detail: VersionDetail, title: string): string | undefined {
  const key = previewKey(docId, detail, title, PREVIEW_MAX_WIDTH);
  return key === null ? undefined : pages.get(key);
}

/**
 * Full HTML document for the iframe's srcdoc. Text-only versions show image alt texts. Rejects when
 * `signal` aborts (the caller left); a page built for the same version is returned from memory.
 */
export async function previewHtml(docId: DocId, detail: VersionDetail, title: string, signal?: AbortSignal): Promise<string> {
  const key = previewKey(docId, detail, title, PREVIEW_MAX_WIDTH);
  const hit = key === null ? undefined : pages.get(key);
  if (hit !== undefined) return hit;
  const printing = import('@snapdoc/markdown/print');
  printing.catch(() => undefined); // awaited below; if the caller leaves first, nobody else reports it
  const sources = new Map<string, string>();
  await Promise.all(
    (detail.images ?? []).map(async (image) => {
      try {
        const src = await imageSource(docId, image, PREVIEW_MAX_WIDTH, previewImages, signal);
        if (src) sources.set(image.name, src);
      } catch (error) {
        console.warn('[history] could not draw', image.name, error);
      }
    }),
  );
  if (signal?.aborted) throw new DOMException('The preview was cancelled', 'AbortError');
  const { toPrintHtml } = await printing;
  const html = await toPrintHtml(detail.markdown, { title, imageUrl: (name) => sources.get(name) });
  if (key !== null) pages.set(key, html);
  return html;
}
