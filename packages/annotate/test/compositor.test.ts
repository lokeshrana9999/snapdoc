import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { EditLayerSchema } from '@snapdoc/contracts';
import type { EditItem, EditLayer } from '@snapdoc/contracts';
import {
  clampCrop,
  compose,
  createEnv,
  defaultsForImage,
  drawItems,
  drawableItem,
  effectiveBlock,
  emptyLayer,
  getTool,
  getToolByHotkey,
  isDrawable,
  isKnown,
  normaliseBox,
  orderTools,
  outputWindow,
  readSourcePixels,
  snapBoxOut,
  tools,
} from '../src/index';
import type { CanvasLike, SourcePixels } from '../src/index';
import { registerNodeFonts } from '../src/node-fonts';
import { BILLING, CROP, DIAGRAM, ITEMS, SAMPLE_DIR, layerOf } from './fixtures';

// Text must not depend on the host's installed fonts: DEFAULT_FONT_FAMILY starts with Inter.
registerNodeFonts();

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const GOLDEN_DIR = resolve(HERE, 'golden');
const UPDATE = process.env.UPDATE_GOLDEN === '1';

interface Loaded {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  image: any;
  source: SourcePixels;
  layerSource: EditLayer['source'];
}

async function load(name: string): Promise<Loaded> {
  const buf = readFileSync(resolve(ROOT, SAMPLE_DIR, name));
  const image = await loadImage(buf);
  const source = readSourcePixels(image, image.width, image.height, createCanvas);
  return {
    image,
    source,
    layerSource: {
      sha256: createHash('sha256').update(buf).digest('hex'),
      width: image.width,
      height: image.height,
    },
  };
}

function render(l: Loaded, layer: EditLayer, scale = 1, applyCrop = true): CanvasLike {
  return compose({ image: l.image, source: l.source, layer, scale, applyCrop, createCanvas });
}

function pixels(canvas: CanvasLike): Uint8ClampedArray {
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
}

function expectGolden(name: string, canvas: CanvasLike): void {
  const file = resolve(GOLDEN_DIR, `${name}.png`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const png = (canvas as any).toBuffer('image/png') as Buffer;
  if (UPDATE) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, png);
    return;
  }
  if (!existsSync(file)) throw new Error(`missing golden ${name}.png; run with UPDATE_GOLDEN=1`);
  const golden = PNG.sync.read(readFileSync(file));
  expect([golden.width, golden.height]).toEqual([canvas.width, canvas.height]);
  const got = pixels(canvas);
  const diff = pixelmatch(golden.data, got, undefined, golden.width, golden.height, {
    threshold: 0,
    includeAA: true,
  });
  expect(diff, `${name}: differing pixels`).toBe(0);
}

