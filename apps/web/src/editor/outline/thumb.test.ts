// @vitest-environment node
/**
 * F34: an outline thumbnail is the edited composite, never the original when a layer exists.
 * Node has real canvas pixels here (@napi-rs/canvas, as in packages/annotate's compositor tests),
 * so the masked region is checked as pixels, not only as a code path.
 */
import { createCanvas } from '@napi-rs/canvas';
import { createEnv, readSourcePixels, type CanvasLike } from '@snapdoc/annotate';
import type { EditLayer, ImageInfo } from '@snapdoc/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ImageAssets } from '../../annotate/useImageAssets';
import { planThumb, renderThumb, thumbName, type ThumbDeps } from './thumb';

const DOC = 'doc-1' as never;
const NAME = 'shot.png' as never;
const SHA = 'a'.repeat(64);
const MASK_RGBA = [0x26, 0x36, 0x38, 255]; // MASK_FILL #263638, fully opaque

const info = (editSha: string | null): ImageInfo => ({ name: NAME, src: './images/shot.png', width: 400, height: 300, sha256: SHA, editSha });
const maskLayer = (sha = SHA): EditLayer => ({
  schema: 1,
  source: { sha256: sha, width: 400, height: 300 },
  crop: null,
  items: [{ id: 'k1', type: 'mask', box: { x: 100, y: 75, w: 200, h: 150 } }],
});

