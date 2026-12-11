/**
 * Spike S3: does Konva (sceneFunc = the tool's own draw()) cooperate with hit-testing,
 * drag, Transformer and inline text editing, without diverging from compose()?
 * One rect, one text, one mosaic blur on a cropped 2560 px image, shown at zoom 0.5.
 */
import Konva from 'konva';
import { beforeAll, describe, expect, it } from 'vitest';
import type { EditItem, EditLayer } from '@snapdoc/contracts';
import { compose, createEnv, getTool, outputWindow, readSourcePixels } from '@snapdoc/annotate';
import type { CanvasLike, DrawEnv, SourcePixels } from '@snapdoc/annotate';
import {
  commitTransform,
  createBaseShape,
  createItemShape,
  getShapeItem,
  itemBounds,
  setShapeItem,
  usesTransformer,
} from '@snapdoc/annotate/konva';
import billingUrl from '../../assignment/samples/03-checkout-visual-audit/images/billing-redaction-screen.png?url';

Konva.pixelRatio = 1;

const CROP = { x: 540, y: 380, w: 700, h: 340 };
const ZOOM = 0.5;

const createCanvas = (w: number, h: number): CanvasLike => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

let image: HTMLImageElement;
let source: SourcePixels;
let env: DrawEnv;

const items: EditItem[] = [
  { id: 'blur1', type: 'blur', box: { x: 560, y: 405, w: 480, h: 60 }, mode: 'mosaic', block: 16 },
  { id: 'rect1', type: 'rect', box: { x: 548, y: 400, w: 600, h: 70 }, style: { color: '#e5484d', width: 6.4 } },
  { id: 'text1', type: 'text', at: { x: 600, y: 560 }, text: 'Check this', size: 40, color: '#e5484d', plate: '#fff' },
];

function layerOf(its: EditItem[]): EditLayer {
  return {
    schema: 1,
    source: { sha256: '0'.repeat(64), width: source.width, height: source.height },
    crop: CROP,
    items: its,
  };
}

function build() {
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;left:0;top:0;';
  document.body.appendChild(container);
  const stage = new Konva.Stage({
    container,
    width: Math.round(CROP.w * ZOOM),
    height: Math.round(CROP.h * ZOOM),
    scaleX: ZOOM,
    scaleY: ZOOM,
    x: -CROP.x * ZOOM,
    y: -CROP.y * ZOOM,
  });
  const layer = new Konva.Layer();
  stage.add(layer);
  layer.add(createBaseShape(image, source.width, source.height));
  const shapes = new Map<string, Konva.Shape>();
  for (const it of items) {
    const s = createItemShape(it, env)!;
    shapes.set(it.id, s);
    layer.add(s);
  }
  layer.draw();
  const tr = new Konva.Transformer({ rotateEnabled: false, ignoreStroke: true, keepRatio: false });
  layer.add(tr);
  return { container, stage, layer, shapes, tr };
}

/** Native point -> stage container pixel. */
const toDevice = (x: number, y: number) => ({ x: x * ZOOM - CROP.x * ZOOM, y: y * ZOOM - CROP.y * ZOOM });

function pixelDiff(a: HTMLCanvasElement, b: CanvasLike): number {
  const da = a.getContext('2d')!.getImageData(0, 0, a.width, a.height).data;
  const db = b.getContext('2d').getImageData(0, 0, b.width, b.height).data;
  let n = 0;
  for (let i = 0; i < da.length; i += 4) {
    if (da[i] !== db[i] || da[i + 1] !== db[i + 1] || da[i + 2] !== db[i + 2] || da[i + 3] !== db[i + 3]) n++;
  }
  return n;
}

beforeAll(async () => {
  image = new Image();
  image.src = billingUrl;
  await image.decode();
  source = readSourcePixels(image, image.naturalWidth, image.naturalHeight, createCanvas);
  env = createEnv(source, createCanvas);
});