describe('registry', () => {
  it('lists the eight tools in toolbar order with unique hotkeys R O A T B M N S (V and C are editor modes)', () => {
    expect(tools.map((t) => t.type)).toEqual(['rect', 'ellipse', 'arrow', 'text', 'blur', 'mask', 'step', 'spotlight']);
    expect(tools.map((t) => t.hotkey)).toEqual(['R', 'O', 'A', 'T', 'B', 'M', 'N', 'S']);
    expect(getToolByHotkey('r')?.type).toBe('rect');
    expect(getToolByHotkey('n')?.type).toBe('step');
    expect(getToolByHotkey('S')?.type).toBe('spotlight');
    expect(getToolByHotkey('V')).toBeUndefined();
    expect(isKnown('blur')).toBe(true);
    expect(isKnown('spotlight')).toBe(true);
    expect(isKnown('laser')).toBe(false);
    expect(getTool('nope')).toBeUndefined();
    for (const t of tools) expect(t.icon, `${t.type} icon`).toMatch(/^M/);
  });

  it('orderTools keeps only tool definitions and sorts by order, then type', () => {
    const fake = (type: string, order?: number) => ({ ...getTool('rect')!, type, order });
    const out = orderTools([fake('b'), 42, 'x', null, fake('z', 5), fake('a'), { type: 'not-a-tool' }]);
    expect(out.map((t) => t.type)).toEqual(['z', 'a', 'b']);
  });

  it('create() returns null for a click-sized gesture and never mutates on translate', () => {
    const d = defaultsForImage(2560);
    const p = { x: 10, y: 10 };
    for (const t of tools.filter((x) => x.handles !== 'point')) {
      expect(t.create({ id: 'x', from: p, to: p, defaults: d })).toBeNull();
    }
    const made = getTool('rect')!.create({ id: 'x', from: { x: 5, y: 5 }, to: { x: 105, y: 55 }, defaults: d });
    expect(made).toMatchObject({ type: 'rect', box: { x: 5, y: 5, w: 100, h: 50 } });
    const frozen = structuredClone(made);
    const moved = getTool('rect')!.translate(made, 10, -5);
    expect(made).toEqual(frozen);
    expect(moved.box).toMatchObject({ x: 15, y: 0 });
  });

  it('defaults scale with image width', () => {
    expect(defaultsForImage(2560)).toMatchObject({ color: '#e5484d', strokeWidth: 6.4, fontSize: 51.2 });
    expect(defaultsForImage(1280).strokeWidth).toBe(3.2);
  });

  it('clampCrop gives integer in-bounds windows', () => {
    expect(clampCrop({ x: -5.4, y: 10.5, w: 5000, h: 20.2 }, 100, 50)).toEqual({ x: 0, y: 11, w: 100, h: 20 });
    expect(clampCrop({ x: 99.9, y: 49.9, w: 0.1, h: 0.1 }, 100, 50)).toEqual({ x: 99, y: 49, w: 1, h: 1 });
    const c = clampCrop({ x: 10.2, y: 10.7, w: 30.4, h: 20.4 }, 100, 50);
    expect(Object.values(c).every(Number.isInteger)).toBe(true);
  });
});

describe('golden PNGs per tool (scale 1 and 0.5, 0 differing px)', async () => {
  const billing = await load(BILLING);
  for (const key of Object.keys(ITEMS)) {
    for (const scale of [1, 0.5]) {
      it(`${key} @ ${scale}`, () => {
        const layer = layerOf(billing.layerSource, [ITEMS[key]!]);
        const canvas = render(billing, layer, scale);
        expect(canvas.width).toBe(Math.round(CROP.w * scale));
        expect(canvas.height).toBe(Math.round(CROP.h * scale));
        expectGolden(`${key}@${scale}`, canvas);
      });
    }
  }
});

describe('crop', async () => {
  const billing = await load(BILLING);
  const { width: W, height: H } = billing.source;

  it('crop then reset returns the original pixels exactly', () => {
    const cropped = layerOf(billing.layerSource, [], { x: 100, y: 50, w: 640, h: 360 });
    const win = render(billing, cropped);
    expect([win.width, win.height]).toEqual([640, 360]);
    // Cropped output equals the matching window of the original.
    const origCtx = billing.source;
    const got = pixels(win);
    for (const [x, y] of [[0, 0], [639, 359], [321, 77], [10, 300]] as const) {
      const o = ((y + 50) * W + (x + 100)) * 4;
      const g = (y * 640 + x) * 4;
      expect([...got.slice(g, g + 4)]).toEqual([...origCtx.data.slice(o, o + 4)]);
    }
    // Reset: crop null -> full image, byte-identical to the source.
    const reset = render(billing, { ...cropped, crop: null });
    expect([reset.width, reset.height]).toEqual([W, H]);
    expect(Buffer.compare(Buffer.from(pixels(reset)), Buffer.from(billing.source.data))).toBe(0);
    // applyCrop:false ignores the crop too.
    const noCrop = render(billing, cropped, 1, false);
    expect(Buffer.compare(Buffer.from(pixels(noCrop)), Buffer.from(billing.source.data))).toBe(0);
  });

  it('output size is round(crop * scale) and full-image size without a crop', () => {
    const layer = layerOf(billing.layerSource, [], { x: 3, y: 3, w: 101, h: 99 });
    const c = render(billing, layer, 0.37);
    expect([c.width, c.height]).toEqual([Math.round(101 * 0.37), Math.round(99 * 0.37)]);
    expect(outputWindow({ ...layer, crop: null }, W, H)).toEqual({ x: 0, y: 0, w: W, h: H });
  });
});

