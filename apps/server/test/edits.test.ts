import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiErrorSchema, EditLayerSchema, ImageInfoSchema, SaveEditResponseSchema } from '@snapdoc/contracts';
import { DOC3, makeEnv, sampleImage, sha, type TestEnv } from './helpers.js';

const NAME = 'billing-redaction-screen.png';
const URL = `/api/docs/${DOC3}/edits/${NAME}`;

let env: TestEnv;
let original: { sha256: string; width: number; height: number };

beforeEach(async () => {
  env = await makeEnv();
  const images = ImageInfoSchema.array().parse((await env.app.inject(`/api/docs/${DOC3}/images`)).json());
  const info = images.find((i) => i.name === NAME);
  if (!info) throw new Error('sample image missing');
  original = { sha256: info.sha256, width: info.width, height: info.height };
});
afterEach(async () => {
  await env.close();
});

const layer = (extra: Record<string, unknown> = {}) => ({
  schema: 1,
  source: original,
  crop: { x: 10, y: 20, w: 300, h: 200 },
  items: [
    { id: 'a', type: 'rect', box: { x: 1, y: 2, w: 30, h: 40 }, style: { color: '#f00', width: 3 } },
    { id: 'b', type: 'hologram', beam: { angle: 33.5, tags: ['x', { deep: [1, 2, 3] }] }, future: null },
    { id: 'c', type: 'blur', box: { x: 5, y: 5, w: 50, h: 50 }, mode: 'mosaic', block: 12 },
  ],
  ...extra,
});

const putLayer = (body: unknown) => env.app.inject({ method: 'PUT', url: URL, payload: body as object });

describe('edit layers', () => {
  it('404s when the image has no edits', async () => {
    const res = await env.app.inject(URL);
    expect(res.statusCode).toBe(404);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('not_found');
  });

  it('round trips a layer, keeping unknown item types, unknown fields and item order', async () => {
    const sent = layer({ futureTopLevel: { a: [1, 2], b: 'x' }, source: { ...original, extra: 'keep' } });
    const res = await putLayer(sent);
    expect(res.statusCode).toBe(200);
    const saved = SaveEditResponseSchema.parse(res.json());

    const got = await env.app.inject(URL);
    expect(got.statusCode).toBe(200);
    expect(got.headers['content-type']).toContain('application/json');
    expect(got.json()).toEqual(sent);
    EditLayerSchema.parse(got.json());
    expect(got.json<{ items: { id: string }[] }>().items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    // The stored blob is keyed by the sha of its own text.
    expect(sha(got.body)).toBe(saved.layerSha);
  });

  it('exposes the edit sha on ImageInfo and drops it on delete', async () => {
    const { layerSha } = SaveEditResponseSchema.parse((await putLayer(layer())).json());
    const edited = ImageInfoSchema.array().parse((await env.app.inject(`/api/docs/${DOC3}/images`)).json());
    expect(edited.find((i) => i.name === NAME)?.editSha).toBe(layerSha);
    expect(edited.filter((i) => i.editSha !== null)).toHaveLength(1);

    const del = await env.app.inject({ method: 'DELETE', url: URL });
    expect(del.statusCode).toBe(204);
    expect((await env.app.inject(URL)).statusCode).toBe(404);
    const after = ImageInfoSchema.array().parse((await env.app.inject(`/api/docs/${DOC3}/images`)).json());
    expect(after.every((i) => i.editSha === null)).toBe(true);
    expect((await env.app.inject({ method: 'DELETE', url: URL })).statusCode).toBe(204);
  });

  it('same content is stored once and keeps its timestamp; changed content gets a new sha', async () => {
    const a = SaveEditResponseSchema.parse((await putLayer(layer())).json());
    const b = SaveEditResponseSchema.parse((await putLayer(layer())).json());
    expect(b).toEqual(a);
    // Key order in the payload does not matter.
    const reordered = { items: layer().items, crop: layer().crop, source: original, schema: 1 };
    expect(SaveEditResponseSchema.parse((await putLayer(reordered)).json()).layerSha).toBe(a.layerSha);
    const c = SaveEditResponseSchema.parse((await putLayer(layer({ crop: null }))).json());
    expect(c.layerSha).not.toBe(a.layerSha);
    expect(env.query('SELECT sha FROM blobs WHERE kind = ?', 'layer')).toHaveLength(2);
    expect(env.query('SELECT * FROM image_edits')).toHaveLength(1);
  });

  it('422 when source.sha256 differs from the original, and nothing is stored', async () => {
    const res = await putLayer(layer({ source: { ...original, sha256: sha('other') } }));
    expect(res.statusCode).toBe(422);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('source_mismatch');
    expect(env.query('SELECT * FROM image_edits')).toHaveLength(0);
    expect(sha(sampleImage(DOC3, NAME))).toBe(original.sha256);
  });

  it('400 for an invalid envelope', async () => {
    for (const bad of [
      { ...layer(), schema: 2 },
      { ...layer(), items: [{ type: 'rect' }] },
      { ...layer(), crop: { x: 0, y: 0, w: 0, h: 5 } },
      { ...layer(), source: { sha256: 'xyz', width: 1, height: 1 } },
      'not an object',
    ]) {
      const res = await env.app.inject({ method: 'PUT', url: URL, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(bad) });
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(ApiErrorSchema.safeParse(res.json()).success).toBe(true);
    }
    expect(
      (await env.app.inject({ method: 'PUT', url: URL, headers: { 'content-type': 'application/json' }, payload: '{nope' })).statusCode,
    ).toBe(400);
  });

  it('404 for an unknown image or document, 400 for a bad name', async () => {
    expect((await env.app.inject({ method: 'PUT', url: `/api/docs/${DOC3}/edits/missing.png`, payload: layer() })).statusCode).toBe(404);
    expect((await env.app.inject({ method: 'PUT', url: `/api/docs/nope/edits/${NAME}`, payload: layer() })).statusCode).toBe(404);
    expect((await env.app.inject(`/api/docs/${DOC3}/edits/..%2fdocument.md`)).statusCode).toBe(400);
  });

  it('survives a restart', async () => {
    const sent = layer();
    await putLayer(sent);
    await env.reboot();
    expect((await env.app.inject(URL)).json()).toEqual(sent);
  });
});