describe('S3: Konva + shared draw()', () => {
  it('hit-testing finds each item through hitFunc, topmost first', () => {
    const { stage, container } = build();
    const at = (nx: number, ny: number) => stage.getIntersection(toDevice(nx, ny))?.id();
    expect(at(1000, 560)).toBeUndefined(); // empty area of the image
    expect(at(620, 575)).toBe('text1');
    expect(at(1100, 435)).toBe('rect1'); // inside the rect bounds, right of the mosaic
    expect(at(700, 435)).toBe('rect1'); // rect is above the blur in z-order
    stage.destroy();
    container.remove();
  });

  it('drag: moving a shape and committing translates the item and resets the shape', () => {
    const { stage, layer, shapes, container } = build();
    const s = shapes.get('rect1')!;
    s.position({ x: 30, y: -10 }); // what Konva does during a drag, in native px
    const next = commitTransform(s) as unknown as { box: { x: number; y: number } };
    expect(next.box).toMatchObject({ x: 578, y: 390 });
    expect([s.x(), s.y(), s.scaleX(), s.scaleY()]).toEqual([0, 0, 1, 1]);
    // Still identical to compose() of the same layer afterwards.
    const mine = compose({ image, source, layer: layerOf(items.map((i) => (i.id === 'rect1' ? getShapeItem(s) : i))), createCanvas });
    layer.draw();
    expect(pixelDiff(stage.toCanvas({ pixelRatio: 1 }) as HTMLCanvasElement, compose({ image, source, layer: layerOf(items.map((i) => (i.id === 'rect1' ? getShapeItem(s) : i))), scale: ZOOM, createCanvas }))).toBe(0);
    expect(mine.width).toBe(CROP.w);
    stage.destroy();
    container.remove();
  });

  it('Transformer: dragging the bottom-right anchor resizes the item (scale folded back to 1)', () => {
    const { stage, layer, shapes, tr, container } = build();
    const s = shapes.get('rect1')!;
    expect(usesTransformer(s)).toBe(true);
    tr.nodes([s]);
    layer.draw();
    s.on('transformend', () => commitTransform(s));

    const anchor = tr.findOne('.bottom-right') as Konva.Rect;
    const start = anchor.getAbsolutePosition();
    const rect = container.getBoundingClientRect();
    const cx = rect.left + start.x;
    const cy = rect.top + start.y;
    // Real DOM events: mousedown on the stage's content div (Konva routes it to the anchor),
    // then move/up on window (that is where Transformer listens during a drag).
    stage.content.dispatchEvent(new MouseEvent('mousedown', { clientX: cx, clientY: cy, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: cx + 40, clientY: cy + 20, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: cx + 40, clientY: cy + 20, bubbles: true }));

    const it = getShapeItem(s) as unknown as { box: { x: number; y: number; w: number; h: number } };
    // +40 / +20 device px at zoom 0.5 = +80 / +40 native px.
    expect(it.box.x).toBeCloseTo(548, 3);
    expect(it.box.y).toBeCloseTo(400, 3);
    expect(it.box.w).toBeCloseTo(600 + 80, 3);
    expect(it.box.h).toBeCloseTo(70 + 40, 3);
    expect([s.scaleX(), s.scaleY(), s.x(), s.y()]).toEqual([1, 1, 0, 0]);
    expect(itemBounds(s)).toMatchObject(it.box);
    stage.destroy();
    container.remove();
  });

  it('inline text edit: a textarea over the shape edits the item; draw() stays the only renderer', () => {
    const { stage, layer, shapes, container } = build();
    const s = shapes.get('text1')!;
    const tool = getTool('text')!;
    const before = itemBounds(s);

    // What U8 will do on dblclick: place a textarea at the text's screen box, same font scale.
    const b = itemBounds(s);
    const ta = document.createElement('textarea');
    const cr = container.getBoundingClientRect();
    const p = toDevice(b.x, b.y);
    const it0 = getShapeItem(s) as unknown as { size: number; text: string };
    ta.value = it0.text;
    ta.style.cssText = `position:fixed;left:${cr.left + p.x}px;top:${cr.top + p.y}px;font:${it0.size * ZOOM}px Inter, Arial, sans-serif;`;
    document.body.appendChild(ta);
    s.visible(false); // the textarea stands in for the shape while editing
    layer.draw();
    ta.addEventListener('input', () => {
      setShapeItem(s, { ...getShapeItem(s), text: ta.value });
    });
    ta.value = 'Check this IBAN now\nsecond line';
    ta.dispatchEvent(new Event('input'));
    ta.remove();
    s.visible(true);
    layer.draw();

    const after = itemBounds(s);
    expect((getShapeItem(s) as unknown as { text: string }).text).toBe('Check this IBAN now\nsecond line');
    expect(after.w).toBeGreaterThan(before.w);
    expect(after.h).toBeCloseTo(before.h + 40 * 1.25, 3);
    expect(tool.bounds(getShapeItem(s), env)).toMatchObject(after);

    const finalItems = items.map((i) => (i.id === 'text1' ? getShapeItem(s) : i));
    expect(pixelDiff(stage.toCanvas({ pixelRatio: 1 }) as HTMLCanvasElement, compose({ image, source, layer: layerOf(finalItems), scale: ZOOM, createCanvas }))).toBe(0);
    expect(outputWindow(layerOf(finalItems), source.width, source.height)).toEqual(CROP);
    stage.destroy();
    container.remove();
  });
});
