import { z } from 'zod';
import type { Box } from '@snapdoc/contracts';
import { defineTool } from '../define';
import { PtSchema, contrastColor, projectLength, projectPt, resetState, translatePt } from './common';

/**
 * Step-number callout: a filled disc with a number, placed with one click. Numbers count up from
 * the highest step already on the image, so clicking through a flow labels it 1, 2, 3...
 */
const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('step'),
  /** Centre of the disc, native px. */
  at: PtSchema,
  n: z.number().int().positive(),
  /** Disc diameter, native px. */
  size: z.number().positive(),
  color: z.string().min(1),
});
export type StepItem = z.infer<typeof schema>;

/** Diameter as a multiple of the image's default font size. */
export const STEP_SCALE = 1.6;

/** Next number for a new step: one more than the highest step in `items` (1 when there is none). */
export function nextStep(items: readonly { type: string; n?: unknown }[] | undefined): number {
  let max = 0;
  for (const it of items ?? []) {
    if (it.type === 'step' && typeof it.n === 'number' && Number.isFinite(it.n)) max = Math.max(max, it.n);
  }
  return Math.floor(max) + 1;
}

export const step = defineTool<StepItem>({
  type: 'step',
  order: 60,
  label: 'Step number',
  hotkey: 'N',
  icon: 'M12 3a9 9 0 110 18a9 9 0 110-18zM10.5 9.5l2-1.5v8',
  handles: 'point',
  schema,
  create({ id, from, defaults, items }) {
    return { id, type: 'step', at: { ...from }, n: nextStep(items), size: Math.max(12, defaults.fontSize * STEP_SCALE), color: defaults.color };
  },
  draw(ctx, item, env) {
    const r = Math.max(1, item.size) / 2;
    const { x, y } = item.at;
    ctx.save();
    resetState(ctx);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = item.color;
    ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.12);
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    const label = String(item.n);
    const fontSize = r * (label.length > 2 ? 0.8 : 1.05);
    ctx.font = `${fontSize}px ${env.fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = contrastColor(item.color);
    const w = ctx.measureText(label).width;
    ctx.fillText(label, x - w / 2, y + fontSize * 0.04);
    ctx.restore();
  },
  bounds(item): Box {
    const r = Math.max(1, item.size) / 2;
    const pad = Math.max(1, r * 0.12) / 2;
    return { x: item.at.x - r - pad, y: item.at.y - r - pad, w: (r + pad) * 2, h: (r + pad) * 2 };
  },
  translate: (item, dx, dy) => ({ ...item, at: translatePt(item.at, dx, dy) }),
  // The number `n` is the step's identity in the flow: it never changes.
  project: (item, projection) => ({
    ...item,
    at: projectPt(item.at, projection),
    size: projectLength(item.size, projection) as number,
  }),
  restyle: (item, style) => ({ ...item, color: style.color, size: Math.max(12, style.fontSize * STEP_SCALE) }),
});
