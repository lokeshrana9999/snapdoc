import { z } from 'zod';
import type { Box } from '@snapdoc/contracts';
import { defineTool } from '../define';
import type { DrawEnv } from '../define';
import { PtSchema, contrastColor, projectLength, projectPt, resetState, translatePt } from './common';

const schema = z.looseObject({
  id: z.string().min(1),
  type: z.literal('text'),
  at: PtSchema,
  text: z.string(),
  size: z.number().positive(),
  color: z.string().min(1),
  plate: z.string().optional(),
});
export type TextItem = z.infer<typeof schema>;

export const LINE_HEIGHT = 1.25;
/** Plate padding as a fraction of the font size. */
export const PLATE_PAD = 0.25;

/** Font sizes below 1 px are drawn as 1 px (draw() and bounds() agree). */
export function effectiveSize(size: number): number {
  return Math.max(1, size);
}

export function textFont(size: number, env: Pick<DrawEnv, 'fontFamily'>): string {
  return `${effectiveSize(size)}px ${env.fontFamily}`;
}

/**
 * Explicit line breaks only: no auto-wrap, so engines cannot disagree on where lines break.
 * CRLF and lone CR count as one break.
 */
export function textLines(value: string): string[] {
  return value.replace(/\r\n?/g, '\n').split('\n');
}

export const text = defineTool<TextItem>({
  type: 'text',
  order: 40,
  label: 'Text',
  hotkey: 'T',
  icon: 'M5 6h14M12 6v13M9 19h6',
  handles: 'point',
  schema,
  create({ id, from, defaults }) {
    return { id, type: 'text', at: { ...from }, text: 'Text', size: defaults.fontSize, color: defaults.color };
  },
  draw(ctx, item, env) {
    const lines = textLines(item.text);
    const size = effectiveSize(item.size);
    const lh = size * LINE_HEIGHT;
    ctx.save();
    resetState(ctx);
    ctx.font = textFont(item.size, env);
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    if (item.plate) {
      const pad = size * PLATE_PAD;
      let w = 0;
      for (const line of lines) w = Math.max(w, ctx.measureText(line).width);
      ctx.fillStyle = item.plate;
      ctx.fillRect(item.at.x - pad, item.at.y - pad, w + pad * 2, lh * lines.length + pad * 2);
    }
    ctx.fillStyle = item.color;
    lines.forEach((line, i) => ctx.fillText(line, item.at.x, item.at.y + i * lh));
    ctx.restore();
  },
  bounds(item, env): Box {
    const lines = textLines(item.text);
    const font = textFont(item.size, env);
    let w = 0;
    for (const line of lines) w = Math.max(w, env.measureText(line, font));
    const size = effectiveSize(item.size);
    const pad = item.plate ? size * PLATE_PAD : 0;
    return {
      x: item.at.x - pad,
      y: item.at.y - pad,
      w: Math.max(w, size * 0.5) + pad * 2,
      h: size * LINE_HEIGHT * lines.length + pad * 2,
    };
  },
  translate: (item, dx, dy) => ({ ...item, at: translatePt(item.at, dx, dy) }),
  // `at` is the top-left of the first line; the string is kept as typed.
  project: (item, projection) => ({
    ...item,
    at: projectPt(item.at, projection),
    size: projectLength(item.size, projection) as number,
  }),
  restyle(item, style) {
    const { plate: _drop, ...rest } = item;
    return { ...rest, color: style.color, size: style.fontSize, ...(style.plate ? { plate: contrastColor(style.color) } : {}) };
  },
});
