import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiErrorSchema, ImageInfoSchema } from '@snapdoc/contracts';
import { DOC3, makeEnv, type TestEnv } from './helpers.js';

const NAME = 'billing-redaction-screen.png';
const URL = `/api/docs/${DOC3}/edits/${NAME}`;

let env: TestEnv;
let src: { sha256: string; width: number; height: number };
beforeEach(async () => {
  env = await makeEnv();
  const images = ImageInfoSchema.array().parse((await env.app.inject(`/api/docs/${DOC3}/images`)).json());
  const info = images.find((i) => i.name === NAME);
  if (!info) throw new Error('sample missing');
  src = { sha256: info.sha256, width: info.width, height: info.height };
});
afterEach(async () => {
  await env.close();
});

const put = (layer: object) => env.app.inject({ method: 'PUT', url: URL, payload: layer });
const base = () => ({ schema: 1, source: src, crop: null, items: [] });

describe('edit layer vs the original', () => {
  it('422 when source width or height differ from the original', async () => {
    for (const source of [{ ...src, width: src.width + 1 }, { ...src, height: src.height - 1 }]) {
      const res = await put({ ...base(), source });
      expect(res.statusCode).toBe(422);
      expect(ApiErrorSchema.parse(res.json()).error).toBe('source_mismatch');
    }
    expect(env.query('SELECT * FROM image_edits')).toHaveLength(0);
  });

  it('422 when the crop leaves the image', async () => {
    const crops = [
      { x: -1, y: 0, w: 10, h: 10 },
      { x: 0, y: -5, w: 10, h: 10 },
      { x: src.width - 9, y: 0, w: 10, h: 10 },
      { x: 0, y: src.height - 9, w: 10, h: 10 },
      { x: 0, y: 0, w: src.width + 1, h: 10 },
    ];
    for (const crop of crops) {
      const res = await put({ ...base(), crop });
      expect(res.statusCode, JSON.stringify(crop)).toBe(422);
      expect(ApiErrorSchema.parse(res.json()).error).toBe('crop_out_of_bounds');
    }
    expect(env.query('SELECT * FROM image_edits')).toHaveLength(0);
  });

  it('accepts a crop that exactly fills the image, and the full image', async () => {
    expect((await put({ ...base(), crop: { x: 0, y: 0, w: src.width, h: src.height } })).statusCode).toBe(200);
    expect((await put({ ...base(), crop: { x: src.width - 10, y: src.height - 10, w: 10, h: 10 } })).statusCode).toBe(200);
    expect((await put(base())).statusCode).toBe(200);
  });
});
