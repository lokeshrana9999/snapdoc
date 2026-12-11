/**
 * Parity: a Konva stage built from createItemShape() must paint exactly the pixels compose()
 * paints. Both run in real Chromium so they share one canvas engine.
 */
import Konva from 'konva';
import { beforeAll, describe, expect, it } from 'vitest';
import type { EditLayer } from '@snapdoc/contracts';
import { createEnv, outputWindow, readSourcePixels } from '../src/index';
import { compose } from '../src/compose';
import type { CanvasLike, SourcePixels } from '../src/index';
import {
  commitTransform,
  createBaseShape,
  createItemShape,
  currentPoints,
  getShapeItem,
  isItemShape,
  itemBounds,
  tryGetShapeItem,
  usesTransformer,
} from '../src/konva';
import { CROP, allToolsItems, layerOf } from './fixtures';
import billingUrl from '../../../assignment/samples/03-checkout-visual-audit/images/billing-redaction-screen.png?url';

Konva.pixelRatio = 1;

const createCanvas = (w: number, h: number): CanvasLike => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

let image: HTMLImageElement;
let source: SourcePixels;
let layer: EditLayer;

beforeAll(async () => {
  image = new Image();
  image.src = billingUrl;
  await image.decode();
  source = readSourcePixels(image, image.naturalWidth, image.naturalHeight, createCanvas);
  layer = layerOf(
    { sha256: '0'.repeat(64), width: image.naturalWidth, height: image.naturalHeight },
    allToolsItems(),
    CROP,
  );
});

function konvaRender(l: EditLayer, scale: number, applyCrop: boolean, pixelRatio = 1): HTMLCanvasElement {
  Konva.pixelRatio = pixelRatio;
  try {
    return konvaRenderInner(l, scale, applyCrop, pixelRatio);
  } finally {
    Konva.pixelRatio = 1;
  }
}

function konvaRenderInner(l: EditLayer, scale: number, applyCrop: boolean, pixelRatio: number): HTMLCanvasElement {
  const win = outputWindow(l, source.width, source.height, applyCrop);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const stage = new Konva.Stage({
    container,
    width: Math.max(1, Math.round(win.w * scale)),
    height: Math.max(1, Math.round(win.h * scale)),
    scaleX: scale,
    scaleY: scale,
    x: -win.x * scale,
    y: -win.y * scale,
  });
  const kl = new Konva.Layer();
  stage.add(kl);
  const env = createEnv(source, createCanvas);
  kl.add(createBaseShape(image, source.width, source.height));
  for (const item of l.items) {
    const shape = createItemShape(item, env);
    if (shape) kl.add(shape);
  }
  kl.draw();
  const out = stage.toCanvas({ pixelRatio }) as HTMLCanvasElement;
  stage.destroy();
  container.remove();
  return out;
}

function diff(a: HTMLCanvasElement, b: CanvasLike): { count: number; maxChannel: number; first: string } {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  const da = a.getContext('2d')!.getImageData(0, 0, a.width, a.height).data;
  const db = b.getContext('2d').getImageData(0, 0, b.width, b.height).data as Uint8ClampedArray;
  let count = 0;
  let maxChannel = 0;
  let first = '';
  for (let i = 0; i < da.length; i += 4) {
    const m = Math.max(
      Math.abs(da[i]! - db[i]!),
      Math.abs(da[i + 1]! - db[i + 1]!),
      Math.abs(da[i + 2]! - db[i + 2]!),
      Math.abs(da[i + 3]! - db[i + 3]!),
    );
    if (m > 0) {
      count++;
      maxChannel = Math.max(maxChannel, m);
      if (!first) first = `px ${(i / 4) % a.width},${Math.floor(i / 4 / a.width)}`;
    }
  }
  return { count, maxChannel, first };
}

