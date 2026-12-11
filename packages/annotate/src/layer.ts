import type { Box, EditLayer } from '@snapdoc/contracts';
import type { ToolDefaults } from './define';

export const DEFAULT_COLOR = '#e5484d';

export type LayerSource = EditLayer['source'];

export function emptyLayer(source: LayerSource): EditLayer {
  return { schema: 1, source: { ...source }, crop: null, items: [] };
}

/**
 * Snap a crop to whole native pixels inside the image: integer x/y/w/h, w and h at least 1,
 * and x + w <= width, y + h <= height. Works from the edges so the window never shrinks
 * by more than the clamping needs.
 */
export function clampCrop(box: Box, width: number, height: number): Box {
  const x0 = Math.min(Math.max(Math.round(box.x), 0), width - 1);
  const y0 = Math.min(Math.max(Math.round(box.y), 0), height - 1);
  const x1 = Math.min(Math.max(Math.round(box.x + box.w), x0 + 1), width);
  const y1 = Math.min(Math.max(Math.round(box.y + box.h), y0 + 1), height);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** True when the crop is absent or covers the whole image (so it can be stored as null). */
export function isFullCrop(crop: Box | null, width: number, height: number): boolean {
  return !crop || (crop.x === 0 && crop.y === 0 && crop.w === width && crop.h === height);
}

/** A layer with no items and no effective crop is the same as no layer. */
export function isEmptyLayer(layer: EditLayer): boolean {
  return layer.items.length === 0 && isFullCrop(layer.crop, layer.source.width, layer.source.height);
}

/** Creation defaults scaled to the image, so 4K and 1280 px screenshots look alike on the page. */
export function defaultsForImage(width: number): ToolDefaults {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  return {
    color: DEFAULT_COLOR,
    strokeWidth: round2(Math.max(1, width / 400)),
    fontSize: round2(Math.max(10, width / 50)),
  };
}
