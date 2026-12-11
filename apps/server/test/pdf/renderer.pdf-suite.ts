import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import type { Browser } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import type { EditLayer } from '@snapdoc/contracts';
import { PlaywrightRenderer, RenderTimeoutError } from '../../src/adapters/playwright-renderer.js';
import { WorkerRenderer } from '../../src/adapters/worker-renderer.js';
import type { RenderImage, RenderInput } from '../../src/ports.js';
import { sha } from '../helpers.js';
import { embeddedImages } from './check.js';

const renderers: PlaywrightRenderer[] = [];
const workers: WorkerRenderer[] = [];
afterAll(async () => { await Promise.all([...renderers, ...workers].map((renderer) => renderer.close())); });

function renderer(deadlineMs?: number): PlaywrightRenderer {
  const created = new PlaywrightRenderer({ deadlineMs });
  renderers.push(created);
  return created;
}

async function openContexts(created: PlaywrightRenderer): Promise<number> {
  const browser = await (created as unknown as { browser?: Promise<Browser> }).browser;
  return browser?.contexts().length ?? 0;
}

const WIDTH = 480;
const HEIGHT = 120;
const white = (() => {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  return canvas.toBuffer('image/png');
})();

function input(name: string, layer: EditLayer | null, bytes: RenderImage['bytes'] = async () => white): RenderInput {
  return {
    docId: 'renderer-suite',
    markdown: `# Renderer\n\n![label](./images/${name})\n`,
    createdAt: '2026-01-01T00:00:00.000Z',
    options: { pageSize: 'A4' },
    images: [{ name, width: WIDTH, height: HEIGHT, mime: 'image/png', sha256: sha(white), layer, bytes }],
  };
}

const source = { width: WIDTH, height: HEIGHT, sha256: sha(white) };
const LABEL = 'Привет';
const labelLayer: EditLayer = {
  schema: 1, source, crop: null,
  items: [{ id: 'cyrillic', type: 'text', at: { x: 10, y: 20 }, text: LABEL, size: 48, color: '#000000' }],
};

it.each([
  ['an edited image (compositor fetch)', true],
  ['an unedited image (print page decode)', false],
])('closes the context and rejects at the deadline when bytes() never resolves for %s', async (_label, edited) => {
  const created = renderer(4_000);
  // Warm the browser so the deadline is spent waiting on the stalled asset, not on launch.
  await created.renderPdf(input('warm.png', null));
  let asked = false;
  let signal: AbortSignal | undefined;
  const stalled = input('stalled.png', edited ? labelLayer : null, (abort) => {
    asked = true;
    signal = abort;
    return new Promise<Buffer>(() => undefined);
  });
  const started = Date.now();
  const error = await created.renderPdf(stalled).then(() => undefined, (rejection: unknown) => rejection);
  expect(error).toBeInstanceOf(RenderTimeoutError);
  expect(Date.now() - started).toBeLessThan(10_000);
  expect(asked).toBe(true);
  expect(signal?.aborted).toBe(true);
  expect(await openContexts(created)).toBe(0);
  // The browser survives: the next render works and also leaves no context behind.
  expect((await created.renderPdf(input('after.png', null))).pages).toBe(1);
  expect(await openContexts(created)).toBe(0);
});

it.each([
  ['in-process', () => renderer()],
  ['worker-thread', () => { const created = new WorkerRenderer(); workers.push(created); return created; }],
] as const)('refuses an image whose bytes no longer match its sha256 (%s renderer)', async (_label, make) => {
  const swapped = Buffer.concat([white, Buffer.from('swapped')]);
  const error = await make().renderPdf(input('swapped.png', null, async () => Buffer.from(swapped)))
    .then(() => undefined, (rejection: unknown) => rejection);
  expect(String((error as Error | undefined)?.message)).toContain('Image "swapped.png" changed during export');
});

function flattened(pdf: Buffer): Buffer {
  const image = embeddedImages(pdf).find(({ width, height }) => width === WIDTH && height === HEIGHT);
  expect(image?.filter).toBe('FlateDecode');
  const rgb = inflateSync(image!.bytes);
  expect(rgb).toHaveLength(WIDTH * HEIGHT * 3);
  return rgb;
}

/** Horizontal ink extent of dark pixels. */
function inkWidth(rgb: Buffer): number {
  let left = WIDTH;
  let right = -1;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      if (rgb[(y * WIDTH + x) * 3]! < 128) {
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
  }
  return right - left + 1;
}

it('draws a Cyrillic label with the bundled Inter subset, identically on cold and warm runs', async () => {
  const first = renderer();
  const cold = flattened((await first.renderPdf(input('label.png', labelLayer))).bytes);
  const warm = flattened((await first.renderPdf(input('label.png', labelLayer))).bytes);
  const fresh = flattened((await renderer().renderPdf(input('label.png', labelLayer))).bytes);
  expect(warm.equals(cold)).toBe(true);
  expect(fresh.equals(cold)).toBe(true);

  // The ink matches Inter's Cyrillic face, not a system fallback.
  const file = fileURLToPath(import.meta.resolve('@fontsource/inter/files/inter-cyrillic-400-normal.woff2'));
  expect(GlobalFonts.registerFromPath(file, 'Inter Cyrillic Check')).toBeTruthy();
  const ctx = createCanvas(10, 10).getContext('2d');
  ctx.font = '48px "Inter Cyrillic Check"';
  const metrics = ctx.measureText(LABEL);
  const expected = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
  expect(Math.abs(inkWidth(cold) - expected)).toBeLessThanOrEqual(3);
});
