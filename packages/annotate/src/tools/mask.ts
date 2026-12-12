import { z } from 'zod';
import type { Box } from '@snapdoc/contracts';
import { defineTool } from '../define';
import { BoxSchema, MIN_GESTURE_PX, boxFromPoints, normaliseBox, projectBox, resetState, translateBox } from './common';

/**
 * Mask: an opaque privacy rectangle. Where Blur is cosmetic (a mosaic or a dark box the user
 * tunes), a mask is the redaction the privacy flow produces: one flat colour, always fully opaque,
 * snapped outward to whole native pixels, so exports hold no recoverable pixel under it.
 *
 * - The colour is fixed (`MASK_FILL`), so the tool has no `restyle`: a style preset can never make
 *   a mask translucent or light.
 * - It fails closed: an item that fails the schema (a newer build's extra mode, a negative size)
 *   but still has a usable box is drawn solid, exactly as a valid mask would be.
 * - Drawn in array order like any item: a later item draws on top of it, a mask drawn last covers
 *   everything below it.
 */
const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('mask'),
  box: BoxSchema,
});
export type MaskItem = z.infer<typeof schema>;

/** The flat fill of an accepted mask (the prototype's accepted-mask colour). */
export const MASK_FILL = '#263638';

/** Snap a box outward to whole native pixels so a mask never leaves a fringe. */
function snapOut(box: Box): Box {
  const x0 = Math.floor(box.x);
  const y0 = Math.floor(box.y);
  const x1 = Math.ceil(box.x + box.w);
  const y1 = Math.ceil(box.y + box.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function usableBox(value: unknown): Box | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, w, h } = value as Record<string, unknown>;
  if (
    typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number' ||
    !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) ||
    w === 0 || h === 0
  ) {
    return null;
  }
  return { x: w < 0 ? x + w : x, y: h < 0 ? y + h : y, w: Math.abs(w), h: Math.abs(h) };
}

export const mask = defineTool<MaskItem>({
  type: 'mask',
  order: 52,
  label: 'Mask',
  hotkey: 'M',
  icon: 'M3 7h18v10H3zM7 12h10',
  handles: 'box',
  schema,
  create({ id, from, to }) {
    const box = boxFromPoints(from, to);
    if (box.w < MIN_GESTURE_PX || box.h < MIN_GESTURE_PX) return null;
    return { id, type: 'mask', box: snapOut(box) };
  },
  draw(ctx, item) {
    const b = snapOut(item.box);
    ctx.save();
    resetState(ctx);
    ctx.fillStyle = MASK_FILL;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.restore();
  },
  bounds: (item): Box => item.box,
  translate: (item, dx, dy) => ({ ...item, box: translateBox(item.box, dx, dy) }),
  // The box through `pt` (two decimals, like every tool); draw() snaps it outward to whole pixels,
  // so the mapped region is always fully covered and a round trip stays within rounding.
  project: (item, projection) => ({ ...item, box: projectBox(item.box, projection) }),
  resize: (item, box) => ({ ...item, box: snapOut(normaliseBox(box)) }),
  failClosed(raw) {
    const box = usableBox((raw as { box?: unknown }).box);
    return box ? { id: String(raw.id ?? 'mask'), type: 'mask', box } : null;
  },
});
