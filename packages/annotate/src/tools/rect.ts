import { z } from 'zod';
import { defineTool } from '../define';
import {
  BoxSchema,
  MIN_GESTURE_PX,
  StyleSchema,
  boxFromPoints,
  normaliseBox,
  projectBox,
  projectStyle,
  resetState,
  restyleStroke,
  translateBox,
} from './common';

const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('rect'),
  box: BoxSchema,
  style: StyleSchema,
  fill: z.string().optional(),
});
export type RectItem = z.infer<typeof schema>;

export const rect = defineTool<RectItem>({
  type: 'rect',
  order: 10,
  label: 'Rectangle',
  hotkey: 'R',
  icon: 'M5 6h14a1 1 0 011 1v10a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1z',
  handles: 'box',
  schema,
  create({ id, from, to, defaults }) {
    const box = boxFromPoints(from, to);
    if (box.w < MIN_GESTURE_PX || box.h < MIN_GESTURE_PX) return null;
    return { id, type: 'rect', box, style: { color: defaults.color, width: defaults.strokeWidth } };
  },
  draw(ctx, item) {
    const { box, style, fill } = item;
    ctx.save();
    resetState(ctx);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(box.x, box.y, box.w, box.h);
    }
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.restore();
  },
  bounds: (item) => item.box,
  translate: (item, dx, dy) => ({ ...item, box: translateBox(item.box, dx, dy) }),
  project: (item, projection) => ({
    ...item,
    box: projectBox(item.box, projection),
    style: projectStyle(item.style, projection),
  }),
  resize: (item, box) => ({ ...item, box: normaliseBox(box) }),
  restyle: restyleStroke,
});