/** A scrambled opaque image, so a surviving original pixel can never equal the mask colour by chance. */
function noisyAssets(): ImageAssets {
  const c = createCanvas(400, 300);
  const ctx = c.getContext('2d');
  let s = 4242;
  for (let y = 0; y < 300; y += 2) {
    for (let x = 0; x < 400; x += 2) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      ctx.fillStyle = `rgb(${255 - (s & 127)},${255 - ((s >> 8) & 127)},${255 - ((s >> 16) & 127)})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
  const source = readSourcePixels(c as never, 400, 300, createCanvas);
  return { info: info('e'.repeat(64)), image: c as never, env: createEnv(source, createCanvas) };
}

function deps(over: Partial<ThumbDeps> & { editSha?: string | null } = {}): ThumbDeps {
  const { editSha = null, ...rest } = over;
  return {
    getInfo: vi.fn(async () => info(editSha)),
    getPublished: vi.fn(() => undefined),
    settle: vi.fn(async () => undefined),
    getEdit: vi.fn(async () => null),
    loadAssets: vi.fn(async () => noisyAssets()),
    ...rest,
  };
}

const px = (canvas: CanvasLike, x: number, y: number, w = 1, h = 1) => canvas.getContext('2d').getImageData(x, y, w, h).data;

describe('thumbName', () => {
  it('gives the image name of a local src and nothing for anything else', () => {
    expect(thumbName('./images/shot.png')).toBe('shot.png');
    expect(thumbName('https://example.com/a.png')).toBeNull();
    expect(thumbName('./images/%E0%A4%A')).toBeNull(); // malformed escape: no thumbnail, no throw
    expect(thumbName(null)).toBeNull();
  });
});

describe('planThumb: plain original only when there is no layer', () => {
  it('an image without edits is the plain original, and no layer is fetched', async () => {
    const d = deps({ editSha: null });
    expect(await planThumb(DOC, NAME, 0, d)).toEqual({ kind: 'plain', width: 400, height: 300 });
    expect(d.getEdit).not.toHaveBeenCalled();
    expect(d.loadAssets).not.toHaveBeenCalled();
  });

  it('an image with a layer is the composite, after pending writes settle', async () => {
    const d = deps({ editSha: 'e'.repeat(64), getEdit: vi.fn(async () => maskLayer()) });
    const plan = await planThumb(DOC, NAME, 0, d);
    expect(plan.kind).toBe('composite');
    expect(d.settle).toHaveBeenCalledOnce();
    expect(d.loadAssets).toHaveBeenCalledOnce();
  });

  it('a layer saved in this tab wins over the server copy', async () => {
    const d = deps({ editSha: null, getPublished: vi.fn(() => ({ version: 3, layer: maskLayer() })) });
    expect((await planThumb(DOC, NAME, 3, d)).kind).toBe('composite');
    expect(d.getEdit).not.toHaveBeenCalled();
    // A layer deleted in this tab (published null) is the plain original again.
    const gone = deps({ editSha: 'e'.repeat(64), getPublished: vi.fn(() => ({ version: 4, layer: null })) });
    expect((await planThumb(DOC, NAME, 4, gone)).kind).toBe('plain');
  });

  it('fails closed: when the layer cannot be read, the plan rejects instead of falling back to the original', async () => {
    const d = deps({ editSha: 'e'.repeat(64), getEdit: vi.fn(async () => { throw new Error('offline'); }) });
    await expect(planThumb(DOC, NAME, 0, d)).rejects.toThrow('offline');
    const noBitmap = deps({ editSha: 'e'.repeat(64), getEdit: vi.fn(async () => maskLayer()), loadAssets: vi.fn(async () => { throw new Error('decode'); }) });
    await expect(planThumb(DOC, NAME, 0, noBitmap)).rejects.toThrow('decode');
    const noInfo = deps({ getInfo: vi.fn(async () => { throw new Error('list'); }) });
    await expect(planThumb(DOC, NAME, 0, noInfo)).rejects.toThrow('list');
  });

  it('an empty layer, or one drawn on other pixels, is the original (as in the document view)', async () => {
    const empty: EditLayer = { schema: 1, source: { sha256: SHA, width: 400, height: 300 }, crop: null, items: [] };
    expect((await planThumb(DOC, NAME, 0, deps({ editSha: 'e'.repeat(64), getEdit: async () => empty }))).kind).toBe('plain');
    expect((await planThumb(DOC, NAME, 0, deps({ editSha: 'e'.repeat(64), getEdit: async () => maskLayer('b'.repeat(64)) }))).kind).toBe('plain');
  });
});

describe('renderThumb: the masked region is opaque in the thumbnail', () => {
  const assets = noisyAssets();

  it('draws at thumbnail size, not the full resolution', () => {
    const out = renderThumb(assets, maskLayer(), 106, 1, createCanvas);
    expect([out.width, out.height]).toEqual([106, 80]);
    expect(renderThumb(assets, maskLayer(), 106, 2, createCanvas).width).toBe(212);
    expect(renderThumb(assets, maskLayer(), 1000, 2, createCanvas).width).toBe(400); // never enlarged
  });

  it('every pixel inside the mask is the opaque mask colour and none of the original shows', () => {
    for (const dpr of [1, 2]) {
      const out = renderThumb(assets, maskLayer(), 106, dpr, createCanvas);
      const k = (106 * dpr) / 400;
      // The mask covers x 100..300, y 75..225 of the 400x300 source: shrink the box a pixel off its edges.
      const x0 = Math.ceil(100 * k) + 1;
      const y0 = Math.ceil(75 * k) + 1;
      const x1 = Math.floor(300 * k) - 1;
      const y1 = Math.floor(225 * k) - 1;
      const d = px(out, x0, y0, x1 - x0, y1 - y0);
      for (let i = 0; i < d.length; i += 4) {
        expect([d[i], d[i + 1], d[i + 2], d[i + 3]], `dpr ${dpr}, pixel ${i / 4}`).toEqual(MASK_RGBA);
      }
    }
  });

  it('outside the mask the thumbnail still shows the screenshot', () => {
    const out = renderThumb(assets, maskLayer(), 106, 1, createCanvas);
    const outside = px(out, 0, 0, 20, 10);
    let differing = 0;
    for (let i = 0; i < outside.length; i += 4) if (outside[i] !== MASK_RGBA[0] || outside[i + 1] !== MASK_RGBA[1]) differing++;
    expect(differing).toBeGreaterThan(100);
  });
});
