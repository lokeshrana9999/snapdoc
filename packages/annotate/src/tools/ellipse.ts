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
  type: z.literal('ellipse'),
  box: BoxSchema,
  style: StyleSchema,
  fill: z.string().optional(),
});
export type EllipseItem = z.infer<typeof schema>;

export const ellipse = defineTool<EllipseItem>({
  type: 'ellipse',
  order: 20,
  label: 'Ellipse',
  hotkey: 'O',
  icon: 'M4 12a8 6 0 1016 0a8 6 0 10-16 0',
  handles: 'box',
  schema,
  create({ id, from, to, defaults }) {
    const box = boxFromPoints(from, to);
    if (box.w < MIN_GESTURE_PX || box.h < MIN_GESTURE_PX) return null;
    return { id, type: 'ellipse', box, style: { color: defaults.color, width: defaults.strokeWidth } };
  },
  draw(ctx, item) {
    const { box, style, fill } = item;
    ctx.save();
    resetState(ctx);
    ctx.beginPath();
    ctx.ellipse(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, box.h / 2, 0, 0, Math.PI * 2);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width;
    ctx.stroke();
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
