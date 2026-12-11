/**
 * The compositor: original pixels + edit layer -> canvas. One code path for the doc view,
 * PDF raster, tests and (through the Konva adapter) the editor.
 *
 * Environment-agnostic: callers inject `createCanvas` (Node: @napi-rs/canvas; browser:
 * document.createElement('canvas') or OffscreenCanvas).
 */
import type { Box, EditLayer } from '@snapdoc/contracts';
import type { Ctx2D, DrawEnv, SourcePixels } from './define';
import { drawableItem } from './drawable';
import { clampCrop } from './layer';
import { getTool } from './registry';

export const DEFAULT_FONT_FAMILY = 'Inter, Arial, sans-serif';

/** The part of a canvas this package uses. HTMLCanvasElement, OffscreenCanvas and napi Canvas fit. */
export interface CanvasLike {
  width: number;
  height: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getContext(id: '2d'): any;
}
export type CreateCanvas = (width: number, height: number) => CanvasLike;

/** Build the draw environment. `measureText` runs on a scratch context from `createCanvas`. */
export function createEnv(
  source: SourcePixels,
  createCanvas: CreateCanvas,
  fontFamily: string = DEFAULT_FONT_FAMILY,
): DrawEnv {
  const scratch = createCanvas(1, 1).getContext('2d') as Ctx2D;
  return {
    source,
    fontFamily,
    measureText(text, font) {
      scratch.font = font;
      return scratch.measureText(text).width;
    },
  };
}

/** Read the RGBA pixels of a drawable at native size (what `env.source` needs). */
export function readSourcePixels(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  image: any,
  width: number,
  height: number,
  createCanvas: CreateCanvas,
): SourcePixels {
  const c = createCanvas(width, height);
  const ctx = c.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const d = ctx.getImageData(0, 0, width, height);
  return { width, height, data: d.data };
}

/** Draw the original at native size. Shared by compose() and the Konva base shape. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function drawBase(ctx: Ctx2D, image: any): void {
  ctx.imageSmoothingEnabled = true;
  (ctx as unknown as { imageSmoothingQuality: string }).imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0);
}

/**
 * Draw every drawable item in array order (z-order; see drawableItem()). Unknown types and
 * items that fail their tool's schema are skipped, never thrown: an older build must be able
 * to open a newer layer. The one exception is a malformed blur with a usable box, which is
 * drawn as a solid box so redactions fail closed. The context transform (zoom, crop offset) is the caller's business.
 */
export function drawItems(ctx: Ctx2D, layer: Pick<EditLayer, 'items'>, env: DrawEnv): void {
  for (const item of layer.items) {
    const d = drawableItem(item);
    if (!d) continue;
    getTool(d.type)!.draw(ctx, d, env);
  }
}

export interface ComposeOptions {
  /** Drawable of the original at native size (HTMLImageElement, ImageBitmap, canvas, napi Image). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  image: any;
  /** RGBA of the original at native size (see readSourcePixels). */
  source: SourcePixels;
  layer: EditLayer;
  /** Output pixels per native pixel. Default 1. */
  scale?: number;
  /** Output only the crop window (default) or the full image. */
  applyCrop?: boolean;
  createCanvas: CreateCanvas;
  fontFamily?: string;
  /** Reuse an env (and its scratch canvas) across calls. */
  env?: DrawEnv;
}

/** Window composed for these options: the crop (clamped) or the full image. */
export function outputWindow(layer: EditLayer, width: number, height: number, applyCrop = true): Box {
  return applyCrop && layer.crop ? clampCrop(layer.crop, width, height) : { x: 0, y: 0, w: width, h: height };
}

export function compose(opts: ComposeOptions): CanvasLike {
  const { image, source, layer, createCanvas } = opts;
  const scale = opts.scale ?? 1;
  const win = outputWindow(layer, source.width, source.height, opts.applyCrop ?? true);
  const canvas = createCanvas(Math.max(1, Math.round(win.w * scale)), Math.max(1, Math.round(win.h * scale)));
  const ctx = canvas.getContext('2d') as Ctx2D;
  const env = opts.env ?? createEnv(source, createCanvas, opts.fontFamily ?? DEFAULT_FONT_FAMILY);
  ctx.scale(scale, scale);
  ctx.translate(-win.x, -win.y);
  drawBase(ctx, image);
  drawItems(ctx, layer, env);
  return canvas;
}