describe('transparent source', async () => {
  const diagram = await load(DIAGRAM);
  const { width: W, height: H, data } = diagram.source;

  it('keeps corner alpha 0 after edits (including a mosaic over transparent pixels)', () => {
    const alphaAt = (x: number, y: number) => data[(y * W + x) * 4 + 3];
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(W - 1, H - 1)).toBe(0);
    const items: EditItem[] = [
      { id: 'a', type: 'rect', box: { x: 300, y: 300, w: 400, h: 200 }, style: { color: '#e5484d', width: 6 } },
      { id: 'b', type: 'ellipse', box: { x: 900, y: 300, w: 300, h: 200 }, style: { color: '#111', width: 4 } },
      { id: 'c', type: 'arrow', from: { x: 100, y: 800 }, to: { x: 500, y: 600 }, style: { color: '#111', width: 5 } },
      { id: 'd', type: 'text', at: { x: 600, y: 700 }, text: 'edit', size: 36, color: '#111' },
      { id: 'e', type: 'blur', box: { x: 0, y: 0, w: 120, h: 60 }, mode: 'mosaic', block: 16 },
    ];
    const layer = layerOf(diagram.layerSource, items, null);
    const out = render(diagram, layer);
    const px = pixels(out);
    // (0,0) sits inside the mosaic box: it must stay fully transparent, not turn opaque.
    expect(px[3]).toBe(0);
    expect(px[(H * W - 1) * 4 + 3]).toBe(0);
    // Pixels far from every edit are untouched.
    const probe = (50 * W + 1700) * 4;
    expect([...px.slice(probe, probe + 4)]).toEqual([...data.slice(probe, probe + 4)]);
  });
});

describe('unknown and invalid items', async () => {
  const billing = await load(BILLING);

  const unknown: EditItem = { id: 'u1', type: 'laser', box: { x: 1, y: 2, w: 3, h: 4 }, dim: 0.5, extra: { n: [1, 2] } };
  const broken: EditItem = { id: 'bad', type: 'rect', box: { x: 0, y: 0, w: -5, h: 10 }, style: { color: 'red' } };

  it('survive parse -> modify -> serialise untouched, and are skipped by compose', () => {
    const layer = layerOf(billing.layerSource, [ITEMS['rect']!, unknown, broken, ITEMS['text']!]);
    const wire = JSON.parse(JSON.stringify({ ...layer, futureField: { keep: true } }));
    const parsed = EditLayerSchema.parse(wire);

    // Modify one known item through the registry; everything else stays as parsed.
    const items = parsed.items.map((it) => {
      const tool = getTool(it.type);
      return tool && tool.schema.safeParse(it).success ? tool.translate(it, 5, 5) : it;
    });
    const saved = JSON.parse(JSON.stringify({ ...parsed, items }));
    expect(saved.futureField).toEqual({ keep: true });
    expect(saved.items[1]).toEqual(unknown);
    expect(saved.items[2]).toEqual(broken);
    expect(saved.items[0].box.x).toBe(553);

    // compose neither throws nor draws the unknown/invalid ones.
    const withExtras = render(billing, { ...parsed, items: [unknown, broken, ITEMS['rect']!] });
    const without = render(billing, { ...parsed, items: [ITEMS['rect']!] });
    expect(Buffer.compare(Buffer.from(pixels(withExtras)), Buffer.from(pixels(without)))).toBe(0);
  });

  it('drawItems on an unknown-only layer draws nothing', () => {
    const c = createCanvas(40, 40);
    const ctx = c.getContext('2d');
    drawItems(ctx, { items: [unknown, broken] }, createEnv(billing.source, createCanvas));
    expect(pixels(c).every((v) => v === 0)).toBe(true);
  });
});

