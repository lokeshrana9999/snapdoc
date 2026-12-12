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

/** Near-black on light colours, white on dark ones, so text over `color` stays readable. */
export function contrastColor(color: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return '#ffffff';
  const n = parseInt(m[1] as string, 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? '#111111' : '#ffffff';
}

/** Copy of an item's `style` with a preset's colour and stroke width (rect, ellipse, arrow). */
export function restyleStroke<T extends { style: Style }>(item: T, style: { color: string; strokeWidth: number }): T {
  return { ...item, style: { ...item.style, color: style.color, width: style.strokeWidth } };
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
