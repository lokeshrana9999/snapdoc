import { z } from 'zod';
import type { Box } from '@snapdoc/contracts';
import { defineTool } from '../define';
import type { Ctx2D, DrawEnv } from '../define';
import {
  BoxSchema,
  MIN_GESTURE_PX,
  boxFromPoints,
  normaliseBox,
  projectBox,
  projectLength,
  resetState,
  translateBox,
} from './common';

/**
 * `block` is only meaningful for mosaic. A mosaic item without a usable block still draws
 * (at the minimum block size); a blur that fails this schema is drawn as a solid box by
 * drawableItem() (redaction fails closed, see ../drawable.ts).
 */
const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('blur'),
  box: BoxSchema,
  mode: z.enum(['mosaic', 'solid']),
  block: z.number().positive().optional(),
});
export type BlurItem = z.infer<typeof schema>;

export const SOLID_FILL = '#111';

/** Smallest mosaic cell for an image: light pixelation of text can be reversed. */
export function minMosaicBlock(width: number, height: number): number {
  return Math.max(12, Math.round(Math.min(width, height) / 100));
}

/** Effective integer cell size (native px) for an item on a given source. */
export function effectiveBlock(block: number | undefined, env: DrawEnv): number {
  const b = typeof block === 'number' && Number.isFinite(block) ? Math.round(block) : 0;
  return Math.max(b, minMosaicBlock(env.source.width, env.source.height));
}

/** Snap a box outward to whole native pixels so a redaction never leaves a fringe. */
export function snapBoxOut(box: Box): Box {
  const x0 = Math.floor(box.x);
  const y0 = Math.floor(box.y);
  const x1 = Math.ceil(box.x + box.w);
  const y1 = Math.ceil(box.y + box.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

type Cell = { x: number; y: number; w: number; h: number; style: string };

function rgba(r: number, g: number, b: number, a: number): string {
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a / 255})`;
}

function drawMosaic(ctx: Ctx2D, item: BlurItem, env: DrawEnv): void {
  const { width: W, height: H, data } = env.source;
  const block = effectiveBlock(item.block, env);
  const { x: x0, y: y0, w: bw, h: bh } = snapBoxOut(item.box);
  const x1 = x0 + bw;
  const y1 = y0 + bh;
  // The part of the box that lies on the image.
  const ux0 = Math.max(x0, 0);
  const uy0 = Math.max(y0, 0);
  const ux1 = Math.min(x1, W);
  const uy1 = Math.min(y1, H);
  if (ux1 <= ux0 || uy1 <= uy0) return;

  // Cells stay anchored at the box origin, but only those touching the image are visited,
  // so a huge box on a small image costs nothing extra.
  const ix0 = Math.max(0, Math.floor((0 - x0) / block));
  const ix1 = Math.ceil((ux1 - x0) / block);
  const iy0 = Math.max(0, Math.floor((0 - y0) / block));
  const iy1 = Math.ceil((uy1 - y0) / block);

  const cells: Cell[] = [];
  let sumR = 0, sumG = 0, sumB = 0;
  let allOpaque = true;
  for (let iy = iy0; iy < iy1; iy++) {
    const cy = y0 + iy * block;
    for (let ix = ix0; ix < ix1; ix++) {
      const cx = x0 + ix * block;
      // Average the ORIGINAL pixels of the whole cell, clamped to the image.
      const sx0 = Math.max(0, cx);
      const sy0 = Math.max(0, cy);
      const sx1 = Math.min(W, cx + block);
      const sy1 = Math.min(H, cy + block);
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let y = sy0; y < sy1; y++) {
        let i = (y * W + sx0) * 4;
        for (let x = sx0; x < sx1; x++, i += 4) {
          const pa = data[i + 3] as number;
          r += (data[i] as number) * pa;
          g += (data[i + 1] as number) * pa;
          b += (data[i + 2] as number) * pa;
          a += pa;
          n++;
        }
      }
      if (n === 0) continue;
      const fa = Math.round(a / n);
      const fr = a > 0 ? Math.round(r / a) : 0;
      const fg = a > 0 ? Math.round(g / a) : 0;
      const fb = a > 0 ? Math.round(b / a) : 0;
      if (fa !== 255) allOpaque = false;
      sumR += fr; sumG += fg; sumB += fb;
      cells.push({
        x: cx,
        y: cy,
        w: Math.min(block, x1 - cx),
        h: Math.min(block, y1 - cy),
        style: rgba(fr, fg, fb, fa),
      });
    }
  }
  const n = cells.length;
  if (n === 0) return;

  if (allOpaque) {
    // Opaque source: an underlay of the mean colour hides seams between cells when the output
    // is scaled and cell edges land on fractional device pixels (otherwise the original shows
    // through). No clearRect here: clearing then filling a partially covered edge pixel would
    // leave it semi-transparent.
    ctx.fillStyle = rgba(sumR / n, sumG / n, sumB / n, 255);
    ctx.fillRect(ux0, uy0, ux1 - ux0, uy1 - uy0);
  } else {
    // Transparent source: replace what is under the box instead of compositing over it.
    ctx.clearRect(ux0, uy0, ux1 - ux0, uy1 - uy0);
  }
  for (const c of cells) {
    ctx.fillStyle = c.style;
    ctx.fillRect(c.x, c.y, c.w, c.h);
  }
}

export const blur = defineTool<BlurItem>({
  type: 'blur',
  order: 50,
  label: 'Blur',
  hotkey: 'B',
  icon: 'M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16',
  handles: 'box',
  schema,
  create({ id, from, to, defaults }) {
    const box = boxFromPoints(from, to);
    if (box.w < MIN_GESTURE_PX || box.h < MIN_GESTURE_PX) return null;
    return {
      id,
      type: 'blur',
      box: snapBoxOut(box),
      mode: 'mosaic',
      block: Math.max(12, Math.round(defaults.fontSize * 0.5)),
    };
  },
  draw(ctx, item, env) {
    ctx.save();
    resetState(ctx);
    if (item.mode === 'mosaic') {
      drawMosaic(ctx, item, env);
    } else {
      // Solid, and anything that is not mosaic: opaque and snapped outward.
      const b = snapBoxOut(item.box);
      ctx.fillStyle = SOLID_FILL;
      ctx.fillRect(b.x, b.y, b.w, b.h);
    }
    ctx.restore();
  },
  bounds: (item): Box => item.box,
  translate: (item, dx, dy) => ({ ...item, box: translateBox(item.box, dx, dy) }),
  // The cell size scales with the image so the mosaic keeps its coarseness (draw() still floors it
  // at minMosaicBlock); the box is snapped outward by draw(), so no fringe is left.
  project: (item, projection) => ({
    ...item,
    box: projectBox(item.box, projection),
    ...(item.block === undefined ? {} : { block: projectLength(item.block, projection) as number }),
  }),
  resize: (item, box) => ({ ...item, box: snapBoxOut(normaliseBox(box)) }),
  // A redaction fails closed: a malformed or newer-build blur with a usable box is a solid box.
  failClosed(raw) {
    const box = usableBox((raw as { box?: unknown }).box);
    return box ? { id: String(raw.id ?? 'blur'), type: 'blur', box, mode: 'solid' } : null;
  },
});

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
