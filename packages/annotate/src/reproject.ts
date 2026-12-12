import type { Box, EditItem, EditLayer, Pt } from '@snapdoc/contracts';
import type { DrawEnv, Projection } from './define';
import { drawableItem } from './drawable';
import { clampCrop, isFullCrop } from './layer';
import type { LayerSource } from './layer';
import { getTool } from './registry';
import { round2 } from './tools/common';

/**
 * Screenshot swap (phase 7.5d Refresh): carry an edit layer from the old original onto a new one.
 *
 * - `stretch`: map the full old image onto the full new image (x and y scale independently).
 * - `fit`: keep the aspect ratio; the old image is scaled to fit inside the new one, centred.
 * - `fill`: keep the aspect ratio; the old image is scaled to cover the new one, centred.
 *
 * Marks are reprojected against UNCROPPED pixels (the crop is a window, never an item origin): the
 * crop box maps through the same projection and is clamped to the new image (null stays null).
 * Items are mapped with their tool's `project`, or translated by their bounds' centre when the tool
 * has none. Unknown item types are carried over unchanged. Pure: never mutates `layer`.
 */
export type Placement = 'stretch' | 'fit' | 'fill';

export interface ReprojectResult {
  layer: EditLayer;
  /** True when old and new aspect ratios differ by more than 0.5 %: the UI must ask to confirm. */
  aspectChanged: boolean;
  /** Items whose projected bounds fall entirely outside the new image (kept, but flagged). */
  offImage: string[];
}

/** Aspect ratios closer than this (relative) count as the same: no confirmation needed. */
const ASPECT_TOLERANCE = 0.005;

/**
 * The mapping from `from`'s native pixels to `to`'s. `pt` is exact (unrounded); `scale` scales
 * lengths: the geometric mean of the axis factors for `stretch`, the uniform factor otherwise.
 */
export function projectionFor(from: LayerSource, to: LayerSource, placement: Placement): Projection {
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  if (placement === 'stretch') {
    return { pt: (p) => ({ x: p.x * sx, y: p.y * sy }), scale: Math.sqrt(sx * sy) };
  }
  const s = placement === 'fit' ? Math.min(sx, sy) : Math.max(sx, sy);
  const ox = (to.width - from.width * s) / 2;
  const oy = (to.height - from.height * s) / 2;
  return { pt: (p) => ({ x: p.x * s + ox, y: p.y * s + oy }), scale: s };
}

/**
 * Draw environment for `bounds()` only: tools read the image size and measure text, never pixels.
 * Text is measured with a fixed advance (0.55 em per character), so results do not depend on any
 * canvas or font and the same layer always reprojects the same way.
 */
function boundsEnv(source: LayerSource): DrawEnv {
  return {
    source: { width: source.width, height: source.height, data: new Uint8Array(0) },
    fontFamily: 'sans-serif',
    measureText(text, font) {
      const m = /(\d+(?:\.\d+)?)px/.exec(font);
      const size = m ? Number(m[1]) : 16;
      return text.length * size * 0.55;
    },
  };
}

function centre(b: Box): Pt {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

/**
 * One item into the new space, or the item itself when it cannot be mapped:
 * - unknown type: kept unchanged (written by a newer build);
 * - known type that fails its schema: a tool with `failClosed` (blur) is mapped as the item it
 *   would be drawn as (a solid box), so a redaction never turns back into a weaker one; without a
 *   usable fail-closed form the item is not drawn today and is kept unchanged.
 */
function projectItem(item: EditItem, from: LayerSource, projection: Projection): EditItem {
  const tool = getTool(item.type);
  if (!tool) return item;
  let source: EditItem = item;
  if (!tool.schema.safeParse(item).success) {
    const closed = tool.failClosed ? tool.failClosed(item) : null;
    if (!closed) return item;
    source = closed;
  }
  if (tool.project) return tool.project(source, projection);
  // No `project`: keep the size, move the bounds' centre to where the old centre lands.
  const c = centre(tool.bounds(source, boundsEnv(from)));
  const p = projection.pt(c);
  return tool.translate(source, round2(p.x - c.x), round2(p.y - c.y));
}

/** True when the item (already projected) draws nothing inside the new image. */
function isOffImage(item: EditItem, to: LayerSource): boolean {
  const tool = getTool(item.type);
  const drawn = drawableItem(item);
  if (!tool || !drawn) return false;
  const b = tool.bounds(drawn, boundsEnv(to));
  return b.x >= to.width || b.x + b.w <= 0 || b.y >= to.height || b.y + b.h <= 0;
}

export function reprojectLayer(layer: EditLayer, to: LayerSource, placement: Placement): ReprojectResult {
  const from = layer.source;
  const projection = projectionFor(from, to, placement);
  const items = layer.items.map((item) => projectItem(structuredClone(item), from, projection));

  let crop: Box | null = null;
  if (layer.crop) {
    const a = projection.pt({ x: layer.crop.x, y: layer.crop.y });
    const b = projection.pt({ x: layer.crop.x + layer.crop.w, y: layer.crop.y + layer.crop.h });
    const mapped = clampCrop(
      { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) },
      to.width,
      to.height,
    );
    crop = isFullCrop(mapped, to.width, to.height) ? null : mapped;
  }

  const fromAspect = from.width / from.height;
  const toAspect = to.width / to.height;
  return {
    layer: { ...structuredClone(layer), source: { ...to }, crop, items },
    aspectChanged: Math.abs(fromAspect - toAspect) / fromAspect > ASPECT_TOLERANCE,
    offImage: items.filter((item) => isOffImage(item, to)).map((item) => item.id),
  };
}
