/**
 * Loads what drawing needs for one image: its ImageInfo, the decoded bitmap and the draw
 * environment (font, text measuring, lazily read source pixels). Everything heavy is cached
 * per sha256 at module level, so reopening the editor or re-rendering a doc view is instant.
 */
import {
  createEnv,
  DEFAULT_FONT_FAMILY,
  readSourcePixels,
  type CanvasLike,
  type DrawEnv,
  type SourcePixels,
} from '@snapdoc/annotate';
import type { DocId, ImageInfo, ImageName } from '@snapdoc/contracts';
import { imageUrl, listImages } from '../api';

export interface ImageAssets {
  info: ImageInfo;
  image: HTMLImageElement;
  env: DrawEnv;
}

export const createDomCanvas = (width: number, height: number): CanvasLike => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

/** Decoded bitmaps and draw environments (with their pixel reads) are big: keep few. */
const MAX_IMAGES = 6;
const MAX_ENVS = 4;

function remember<V>(cache: Map<string, V>, key: string, value: V, max: number): V {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > max) cache.delete(cache.keys().next().value as string);
  return value;
}

const images = new Map<string, Promise<HTMLImageElement>>();
const envs = new Map<string, DrawEnv>();
const infoInFlight = new Map<DocId, Promise<ImageInfo[]>>();
let fontsReady: Promise<void> | null = null;

/** The doc list is shared by every image mounting in the same tick: one request, not N. */
export function getImageInfo(docId: DocId, name: ImageName): Promise<ImageInfo> {
  let list = infoInFlight.get(docId);
  if (!list) {
    list = listImages(docId).finally(() => infoInFlight.delete(docId));
    infoInFlight.set(docId, list);
  }
  return list.then((all) => {
    const info = all.find((i) => i.name === name);
    if (!info) throw new Error(`Image ${name} not found`);
    return info;
  });
}

/** Canvas text needs the web font loaded before the first measure or draw, or it falls back. */
function ensureFonts(): Promise<void> {
  fontsReady ??= (async () => {
    try {
      const family = DEFAULT_FONT_FAMILY.split(',')[0]?.trim() ?? 'Inter';
      await document.fonts.load(`16px ${family}`);
    } catch {
      /* no font API or font missing: the fallback stack still draws */
    }
  })();
  return fontsReady;
}

/**
 * Source pixels are read on first access only: a doc view of an image with no blur never
 * pays for a 3840x2160 getImageData.
 */
function lazyPixels(image: HTMLImageElement, width: number, height: number): SourcePixels {
  let cached: SourcePixels | null = null;
  const read = () => (cached ??= readSourcePixels(image, width, height, createDomCanvas));
  return {
    width,
    height,
    get data() {
      return read().data;
    },
  };
}

function loadImage(info: ImageInfo, docId: DocId): Promise<HTMLImageElement> {
  const hit = images.get(info.sha256);
  if (hit) return remember(images, info.sha256, hit, MAX_IMAGES);
  const img = new Image();
  img.decoding = 'async';
  img.src = imageUrl(docId, info.name);
  const promise = img.decode().then(() => {
    // Pixels are sampled by native coordinates: a bitmap of another size would blur the wrong area.
    if (img.naturalWidth !== info.width || img.naturalHeight !== info.height) {
      throw new Error(
        `${info.name} is ${img.naturalWidth}x${img.naturalHeight} but the server reports ${info.width}x${info.height}`,
      );
    }
    return img;
  });
  promise.catch(() => images.delete(info.sha256));
  return remember(images, info.sha256, promise, MAX_IMAGES);
}

export async function loadAssets(docId: DocId, info: ImageInfo): Promise<ImageAssets> {
  const [image] = await Promise.all([loadImage(info, docId), ensureFonts()]);
  let env = envs.get(info.sha256);
  if (!env) env = createEnv(lazyPixels(image, info.width, info.height), createDomCanvas);
  return { info, image, env: remember(envs, info.sha256, env, MAX_ENVS) };
}