describe('mosaic', async () => {
  const billing = await load(BILLING);
  const { width: W, data } = billing.source;
  const env = createEnv(billing.source, createCanvas);

  function distinctColours(canvas: CanvasLike, x: number, y: number, w: number, h: number): number {
    const d = canvas.getContext('2d').getImageData(x, y, w, h).data;
    const set = new Set<number>();
    for (let i = 0; i < d.length; i += 4) set.add((d[i]! << 24) | (d[i + 1]! << 16) | (d[i + 2]! << 8) | d[i + 3]!);
    return set.size;
  }

  it('region has at most ceil(w/block) * ceil(h/block) distinct colours', () => {
    const box = { x: 549, y: 403, w: 901, h: 66 };
    const block = 20;
    const layer = layerOf(billing.layerSource, [{ id: 'm', type: 'blur', box, mode: 'mosaic', block }], null);
    const out = render(billing, layer);
    const n = distinctColours(out, box.x, box.y, box.w, box.h);
    const bound = Math.ceil(box.w / block) * Math.ceil(box.h / block);
    expect(n).toBeLessThanOrEqual(bound);
    expect(n).toBeGreaterThan(1);
    // The original has far more colours there (it is text on a tinted field).
    const orig = createCanvas(billing.source.width, billing.source.height);
    orig.getContext('2d').drawImage(billing.image, 0, 0);
    expect(distinctColours(orig, box.x, box.y, box.w, box.h)).toBeGreaterThan(bound);
  });

  it('floors the block size: block 2 behaves like the minimum for this image', () => {
    expect(effectiveBlock(2, env)).toBe(14);
    expect(effectiveBlock(40, env)).toBe(40);
    const box = { x: 549, y: 403, w: 901, h: 66 };
    const layer = layerOf(billing.layerSource, [{ id: 'm', type: 'blur', box, mode: 'mosaic', block: 2 }], null);
    const n = distinctColours(render(billing, layer), box.x, box.y, box.w, box.h);
    expect(n).toBeLessThanOrEqual(Math.ceil(box.w / 14) * Math.ceil(box.h / 14));
  });

  it('fills each cell with the average of the ORIGINAL pixels, anchored at the box origin', () => {
    const box = { x: 600, y: 410, w: 90, h: 50 };
    const block = 30;
    const layer = layerOf(
      billing.layerSource,
      [
        { id: 'r', type: 'rect', box: { x: 590, y: 400, w: 120, h: 70 }, style: { color: '#f00', width: 4 } },
        { id: 'm', type: 'blur', box, mode: 'mosaic', block },
      ],
      null,
    );
    const out = pixels(render(billing, layer));
    // Cell (1,0): x 630..659, y 410..439. Average source pixels there (never the red rect).
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = 410; y < 440; y++) {
      for (let x = 630; x < 660; x++) {
        const i = (y * W + x) * 4;
        r += data[i]!; g += data[i + 1]!; b += data[i + 2]!; n++;
      }
    }
    const probe = (425 * W + 645) * 4;
    expect(Math.abs(out[probe]! - r / n)).toBeLessThanOrEqual(1);
    expect(Math.abs(out[probe + 1]! - g / n)).toBeLessThanOrEqual(1);
    expect(Math.abs(out[probe + 2]! - b / n)).toBeLessThanOrEqual(1);
    // Constant across the whole cell.
    const probe2 = (410 * W + 659) * 4;
    expect([...out.slice(probe2, probe2 + 3)]).toEqual([...out.slice(probe, probe + 3)]);
  });

  it('solid mode paints an opaque #111 box', () => {
    const box = { x: 600, y: 410, w: 90, h: 50 };
    const out = pixels(render(billing, layerOf(billing.layerSource, [{ id: 's', type: 'blur', box, mode: 'solid', block: 12 }], null)));
    const i = (430 * W + 640) * 4;
    expect([...out.slice(i, i + 4)]).toEqual([0x11, 0x11, 0x11, 255]);
  });
});

describe('emptyLayer', () => {
  it('is schema-valid', () => {
    const l = emptyLayer({ sha256: 'a'.repeat(64), width: 10, height: 10 });
    expect(EditLayerSchema.safeParse(l).success).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------
// Review fixes
// ---------------------------------------------------------------------------------------

/** Opaque noise image (so every cell average differs) as a drawable canvas. */
function synthetic(w: number, h: number, fill?: string): Loaded {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
  } else {
    let s = 12345;
    for (let y = 0; y < h; y += 3) {
      for (let x = 0; x < w; x += 3) {
        s = (s * 1103515245 + 12345) & 0x7fffffff;
        ctx.fillStyle = `rgb(${s & 255},${(s >> 8) & 255},${(s >> 16) & 255})`;
        ctx.fillRect(x, y, 3, 3);
      }
    }
  }
  return {
    image: c,
    source: readSourcePixels(c, w, h, createCanvas),
    layerSource: { sha256: '0'.repeat(64), width: w, height: h },
  };
}

const SOLID = [0x11, 0x11, 0x11, 255];

function expectRegion(canvas: CanvasLike, box: { x: number; y: number; w: number; h: number }, rgba: number[]): void {
  const d = canvas.getContext('2d').getImageData(box.x, box.y, box.w, box.h).data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] !== rgba[0] || d[i + 1] !== rgba[1] || d[i + 2] !== rgba[2] || d[i + 3] !== rgba[3]) {
      throw new Error(`pixel ${(i / 4) % box.w},${Math.floor(i / 4 / box.w)} is ${[...d.slice(i, i + 4)]}, want ${rgba}`);
    }
  }
}

