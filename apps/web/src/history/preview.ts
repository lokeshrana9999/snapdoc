/**
 * Read-only preview of a version: the print HTML of its markdown (the same renderer as the PDF),
 * with each image composited from the version's own edit layer. Shown in a sandboxed iframe.
 *
 * Fail closed, like the document view: an image whose layer cannot be drawn (other pixels on
 * disk now, or compositing failed) shows its alt text, never the unedited original.
 */
import { compose, isEmptyLayer, outputWindow } from '@snapdoc/annotate';
import type { DocId, ImageName, VersionDetail } from '@snapdoc/contracts';
import { toPrintHtml } from '@snapdoc/markdown/print';
import { imageUrl } from '../api';
import { createDomCanvas, getImageInfo, loadAssets } from '../annotate/useImageAssets';

/** Widest composite drawn for the preview, in pixels. */
const PREVIEW_MAX_WIDTH = 1400;

const absolute = (path: string) => new URL(path, window.location.href).href;

async function imageSource(docId: DocId, image: NonNullable<VersionDetail['images']>[number]): Promise<string | undefined> {
  const name = image.name as ImageName;
  if (!image.layer || isEmptyLayer(image.layer)) return image.sha256 === null ? undefined : absolute(imageUrl(docId, name));
  if (!image.originalMatches) return undefined;
  const info = await getImageInfo(docId, name);
  const assets = await loadAssets(docId, info);
  const win = outputWindow(image.layer, info.width, info.height);
  const canvas = compose({
    image: assets.image,
    source: assets.env.source,
    env: assets.env,
    layer: image.layer,
    scale: Math.min(1, PREVIEW_MAX_WIDTH / win.w),
    createCanvas: createDomCanvas,
  }) as HTMLCanvasElement;
  return canvas.toDataURL('image/png');
}

/** Full HTML document for the iframe's srcdoc. Text-only versions show image alt texts. */
export async function previewHtml(docId: DocId, detail: VersionDetail, title: string): Promise<string> {
  const sources = new Map<string, string>();
  await Promise.all((detail.images ?? []).map(async (image) => {
    try {
      const src = await imageSource(docId, image);
      if (src) sources.set(image.name, src);
    } catch (error) {
      console.warn('[history] could not draw', image.name, error);
    }
  }));
  return toPrintHtml(detail.markdown, { title, imageUrl: (name) => sources.get(name) });
}
