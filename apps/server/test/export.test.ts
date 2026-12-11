import { afterEach, beforeEach, expect, it } from 'vitest';
import { ApiErrorSchema, ImageInfoSchema } from '@snapdoc/contracts';
import { DOC3, makeEnv, type TestEnv } from './helpers.js';
import type { RenderInput, Renderer } from '../src/ports.js';

const NAME = 'billing-redaction-screen.png';

let env: TestEnv;
let source: { sha256: string; width: number; height: number };
const rendered: RenderInput[] = [];

// A fake renderer port: a refused export must never reach it.
const renderer: Renderer = {
  async renderPdf(input) {
    rendered.push(input);
    return { bytes: Buffer.from('%PDF-fake'), pages: 1 };
  },
};

beforeEach(async () => {
  env = await makeEnv({ renderer });
  const info = ImageInfoSchema.array().parse((await env.app.inject(`/api/docs/${DOC3}/images`)).json())
    .find((image) => image.name === NAME)!;
  source = { sha256: info.sha256, width: info.width, height: info.height };
  rendered.length = 0;
});
afterEach(async () => { await env.close(); });

async function saveItems(items: object[]): Promise<void> {
  const saved = await env.app.inject({
    method: 'PUT', url: `/api/docs/${DOC3}/edits/${NAME}`, payload: { schema: 1, source, crop: null, items },
  });
  expect(saved.statusCode, saved.body).toBe(200);
}

it.each([
  ['a blur without a usable box', { id: 'no-box', type: 'blur', mode: 'mosaic', block: 20 }, 'no-box', 'blur'],
  ['a blur with a zero-size box', { id: 'flat', type: 'blur', box: { x: 1, y: 1, w: 0, h: 10 }, mode: 'solid' }, 'flat', 'blur'],
  ['an unknown item type', { id: 'future-1', type: 'blackout', area: [0, 0, 10, 10] }, 'future-1', 'blackout'],
])('refuses to export %s with 422 unexportable_edit', async (_label, item, id, type) => {
  await saveItems([{ id: 'ok', type: 'rect', box: { x: 1, y: 2, w: 30, h: 40 }, style: { color: '#f00', width: 3 } }, item]);
  const reply = await env.app.inject(`/api/docs/${DOC3}/export.pdf`);
  expect(reply.statusCode).toBe(422);
  const body = ApiErrorSchema.parse(reply.json());
  expect(body.error).toBe('unexportable_edit');
  expect(body.message).toContain(NAME);
  expect(body.message).toContain(`"${id}"`);
  expect(body.message).toContain(`"${type}"`);
  expect(rendered).toHaveLength(0);
  // The editor's rule is unchanged: the layer keeps the item it cannot draw.
  const layer = (await env.app.inject(`/api/docs/${DOC3}/edits/${NAME}`)).json() as { items: { id: string }[] };
  expect(layer.items.map((stored) => stored.id)).toEqual(['ok', id]);
});

it('passes a malformed blur that still has a usable box to the renderer (drawn solid)', async () => {
  const blur = { id: 'odd', type: 'blur', box: { x: 10, y: 10, w: 40, h: 30 }, mode: 'swirl' };
  await saveItems([blur]);
  const reply = await env.app.inject(`/api/docs/${DOC3}/export.pdf`);
  expect(reply.statusCode, reply.body).toBe(200);
  expect(rendered).toHaveLength(1);
  expect(rendered[0]!.images.find((image) => image.name === NAME)?.layer?.items).toEqual([blur]);
});
