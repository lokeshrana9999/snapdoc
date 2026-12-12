/** Phase 6 tools and presets: step numbers, spotlight, style presets, blur fail-closed via the tool. */
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import type { EditItem } from '@snapdoc/contracts';
import {
  applyPreset,
  compose,
  contrastColor,
  createEnv,
  defaultsForImage,
  drawableItem,
  getPreset,
  getTool,
  nextStep,
  PRESET_LIST,
  presetDefaults,
  presetStyle,
  tools,
} from '../src/index';
import type { SourcePixels } from '../src/index';

const d = defaultsForImage(2560);

/** A flat mid-grey opaque image, W x H. */
function grey(W: number, H: number): { image: Canvas; source: SourcePixels } {
  const image = createCanvas(W, H);
  const ctx = image.getContext('2d');
  ctx.fillStyle = 'rgb(200,200,200)';
  ctx.fillRect(0, 0, W, H);
  return { image, source: { width: W, height: H, data: ctx.getImageData(0, 0, W, H).data } };
}

function px(canvas: { getContext(id: '2d'): unknown }, x: number, y: number): number[] {
  const ctx = canvas.getContext('2d') as { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } };
  return [...ctx.getImageData(x, y, 1, 1).data];
}

describe('step numbers', () => {
  const step = getTool('step')!;

  it('counts up from the highest step on the layer', () => {
    expect(nextStep(undefined)).toBe(1);
    expect(nextStep([])).toBe(1);
    const items: EditItem[] = [
      { id: 'a', type: 'step', n: 2 },
      { id: 'b', type: 'rect', n: 99 },
      { id: 'c', type: 'step', n: 7 },
      { id: 'd', type: 'step', n: 'x' },
    ];
    expect(nextStep(items)).toBe(8);
    const made = step.create({ id: 's', from: { x: 10, y: 20 }, to: { x: 10, y: 20 }, defaults: d, items });
    expect(made).toMatchObject({ type: 'step', at: { x: 10, y: 20 }, n: 8, color: d.color });
    expect(made.size).toBeCloseTo(d.fontSize * 1.6);
  });

  it('is placed with a click (handles: point) and moves by translate', () => {
    expect(step.handles).toBe('point');
    const made = step.create({ id: 's', from: { x: 10, y: 20 }, to: { x: 50, y: 90 }, defaults: d });
    expect(step.translate(made, 5, -5).at).toEqual({ x: 15, y: 15 });
    expect(made.at).toEqual({ x: 10, y: 20 });
  });

  it('draws a disc in its colour with a contrasting number, inside its bounds', () => {
    const { image, source } = grey(200, 200);
    const item = { id: 's', type: 'step', at: { x: 100, y: 100 }, n: 1, size: 80, color: '#e5484d' };
    const out = compose({ image, source, layer: { schema: 1, source: { sha256: 'x', width: 200, height: 200 }, crop: null, items: [item] }, createCanvas });
    expect(px(out, 70, 100)).toEqual([0xe5, 0x48, 0x4d, 255]); // disc, left of the digit
    expect(px(out, 5, 5)).toEqual([200, 200, 200, 255]); // outside untouched
    const env = createEnv(source, createCanvas);
    const b = step.bounds(item, env);
    expect(b.x).toBeLessThanOrEqual(60);
    expect(b.x + b.w).toBeGreaterThanOrEqual(140);
  });

  it('picks white text on dark discs and dark text on light ones', () => {
    expect(contrastColor('#111111')).toBe('#ffffff');
    expect(contrastColor('#f5f5f5')).toBe('#111111');
    expect(contrastColor('red')).toBe('#ffffff');
  });
});

describe('spotlight', () => {
  const spot = getTool('spotlight')!;

  it('dims everything outside its box and leaves the box untouched', () => {
    const { image, source } = grey(100, 80);
    const item = spot.create({ id: 'p', from: { x: 20.4, y: 10.6 }, to: { x: 60.2, y: 50.1 }, defaults: d })!;
    expect(item.box).toEqual({ x: 20, y: 10, w: 41, h: 41 }); // snapped outward
    const out = compose({ image, source, layer: { schema: 1, source: { sha256: 'x', width: 100, height: 80 }, crop: null, items: [item] }, createCanvas });
    const dimmed = Math.round(200 * (1 - 0.55));
    for (const [x, y] of [[0, 0], [99, 79], [10, 30], [80, 30], [40, 5], [40, 70]] as const) {
      expect(px(out, x, y)[0], `(${x},${y})`).toBeCloseTo(dimmed, -0.5);
    }
    for (const [x, y] of [[20, 10], [60, 50], [40, 30]] as const) {
      expect(px(out, x, y), `(${x},${y})`).toEqual([200, 200, 200, 255]);
    }
  });

  it('a box partly off the image still dims the rest, and a click is nothing', () => {
    const { image, source } = grey(50, 50);
    const item = { id: 'p', type: 'spotlight', box: { x: -20, y: -20, w: 40, h: 40 } };
    const out = compose({ image, source, layer: { schema: 1, source: { sha256: 'x', width: 50, height: 50 }, crop: null, items: [item] }, createCanvas });
    expect(px(out, 10, 10)).toEqual([200, 200, 200, 255]);
    expect(px(out, 40, 40)[0]).toBeLessThan(120);
    expect(spot.create({ id: 'p', from: { x: 1, y: 1 }, to: { x: 2, y: 2 }, defaults: d })).toBeNull();
    expect(spot.restyle).toBeUndefined();
  });
});

