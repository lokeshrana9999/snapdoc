/**
 * Phase 7.5d Privacy: the opaque mask tool. Fail-closed drawing, z-order, no restyle, projection and
 * the registry slot. Its goldens (mask@1, mask@0.5) come from the shared ITEMS in compositor.test.ts.
 */
import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import type { EditItem, EditLayer } from '@snapdoc/contracts';
import {
  applyPreset,
  compose,
  defaultsForImage,
  drawableItem,
  getTool,
  getToolByHotkey,
  isDrawable,
  PRESET_LIST,
  projectionFor,
  readSourcePixels,
  tools,
} from '../src/index';
import type { CanvasLike } from '../src/index';
import { MASK_FILL } from '../src/tools/mask';

const MASK_RGBA = [0x26, 0x36, 0x38, 255];
const mask = getTool('mask')!;

/** A scrambled opaque image, so a surviving original pixel can never match the mask colour by chance. */
function noisy(w: number, h: number) {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  let s = 4242;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      ctx.fillStyle = `rgb(${255 - (s & 127)},${255 - ((s >> 8) & 127)},${255 - ((s >> 16) & 127)})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
  return {
    image: c,
    source: readSourcePixels(c, w, h, createCanvas),
    layerSource: { sha256: '0'.repeat(64), width: w, height: h },
  };
}
type Noisy = ReturnType<typeof noisy>;

function render(n: Noisy, items: EditItem[], scale = 1): CanvasLike {
  const layer: EditLayer = { schema: 1, source: n.layerSource, crop: null, items };
  return compose({ image: n.image, source: n.source, layer, scale, createCanvas });
}

function region(canvas: CanvasLike, box: { x: number; y: number; w: number; h: number }): Uint8ClampedArray {
  return canvas.getContext('2d').getImageData(box.x, box.y, box.w, box.h).data;
}

function expectAll(canvas: CanvasLike, box: { x: number; y: number; w: number; h: number }, rgba: number[]): void {
  const d = region(canvas, box);
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] !== rgba[0] || d[i + 1] !== rgba[1] || d[i + 2] !== rgba[2] || d[i + 3] !== rgba[3]) {
      throw new Error(`pixel ${(i / 4) % box.w},${Math.floor(i / 4 / box.w)} is ${[...d.slice(i, i + 4)]}, want ${rgba}`);
    }
  }
}

function pixel(canvas: CanvasLike, x: number, y: number): number[] {
  return [...region(canvas, { x, y, w: 1, h: 1 })];
}

describe('mask: the registry slot', () => {
  it('sits after Blur with its own hotkey and no style', () => {
    const types = tools.map((t) => t.type);
    expect(types.indexOf('mask')).toBe(types.indexOf('blur') + 1);
    expect(mask.label).toBe('Mask');
    expect(mask.hotkey).toBe('M');
    expect(getToolByHotkey('m')?.type).toBe('mask');
    expect(mask.handles).toBe('box');
    expect(mask.icon).toMatch(/^M/);
    expect(mask.restyle).toBeUndefined();
    expect(mask.resize).toBeTypeOf('function');
    expect(mask.project).toBeTypeOf('function');
    expect(mask.failClosed).toBeTypeOf('function');
    expect(MASK_FILL).toBe('#263638');
  });

  it('create() makes a whole-pixel box, and a click means nothing', () => {
    const d = defaultsForImage(2560);
    const made = mask.create({ id: 'm', from: { x: 5.5, y: 5.5 }, to: { x: 105.2, y: 55.7 }, defaults: d });
    expect(made).toEqual({ id: 'm', type: 'mask', box: { x: 5, y: 5, w: 101, h: 51 } });
    expect(mask.create({ id: 'm', from: { x: 9, y: 9 }, to: { x: 9, y: 9 }, defaults: d })).toBeNull();
    const resized = mask.resize!(made!, { x: 10.2, y: 10.7, w: 30.3, h: 20.2 });
    expect(resized.box).toEqual({ x: 10, y: 10, w: 31, h: 21 });
    const frozen = structuredClone(made);
    expect(mask.translate(made!, 3, -2).box).toMatchObject({ x: 8, y: 3 });
    expect(made).toEqual(frozen);
  });
});

describe('mask: opaque pixels', () => {
  const n = noisy(120, 90);

  it('every pixel of the snapped box is exactly #263638, and nothing outside changed', () => {
    const box = { x: 10.4, y: 12.6, w: 40.2, h: 20.3 };
    const out = render(n, [{ id: 'm', type: 'mask', box }]);
    const snapped = { x: 10, y: 12, w: 41, h: 21 }; // floor(10.4)..ceil(50.6), floor(12.6)..ceil(32.9)
    expectAll(out, snapped, MASK_RGBA);
    const original = (x: number, y: number) => [...n.source.data.slice((y * 120 + x) * 4, (y * 120 + x) * 4 + 4)];
    for (const [x, y] of [[9, 12], [51, 12], [10, 11], [10, 33], [100, 80]] as const) {
      expect(pixel(out, x, y), `(${x},${y})`).toEqual(original(x, y));
    }
  });

  it('a box partly off the image masks the part on it; a box wholly off draws nothing', () => {
    const out = render(n, [{ id: 'm', type: 'mask', box: { x: -30, y: -30, w: 60, h: 60 } }]);
    expectAll(out, { x: 0, y: 0, w: 30, h: 30 }, MASK_RGBA);
    expect(pixel(out, 30, 30)).toEqual([...n.source.data.slice((30 * 120 + 30) * 4, (30 * 120 + 30) * 4 + 4)]);
    const far = render(n, [{ id: 'm', type: 'mask', box: { x: 500, y: 500, w: 20, h: 20 } }]);
    expect(Buffer.compare(Buffer.from(region(far, { x: 0, y: 0, w: 120, h: 90 })), Buffer.from(n.source.data))).toBe(0);
  });

  it('is drawn last-on-top like any item: a later mask covers an earlier rect, a later rect shows over a mask', () => {
    const box = { x: 20, y: 20, w: 50, h: 30 };
    const rect: EditItem = { id: 'r', type: 'rect', box, style: { color: '#ff0000', width: 6 }, fill: '#ff0000' };
    const maskItem: EditItem = { id: 'm', type: 'mask', box };
    expectAll(render(n, [rect, maskItem]), box, MASK_RGBA);
    expect(pixel(render(n, [maskItem, rect]), 40, 35)).toEqual([255, 0, 0, 255]);
  });
});

describe('mask: fails closed', () => {
  const n = noisy(100, 60);
  const box = { x: 20, y: 10, w: 40, h: 30 };
  const cases: Array<[string, EditItem]> = [
    ['extra fields from a newer build', { id: 'm', type: 'mask', box, mode: 'pixelate', v: 2 }],
    ['negative width', { id: 'm', type: 'mask', box: { x: 60, y: 10, w: -40, h: 30 } }],
    ['negative height', { id: 'm', type: 'mask', box: { x: 20, y: 40, w: 40, h: -30 } }],
  ];
  for (const [name, item] of cases) {
    it(`${name}: still drawn solid over the box`, () => {
      expect(isDrawable(item)).toBe(true);
      expectAll(render(n, [item]), box, MASK_RGBA);
    });
  }

  it('a schema-failing mask with a usable box becomes a valid solid mask', () => {
    expect(drawableItem({ id: 'm', type: 'mask', box: { x: 10, y: 20, w: -4, h: 6 }, color: 'red' })).toEqual({
      id: 'm',
      type: 'mask',
      box: { x: 6, y: 20, w: 4, h: 6 },
    });
  });

  it('a mask with no usable box is skipped, not thrown', () => {
    for (const bad of [
      { id: 'm', type: 'mask' },
      { id: 'm', type: 'mask', box: { x: 0, y: 0, w: 0, h: 10 } },
      { id: 'm', type: 'mask', box: { x: NaN, y: 0, w: 10, h: 10 } },
      { id: 'm', type: 'mask', box: 'nope' },
    ] as EditItem[]) {
      expect(isDrawable(bad)).toBe(false);
      const out = render(n, [bad]);
      expect(Buffer.compare(Buffer.from(region(out, { x: 0, y: 0, w: 100, h: 60 })), Buffer.from(n.source.data))).toBe(0);
    }
  });
});

describe('mask: style presets never touch it', () => {
  const d = defaultsForImage(2560);
  const item: EditItem = { id: 'm', type: 'mask', box: { x: 1, y: 2, w: 30, h: 40 } };

  it('every preset leaves the mask exactly as it was, so it stays opaque', () => {
    for (const p of PRESET_LIST) expect(applyPreset(item, p, d)).toBe(item);
    const n = noisy(60, 60);
    expectAll(render(n, [applyPreset(item, PRESET_LIST[1]!, d)]), { x: 1, y: 2, w: 30, h: 40 }, MASK_RGBA);
  });

  it('opacity-like fields on the item are ignored by draw', () => {
    const n = noisy(60, 60);
    const sneaky = { ...item, opacity: 0.1, alpha: 0.1, fill: 'rgba(0,0,0,0.1)', color: '#ffffff' } as EditItem;
    expectAll(render(n, [sneaky]), { x: 1, y: 2, w: 30, h: 40 }, MASK_RGBA);
  });
});

describe('mask: projection', () => {
  const from = { sha256: 'a'.repeat(64), width: 200, height: 100 };
  const item = { id: 'm', type: 'mask', box: { x: 10.5, y: 20.25, w: 40, h: 20 } } as const;

  it('maps both corners through pt (two decimals) and keeps id and type', () => {
    const p = projectionFor(from, { ...from, width: 400, height: 200 }, 'stretch');
    const out = mask.project!(item, p);
    // (10.5,20.25)->(21,40.5); (50.5,40.25)->(101,80.5)
    expect(out.box).toEqual({ x: 21, y: 40.5, w: 80, h: 40 });
    expect(out).toMatchObject({ id: 'm', type: 'mask' });
  });

  it('what is drawn still covers the mapped region on stretch, fit and fill (draw snaps outward)', () => {
    const to = { ...from, width: 300, height: 300 };
    for (const placement of ['stretch', 'fit', 'fill'] as const) {
      const p = projectionFor(from, to, placement);
      const out = mask.project!(item, p);
      const drawn = drawableItem(out) as unknown as { box: { x: number; y: number; w: number; h: number } };
      const a = p.pt({ x: item.box.x, y: item.box.y });
      const b = p.pt({ x: item.box.x + item.box.w, y: item.box.y + item.box.h });
      const snapped = { x0: Math.floor(drawn.box.x), y0: Math.floor(drawn.box.y), x1: Math.ceil(drawn.box.x + drawn.box.w), y1: Math.ceil(drawn.box.y + drawn.box.h) };
      expect(snapped.x0).toBeLessThanOrEqual(Math.min(a.x, b.x) + 0.01);
      expect(snapped.y0).toBeLessThanOrEqual(Math.min(a.y, b.y) + 0.01);
      expect(snapped.x1).toBeGreaterThanOrEqual(Math.max(a.x, b.x) - 0.01);
      expect(snapped.y1).toBeGreaterThanOrEqual(Math.max(a.y, b.y) - 0.01);
    }
  });

  it('does not mutate its input', () => {
    const frozen = structuredClone(item);
    mask.project!(item, projectionFor(from, { ...from, width: 100, height: 50 }, 'stretch'));
    expect(item).toEqual(frozen);
  });
});
