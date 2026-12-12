import { z } from 'zod';
import type { Box } from '@snapdoc/contracts';
import { defineTool } from '../define';
import { PtSchema, StyleSchema, projectPt, projectStyle, resetState, restyleStroke, translatePt } from './common';

const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('arrow'),
  from: PtSchema,
  to: PtSchema,
  style: StyleSchema,
});
export type ArrowItem = z.infer<typeof schema>;

/** Head length as a multiple of the stroke width; the head is as wide as it is long. */
const HEAD_LEN = 5;
const HEAD_HALF_WIDTH = 0.5;

export const arrow = defineTool<ArrowItem>({
  type: 'arrow',
  order: 30,
  label: 'Arrow',
  hotkey: 'A',
  icon: 'M5 19L19 5M9 5h10v10',
  handles: 'line',
  schema,
  create({ id, from, to, defaults }) {
    if (Math.hypot(to.x - from.x, to.y - from.y) < Math.max(4, defaults.strokeWidth * 2)) return null;
    return { id, type: 'arrow', from: { ...from }, to: { ...to }, style: { color: defaults.color, width: defaults.strokeWidth } };
  },
  draw(ctx, item) {
    const { from, to, style } = item;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len === 0) return;
    const ux = dx / len;
    const uy = dy / len;
    // Head geometry depends only on stroke width (clamped so a short arrow stays a head).
    const headLen = Math.min(style.width * HEAD_LEN, len);
    const half = headLen * HEAD_HALF_WIDTH;
    const bx = to.x - ux * headLen;
    const by = to.y - uy * headLen;
    ctx.save();
    resetState(ctx);
    ctx.strokeStyle = style.color;
    ctx.fillStyle = style.color;
    ctx.lineWidth = style.width;
    if (len > headLen) {
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      // Stop inside the head so the butt end of the shaft never shows beside the head.
      ctx.lineTo(bx + ux * headLen * 0.5, by + uy * headLen * 0.5);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(bx - uy * half, by + ux * half);
    ctx.lineTo(bx + uy * half, by - ux * half);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },
  bounds(item): Box {
    const { from, to, style } = item;
    const pad = Math.max(style.width, style.width * HEAD_LEN * HEAD_HALF_WIDTH);
    return {
      x: Math.min(from.x, to.x) - pad,
      y: Math.min(from.y, to.y) - pad,
      w: Math.abs(from.x - to.x) + pad * 2,
      h: Math.abs(from.y - to.y) + pad * 2,
    };
  },
  translate: (item, dx, dy) => ({
    ...item,
    from: translatePt(item.from, dx, dy),
    to: translatePt(item.to, dx, dy),
  }),
  project: (item, projection) => ({
    ...item,
    from: projectPt(item.from, projection),
    to: projectPt(item.to, projection),
    style: projectStyle(item.style, projection),
  }),
  getPoints: (item) => [{ ...item.from }, { ...item.to }],
  setPoints: (item, from, to) => ({ ...item, from: { ...from }, to: { ...to } }),
  restyle: restyleStroke,
});