describe('Konva stage vs compose(): 0 differing pixels', () => {
  for (const scale of [1, 0.37]) {
    for (const applyCrop of [false, true]) {
      it(`scale ${scale}, ${applyCrop ? 'cropped' : 'full image'}`, () => {
        const mine = compose({ image, source, layer, scale, applyCrop, createCanvas });
        const konva = konvaRender(layer, scale, applyCrop);
        const d = diff(konva, mine);
        console.log(`[parity] scale=${scale} crop=${applyCrop} size=${mine.width}x${mine.height} differing=${d.count} maxChannel=${d.maxChannel}`);
        expect(d, 'differing pixels').toMatchObject({ count: 0 });
      });
    }
  }

  it('is not vacuous: annotations change many pixels, and a moved item is detected', () => {
    const plain = compose({ image, source, layer: { ...layer, items: [] }, scale: 1, createCanvas });
    const edited = compose({ image, source, layer, scale: 1, createCanvas });
    expect(diff(edited as HTMLCanvasElement, plain).count).toBeGreaterThan(5000);
    const moved = { ...layer, items: layer.items.map((it, i) => (i === 1 ? { ...it, box: { x: 549, y: 400, w: 904, h: 70 } } : it)) };
    const konva = konvaRender(moved, 1, true);
    expect(diff(konva, edited).count).toBeGreaterThan(0);
  });

  it('devicePixelRatio 2: stage pixelRatio 2 equals compose at 2x the scale', () => {
    for (const scale of [1, 0.37]) {
      const mine = compose({ image, source, layer, scale: scale * 2, applyCrop: true, createCanvas });
      const konva = konvaRender(layer, scale, true, 2);
      const d = diff(konva, mine);
      console.log(`[parity] dpr=2 scale=${scale} size=${mine.width}x${mine.height} differing=${d.count} maxChannel=${d.maxChannel}`);
      expect(d, 'differing pixels').toMatchObject({ count: 0 });
    }
  });

  it('invalid, unknown and malformed-blur items agree between Konva and compose()', () => {
    const extra = [
      { id: 'u1', type: 'spotlight', box: { x: 600, y: 400, w: 100, h: 100 }, dim: 0.5 },
      { id: 'bad', type: 'rect', box: { x: 700, y: 420, w: -50, h: 30 }, style: { color: 'red' } },
      { id: 'mb1', type: 'blur', box: { x: 560, y: 520, w: 200, h: 40 }, mode: 'gaussian', block: 0 },
      { id: 'mb2', type: 'blur', box: { x: 1000, y: 700, w: -120, h: 30 }, mode: 'solid' },
      { id: 'mb3', type: 'blur', box: { x: 800, y: 600, w: 0, h: 30 }, mode: 'solid' },
    ];
    const l = { ...layer, items: [...layer.items, ...extra] };
    const env = createEnv(source, createCanvas);
    expect(createItemShape(extra[0]!, env)).toBeNull();
    expect(createItemShape(extra[1]!, env)).toBeNull();
    expect(createItemShape(extra[2]!, env)).not.toBeNull();
    expect(createItemShape(extra[4]!, env)).toBeNull();
    for (const scale of [1, 0.37]) {
      const d = diff(konvaRender(l, scale, true), compose({ image, source, layer: l, scale, createCanvas }));
      expect(d, 'differing pixels').toMatchObject({ count: 0 });
    }
    // The malformed blur really hides the pixels (it is not skipped on either side).
    const without = compose({ image, source, layer, scale: 1, createCanvas });
    expect(diff(without as HTMLCanvasElement, compose({ image, source, layer: l, scale: 1, createCanvas })).count).toBeGreaterThan(1000);
  });

  it('commitTransform: flips and zero scales give a positive box; non-item shapes do not throw', () => {
    const env = createEnv(source, createCanvas);
    const rectItem = layer.items.find((i) => i.type === 'rect')!;
    const s = createItemShape(rectItem, env)!;
    s.scale({ x: -1, y: 0.5 });
    s.position({ x: 10, y: 20 });
    const flipped = commitTransform(s) as unknown as { box: { x: number; y: number; w: number; h: number } };
    expect(flipped.box.w).toBeGreaterThanOrEqual(1);
    expect(flipped.box.h).toBeGreaterThanOrEqual(1);
    expect(flipped.box.w).toBeCloseTo(904, 6);
    expect(flipped.box.h).toBeCloseTo(35, 6);
    expect([s.x(), s.y(), s.scaleX(), s.scaleY()]).toEqual([0, 0, 1, 1]);
    s.scale({ x: 0, y: 0 });
    const zero = commitTransform(s) as unknown as { box: { w: number; h: number } };
    expect(zero.box.w).toBeGreaterThanOrEqual(1);
    expect(zero.box.h).toBeGreaterThanOrEqual(1);
    // scale that is 1 up to float noise counts as 1 (translate, not resize)
    const s2 = createItemShape(rectItem, env)!;
    s2.scale({ x: 1 + 1e-12, y: 1 });
    s2.position({ x: 5, y: 0 });
    expect((commitTransform(s2) as unknown as { box: { w: number; x: number } }).box).toMatchObject({ w: 904, x: 553 });

    const base = createBaseShape(image, source.width, source.height);
    expect(isItemShape(base)).toBe(false);
    expect(tryGetShapeItem(base)).toBeNull();
    expect(usesTransformer(base)).toBe(false);
    expect(currentPoints(base)).toBeNull();
    expect(() => itemBounds(base)).not.toThrow();
    expect(() => getShapeItem(base)).not.toThrow();
    expect(() => commitTransform(base)).toThrow(/not an annotation shape/);
  });

  it('the layer contains every registered tool (so the test cannot silently shrink)', () => {
    expect(new Set(layer.items.map((i) => i.type))).toEqual(
      new Set(['rect', 'ellipse', 'arrow', 'text', 'blur']),
    );
  });
});
