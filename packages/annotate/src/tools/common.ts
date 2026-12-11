/** Shared bits for tool files: style schema, geometry helpers, deterministic context reset. */
import { z } from 'zod';
import type { Box, Pt } from '@snapdoc/contracts';
import { BoxSchema, PtSchema } from '@snapdoc/contracts';
import type { Ctx2D } from '../define';

export { BoxSchema, PtSchema };

export const StyleSchema = z.object({
  color: z.string().min(1),
  width: z.number().positive(),
});
export type Style = z.infer<typeof StyleSchema>;

/** Gestures smaller than this (native px) in either axis mean nothing. */
export const MIN_GESTURE_PX = 3;

/** Normalised box spanned by two points. */
export function boxFromPoints(a: Pt, b: Pt): Box {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}

/** A copy with positive size: negative w/h flip the origin, and w/h are at least 1. */
export function normaliseBox(box: Box): Box {
  let { x, y, w, h } = box;
  if (w < 0) { x += w; w = -w; }
  if (h < 0) { y += h; h = -h; }
  return { x, y, w: Math.max(w, 1), h: Math.max(h, 1) };
}

export function translateBox(box: Box, dx: number, dy: number): Box {
  return { ...box, x: box.x + dx, y: box.y + dy };
}

export function translatePt(p: Pt, dx: number, dy: number): Pt {
  return { x: p.x + dx, y: p.y + dy };
}

/**
 * Put the context into a known state before a tool draws, so the same draw() gives the same
 * pixels whether it runs on a fresh compose() canvas or on a Konva canvas that has had
 * other shapes drawn on it. Call inside save()/restore().
 */
export function resetState(ctx: Ctx2D): void {
  ctx.globalAlpha = 1;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.setLineDash([]);
}