describe('B1: redaction fails closed', async () => {
  const billing = await load(BILLING);
  const box = { x: 560, y: 405, w: 480, h: 60 };
  const cases: Array<[string, EditItem, { x: number; y: number; w: number; h: number }]> = [
    ['unknown mode', { id: 'b', type: 'blur', box, mode: 'gaussian', block: 20 }, box],
    ['mosaic with block 0', { id: 'b', type: 'blur', box, mode: 'mosaic', block: 0 }, box],
    ['mosaic with negative block', { id: 'b', type: 'blur', box, mode: 'mosaic', block: -4 }, box],
    ['solid without block', { id: 'b', type: 'blur', box, mode: 'solid' }, box],
    ['negative width', { id: 'b', type: 'blur', box: { x: 1040, y: 405, w: -480, h: 60 }, mode: 'mosaic', block: 20 }, box],
    ['negative height', { id: 'b', type: 'blur', box: { x: 560, y: 465, w: 480, h: -60 }, mode: 'solid' }, box],
    ['missing mode', { id: 'b', type: 'blur', box }, box],
    ['extra fields from a newer build', { id: 'b', type: 'blur', box, mode: 'pixelate', radius: 9, v: 2 }, box],
  ];
  for (const [name, item, region] of cases) {
    it(`${name}: no original pixel survives in the box`, () => {
      expect(isDrawable(item)).toBe(true);
      const out = render(billing, layerOf(billing.layerSource, [item], null));
      expectRegion(out, region, SOLID);
    });
  }

  it('a blur with no usable box is skipped, not thrown', () => {
    for (const bad of [
      { id: 'b', type: 'blur', mode: 'solid' },
      { id: 'b', type: 'blur', box: { x: 0, y: 0, w: 0, h: 10 }, mode: 'solid' },
      { id: 'b', type: 'blur', box: { x: NaN, y: 0, w: 10, h: 10 }, mode: 'solid' },
      { id: 'b', type: 'blur', box: 'nope', mode: 'solid' },
    ] as EditItem[]) {
      expect(isDrawable(bad)).toBe(false);
      const a = render(billing, layerOf(billing.layerSource, [bad], null));
      expect(Buffer.compare(Buffer.from(pixels(a)), Buffer.from(billing.source.data))).toBe(0);
    }
  });

  it('isDrawable / drawableItem: known+valid, unknown, invalid non-blur', () => {
    expect(isDrawable(ITEMS['rect']!)).toBe(true);
    expect(drawableItem(ITEMS['rect']!)).toBe(ITEMS['rect']);
    expect(isDrawable({ id: 'u', type: 'laser' })).toBe(false);
    expect(isDrawable({ id: 'r', type: 'rect', box: { x: 0, y: 0, w: -5, h: 10 }, style: { color: 'red' } })).toBe(false);
    expect(drawableItem({ id: 'b', type: 'blur', box: { x: 10, y: 20, w: -4, h: 6 }, mode: 'x' })).toMatchObject({
      type: 'blur',
      mode: 'solid',
      box: { x: 6, y: 20, w: 4, h: 6 },
    });
  });
});