describe('style presets', () => {
  it('ships three presets with unique ids', () => {
    expect(PRESET_LIST.map((p) => p.id)).toEqual(['classic', 'highlight', 'subtle']);
    expect(getPreset('highlight')?.label).toBe('Highlight');
    expect(getPreset('nope')).toBeUndefined();
  });

  it('scales the image defaults', () => {
    const hl = getPreset('highlight')!;
    expect(presetStyle(hl, d)).toEqual({ color: '#f5a524', strokeWidth: 12.8, fontSize: 64, plate: true });
    expect(presetDefaults(getPreset('subtle')!, d)).toEqual({ color: '#0091ff', strokeWidth: 3.84, fontSize: 43.52 });
  });

  it('restyles every tool that has a style, through the tool, without mutating', () => {
    const hl = getPreset('highlight')!;
    const rect = { id: 'r', type: 'rect', box: { x: 0, y: 0, w: 10, h: 10 }, style: { color: '#000', width: 1 }, fill: 'red' };
    const frozen = structuredClone(rect);
    expect(applyPreset(rect, hl, d)).toEqual({ ...rect, style: { color: '#f5a524', width: 12.8 } });
    expect(rect).toEqual(frozen);
    const text = { id: 't', type: 'text', at: { x: 0, y: 0 }, text: 'Hi', size: 10, color: '#000' };
    expect(applyPreset(text, hl, d)).toMatchObject({ color: '#f5a524', size: 64, plate: '#111111' });
    expect(applyPreset({ ...text, plate: '#fff' }, getPreset('classic')!, d)).not.toHaveProperty('plate');
    const step = { id: 's', type: 'step', at: { x: 0, y: 0 }, n: 1, size: 10, color: '#000' };
    expect(applyPreset(step, hl, d)).toMatchObject({ color: '#f5a524', size: 64 * 1.6 });
  });

  it('leaves items without style, unknown types and malformed items as they are', () => {
    const hl = getPreset('highlight')!;
    for (const item of [
      { id: 'p', type: 'spotlight', box: { x: 0, y: 0, w: 5, h: 5 } },
      { id: 'b', type: 'blur', box: { x: 0, y: 0, w: 5, h: 5 }, mode: 'solid' },
      { id: 'u', type: 'laser', style: { color: '#000', width: 1 } },
      { id: 'r', type: 'rect', box: 'broken', style: { color: '#000', width: 1 } },
    ] as EditItem[]) {
      expect(applyPreset(item, hl, d)).toBe(item);
    }
  });

  it('every tool with restyle keeps its schema valid after restyling', () => {
    for (const t of tools.filter((x) => x.restyle)) {
      const made = t.create({ id: 'x', from: { x: 10, y: 10 }, to: { x: 200, y: 120 }, defaults: d, items: [] });
      expect(made, t.type).not.toBeNull();
      for (const p of PRESET_LIST) expect(t.schema.safeParse(applyPreset(made, p, d)).success, `${t.type}/${p.id}`).toBe(true);
    }
  });
});

describe('fail-closed is the tool\'s decision', () => {
  it('blur turns a malformed item with a usable box into a solid box; other tools draw nothing', () => {
    expect(getTool('blur')!.failClosed).toBeTypeOf('function');
    expect(drawableItem({ id: 'b', type: 'blur', box: { x: 1, y: 2, w: 3, h: 4 }, mode: 'gaussian' })).toEqual({
      id: 'b', type: 'blur', box: { x: 1, y: 2, w: 3, h: 4 }, mode: 'solid',
    });
    expect(drawableItem({ id: 'p', type: 'spotlight', box: { x: 1, y: 2, w: 3, h: 4 }, dim: 7 })).toBeNull();
    expect(drawableItem({ id: 's', type: 'step', at: { x: 0, y: 0 }, n: 0, size: 5, color: '#000' })).toBeNull();
  });
});
