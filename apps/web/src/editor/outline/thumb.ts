/**
 * What an outline thumbnail shows. Same rule as the document view (annotate/AnnotatedImage): the
 * plain original only when the image has no edit layer, otherwise the composite of the layer over
 * the image, drawn at thumbnail size. When the layer cannot be learned or drawn there is nothing
 * to show: the original is never a fallback, because a masked or blurred screenshot must not leak
 * its pixels into the outline, not even briefly.
 */
import { compose, isEmptyLayer, outputWindow, type CanvasLike, type CreateCanvas } from '@snapdoc/annotate';
import { imageNameFromSrc, type DocId, type EditLayer, type ImageInfo, type ImageName } from '@snapdoc/contracts';
import { getEdit } from '../../api';
import { getPublishedEdit, type PublishedEdit } from '../../annotate/editVersion';
import { whenWritesSettled, writeKey } from '../../annotate/saveLayer';
import { getImageInfo, loadAssets, type ImageAssets } from '../../annotate/useImageAssets';

/** The thumbnail's CSS width (`.snap-ol-thumb` in shell.css). The composite is drawn at this width times the pixel ratio. */
export const THUMB_CSS_WIDTH = 106;

export type ThumbPlan =
  | { kind: 'plain'; width: number; height: number }
  | { kind: 'composite'; assets: ImageAssets; layer: EditLayer };

export interface ThumbDeps {
  getInfo(docId: DocId, name: ImageName): Promise<ImageInfo>;
  getPublished(docId: DocId, name: ImageName): PublishedEdit | undefined;
  settle(key: string): Promise<void>;
  getEdit(docId: DocId, name: ImageName): Promise<EditLayer | null>;
  loadAssets(docId: DocId, info: ImageInfo): Promise<ImageAssets>;
}

const realDeps: ThumbDeps = {
  getInfo: getImageInfo,
  getPublished: getPublishedEdit,
  settle: whenWritesSettled,
  getEdit,
  loadAssets,
};

/** The image file a heading's first image points at; anything else (remote, malformed) gets no thumbnail. */
export function thumbName(src: string | null): ImageName | null {
  if (!src) return null;
  try {
    return imageNameFromSrc(src);
  } catch {
    return null;
  }
}

/**
 * Decide plain or composite for one image, like AnnotatedImage's plan. Any failure (the image
 * list, the layer request, the bitmap) rejects: the caller shows nothing, never the original.
 */
export async function planThumb(docId: DocId, name: ImageName, publishedVersion: number, deps: ThumbDeps = realDeps): Promise<ThumbPlan> {
  const info = await deps.getInfo(docId, name);
  const published = deps.getPublished(docId, name);
  let layer: EditLayer | null;
  if (published && published.version === publishedVersion && publishedVersion > 0) layer = published.layer;
  else if (info.editSha === null) layer = null;
  else {
    await deps.settle(writeKey(docId, name)); // never read a layer an editor is still writing
    layer = await deps.getEdit(docId, name);
  }
  // A layer drawn on other pixels is not applied in the document either: the original is what it shows.
  if (!layer || isEmptyLayer(layer) || layer.source.sha256 !== info.sha256) {
    return { kind: 'plain', width: info.width, height: info.height };
  }
  return { kind: 'composite', assets: await deps.loadAssets(docId, info), layer };
}

/** The composite at thumbnail size: `cssWidth` CSS pixels wide at `dpr`, never enlarged past the source. */
export function renderThumb(assets: ImageAssets, layer: EditLayer, cssWidth: number, dpr: number, createCanvas: CreateCanvas): CanvasLike {
  const win = outputWindow(layer, assets.info.width, assets.info.height);
  const scale = Math.min(1, (cssWidth * dpr) / win.w);
  return compose({ image: assets.image, source: assets.env.source, env: assets.env, layer, scale, createCanvas });
}

/** Width over height of what the thumbnail shows (the crop, if the layer has one). */
export function thumbAspect(assets: ImageAssets, layer: EditLayer): string {
  const win = outputWindow(layer, assets.info.width, assets.info.height);
  return `${win.w} / ${win.h}`;
}