describe('S1: redaction boxes snap outward to whole pixels', () => {
  it('solid blur on a pure red image leaves no red at a fractional edge', () => {
    const red = synthetic(100, 100, '#ff0000');
    const box = { x: 10.4, y: 10.6, w: 20.2, h: 20.3 };
    const out = render(red, layerOf(red.layerSource, [{ id: 's', type: 'blur', box, mode: 'solid' }], null));
    const snapped = snapBoxOut(box);
    expect(snapped).toEqual({ x: 10, y: 10, w: 21, h: 21 });
    expectRegion(out, snapped, SOLID);
    // And nothing outside the snapped box changed.
    expect([...out.getContext('2d').getImageData(9, 9, 1, 1).data]).toEqual([255, 0, 0, 255]);
    expect([...out.getContext('2d').getImageData(31, 31, 1, 1).data]).toEqual([255, 0, 0, 255]);
  });

  it('blur.create and blur.resize return whole-pixel boxes', () => {
    const blur = getTool('blur')!;
    const made = blur.create({ id: 'x', from: { x: 5.5, y: 5.5 }, to: { x: 105.2, y: 55.7 }, defaults: defaultsForImage(2560) });
    expect(Object.values(made.box).every(Number.isInteger)).toBe(true);
    expect(made.box).toEqual({ x: 5, y: 5, w: 101, h: 51 });
    const resized = blur.resize!(made, { x: 10.2, y: 10.7, w: 30.3, h: 20.2 });
    expect(Object.values(resized.box).every(Number.isInteger)).toBe(true);
    expect(resized.box).toEqual({ x: 10, y: 10, w: 31, h: 21 });
  });
});

describe('S2/S4/S6: mosaic edge cases and opaque output', () => {
  const alphaAll255 = (c: CanvasLike) => {
    const d = pixels(c);
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return false;
    return true;
  };

  it('box past the right edge at 0.37 keeps every in-image pixel opaque', () => {
    const img = synthetic(200, 200);
    const layer = layerOf(img.layerSource, [{ id: 'm', type: 'blur', box: { x: 150, y: 50, w: 300, h: 100 }, mode: 'mosaic', block: 20 }], null);
    for (const scale of [1, 0.37]) expect(alphaAll255(render(img, layer, scale))).toBe(true);
  });

  it('box fully inside, at fractional scales, keeps the output opaque', () => {
    const img = synthetic(200, 200);
    const layer = layerOf(img.layerSource, [
      { id: 'm', type: 'blur', box: { x: 33.3, y: 41.7, w: 99.9, h: 60.2 }, mode: 'mosaic', block: 17 },
      { id: 'r', type: 'rect', box: { x: 20.5, y: 20.5, w: 90, h: 90 }, style: { color: '#e5484d', width: 3 }, fill: 'rgba(0,0,255,0.3)' },
      { id: 's', type: 'blur', box: { x: 120.4, y: 120.4, w: 50.3, h: 40.1 }, mode: 'solid' },
    ], null);
    for (const scale of [0.37, 0.5, 0.73, 1.5]) expect(alphaAll255(render(img, layer, scale))).toBe(true);
  });

  it('billing screenshot with all items at 0.37 stays opaque', async () => {
    const billing = await load(BILLING);
    const items = [ITEMS['blur-mosaic']!, ITEMS['rect']!, ITEMS['ellipse']!, ITEMS['arrow']!, ITEMS['text']!, ITEMS['blur-solid']!];
    expect(alphaAll255(render(billing, layerOf(billing.layerSource, items, null), 0.37))).toBe(true);
  });

  it('a box wholly outside the image draws nothing', () => {
    const img = synthetic(50, 50);
    const layer = layerOf(img.layerSource, [{ id: 'm', type: 'blur', box: { x: 80, y: 80, w: 40, h: 40 }, mode: 'mosaic', block: 10 }], null);
    expect(Buffer.compare(Buffer.from(pixels(render(img, layer))), Buffer.from(img.source.data))).toBe(0);
  });

  it('a 12000x12000 mosaic box on a 200x200 image is fast and correct', () => {
    const img = synthetic(200, 200);
    const layer = layerOf(img.layerSource, [{ id: 'm', type: 'blur', box: { x: -5000, y: -5000, w: 12000, h: 12000 }, mode: 'mosaic', block: 20 }], null);
    const t0 = performance.now();
    const out = render(img, layer);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(200);
    // block floor for 200x200 is 12; cells anchored at (-5000,-5000): 5000 % 12 = 8 -> boundary at x=4.
    const px = pixels(out);
    const at = (x: number, y: number) => [...px.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 4)].join();
    expect(at(10, 10)).toBe(at(11, 11)); // same cell
    expect(new Set(Array.from({ length: 200 }, (_, x) => at(x, 100))).size).toBeLessThanOrEqual(Math.ceil(200 / 12) + 1);
  });
});

