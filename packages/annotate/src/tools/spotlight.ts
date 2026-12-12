import { z } from 'zod';
import type { Box } from '@snapdoc/contracts';
import { defineTool } from '../define';
import { BoxSchema, MIN_GESTURE_PX, boxFromPoints, normaliseBox, projectBox, resetState, translateBox } from './common';
import { snapBoxOut } from './blur';

/**
 * Spotlight: dims the whole image except one box, to point the reader at it. Drawn as four
 * rectangles around the (pixel-snapped) box, so there is no seam and no even-odd fill to differ
 * between canvas engines. Two spotlights dim each other's outside twice; that is by design (the
 * tool highlights one area), and the second box stays dimmed once.
 */
const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('spotlight'),
  box: BoxSchema,
  /** Opacity of the black veil outside the box, 0..1. Default 0.55. */
  dim: z.number().min(0).max(1).optional(),
});
export type SpotlightItem = z.infer<typeof schema>;

export const DEFAULT_DIM = 0.55;

export const spotlight = defineTool<SpotlightItem>({
  type: 'spotlight',
  order: 70,
  label: 'Spotlight',
  hotkey: 'S',
  icon: 'M3 3h18v18H3zM8 8h8v8H8z',
  handles: 'box',
  schema,
  create({ id, from, to }) {
    const box = boxFromPoints(from, to);
    if (box.w < MIN_GESTURE_PX || box.h < MIN_GESTURE_PX) return null;
    return { id, type: 'spotlight', box: snapBoxOut(box), dim: DEFAULT_DIM };
  },
  draw(ctx, item, env) {
    const W = env.source.width;
    const H = env.source.height;
    const b = snapBoxOut(item.box);
    const x0 = Math.min(Math.max(b.x, 0), W);
    const y0 = Math.min(Math.max(b.y, 0), H);
    const x1 = Math.min(Math.max(b.x + b.w, 0), W);
    const y1 = Math.min(Math.max(b.y + b.h, 0), H);
    ctx.save();
    resetState(ctx);
    ctx.fillStyle = `rgba(0,0,0,${item.dim ?? DEFAULT_DIM})`;
    if (y0 > 0) ctx.fillRect(0, 0, W, y0);
    if (y1 < H) ctx.fillRect(0, y1, W, H - y1);
    if (x0 > 0 && y1 > y0) ctx.fillRect(0, y0, x0, y1 - y0);
    if (x1 < W && y1 > y0) ctx.fillRect(x1, y0, W - x1, y1 - y0);
    ctx.restore();
  },
  bounds: (item): Box => item.box,
  translate: (item, dx, dy) => ({ ...item, box: translateBox(item.box, dx, dy) }),
  // The veil's opacity is not a length: only the box moves.
  project: (item, projection) => ({ ...item, box: projectBox(item.box, projection) }),
  resize: (item, box) => ({ ...item, box: snapBoxOut(normaliseBox(box)) }),
});