describe('S5: fonts are host independent', () => {
  it('Inter from @fontsource is registered and used by DEFAULT_FONT_FAMILY', () => {
    expect(registerNodeFonts()).toBe('Inter');
    const env = createEnv(synthetic(10, 10).source, createCanvas);
    expect(env.fontFamily.startsWith('Inter')).toBe(true);
    const inter = env.measureText('Check this IBAN second 0123', '40px Inter, Arial, sans-serif');
    const fallback = env.measureText('Check this IBAN second 0123', '40px NoSuchFontAnywhere');
    expect(inter).not.toBeCloseTo(fallback, 1);
    // Inter Regular (latin) from @fontsource: the same width on every host.
    expect(inter).toBeCloseTo(558.18, 1);
  });
});

describe('S6/N: tool contracts', () => {
  const deepFreeze = <T,>(o: T): T => {
    if (o && typeof o === 'object') {
      Object.freeze(o);
      for (const v of Object.values(o)) deepFreeze(v);
    }
    return o;
  };

  for (const t of tools) {
    it(`${t.type}: translate / resize / setPoints never mutate their input`, () => {
      const sample = Object.values(ITEMS).find((i) => i.type === t.type)!;
      const frozen = deepFreeze(structuredClone(sample));
      const moved = t.translate(frozen, 7, -3);
      expect(moved).not.toBe(frozen);
      if (t.resize) {
        const r = t.resize(frozen, { x: 1, y: 2, w: 30, h: 40 });
        expect(r).not.toBe(frozen);
        expect(r.box).not.toBe(frozen.box);
      }
      if (t.setPoints && t.getPoints) {
        const [a, b] = t.getPoints(frozen);
        const next = t.setPoints(frozen, a, b);
        expect(next).not.toBe(frozen);
        // The returned points are copies: editing them cannot reach the item.
        a.x = 999;
        expect(t.getPoints(frozen)[0].x).not.toBe(999);
        expect(next.from).not.toBe(frozen.from);
      }
      expect(frozen).toEqual(sample);
    });
  }

  it('box tools resize to a positive box of at least 1px', () => {
    for (const type of ['rect', 'ellipse', 'blur']) {
      const t = getTool(type)!;
      const item = Object.values(ITEMS).find((i) => i.type === type)!;
      const flipped = t.resize!(item, { x: 100, y: 100, w: -40, h: -20 }).box;
      expect(flipped.w).toBeGreaterThanOrEqual(1);
      expect(flipped.h).toBeGreaterThanOrEqual(1);
      expect(flipped.x).toBeLessThanOrEqual(60 + 1);
      const zero = t.resize!(item, { x: 5, y: 5, w: 0, h: 0 }).box;
      expect(zero.w).toBeGreaterThanOrEqual(1);
      expect(zero.h).toBeGreaterThanOrEqual(1);
    }
    expect(normaliseBox({ x: 10, y: 10, w: -4, h: 3 })).toEqual({ x: 6, y: 10, w: 4, h: 3 });
  });

  it('arrow.create copies its points', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 100, y: 100 };
    const made = getTool('arrow')!.create({ id: 'a', from, to, defaults: defaultsForImage(1000) });
    expect(made.from).not.toBe(from);
    expect(made.to).not.toBe(to);
  });

  it('text: CRLF equals LF, and tiny sizes draw as 1px', async () => {
    const billing = await load(BILLING);
    const env = createEnv(billing.source, createCanvas);
    const text = getTool('text')!;
    const lf = { ...ITEMS['text']!, text: 'a\nbb' };
    const crlf = { ...ITEMS['text']!, text: 'a\r\nbb' };
    expect(text.bounds(crlf, env)).toEqual(text.bounds(lf, env));
    const a = render(billing, layerOf(billing.layerSource, [lf]));
    const b = render(billing, layerOf(billing.layerSource, [crlf]));
    expect(Buffer.compare(Buffer.from(pixels(a)), Buffer.from(pixels(b)))).toBe(0);
    const tiny = { ...ITEMS['text']!, text: 'x', size: 0.2, plate: undefined };
    expect(text.bounds(tiny, env).h).toBeCloseTo(1.25, 6);
    expect(() => render(billing, layerOf(billing.layerSource, [tiny]))).not.toThrow();
  });
});
