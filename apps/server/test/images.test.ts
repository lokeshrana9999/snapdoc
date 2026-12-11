import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiErrorSchema, ImageInfoSchema, MAX_IMAGE_BYTES } from '@snapdoc/contracts';
import { DOC2, DOC3, TINY_GIF, TINY_PNG, makeEnv, sampleImage, sha, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeEach(async () => {
  env = await makeEnv();
});
afterEach(async () => {
  await env.close();
});

const upload = (doc: string, body: Buffer, type: string) =>
  env.app.inject({ method: 'POST', url: `/api/docs/${doc}/images`, headers: { 'content-type': type }, payload: body });

describe('list', () => {
  it('lists the originals with size, sha and a null editSha', async () => {
    const res = await env.app.inject(`/api/docs/${DOC2}/images`);
    expect(res.statusCode).toBe(200);
    const images = ImageInfoSchema.array().parse(res.json());
    expect(images.map((i) => i.name)).toEqual([
      'delivery-logs-4k.png',
      'incident-alert-timeline.jpg',
      'retry-policy-editor.png',
      'webhook-architecture-flow.png',
    ]);
    const k4 = images[0];
    expect(k4).toMatchObject({ width: 3840, height: 2160, src: './images/delivery-logs-4k.png', editSha: null });
    expect(k4?.sha256).toBe(sha(sampleImage(DOC2, 'delivery-logs-4k.png')));
  });

  it('404s an unknown document', async () => {
    expect((await env.app.inject('/api/docs/nope/images')).statusCode).toBe(404);
  });
});

describe('upload', () => {
  it('stores under a content-addressed name, 201 then 200 on a repeat, never duplicating the file', async () => {
    const first = await upload(DOC3, TINY_PNG, 'image/png');
    expect(first.statusCode).toBe(201);
    const info = ImageInfoSchema.parse(first.json());
    expect(info).toMatchObject({ width: 1, height: 1, editSha: null });
    expect(info.name).toBe(`${sha(TINY_PNG).slice(0, 16)}.png`);
    expect(info.src).toBe(`./images/${info.name}`);

    const again = await upload(DOC3, TINY_PNG, 'image/png');
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(info);

    const dir = path.join(env.dataDir, 'docs', DOC3, 'images');
    expect(readdirSync(dir).filter((n) => n === info.name)).toHaveLength(1);
    expect(readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    expect(readFileSync(path.join(dir, info.name)).equals(TINY_PNG)).toBe(true);

    const listed = ImageInfoSchema.array().parse((await env.app.inject(`/api/docs/${DOC3}/images`)).json());
    expect(listed.filter((i) => i.name === info.name)).toHaveLength(1);
  });

  it('same bytes uploaded to two documents land in both', async () => {
    const a = await upload(DOC2, TINY_GIF, 'image/gif');
    const b = await upload(DOC3, TINY_GIF, 'image/gif');
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(a.json<{ name: string }>().name).toBe(b.json<{ name: string }>().name);
  });

  it('accepts a real JPEG and names it .jpg', async () => {
    const jpg = sampleImage(DOC2, 'incident-alert-timeline.jpg');
    const res = await upload(DOC3, jpg, 'image/jpeg');
    expect(res.statusCode).toBe(201);
    expect(res.json<{ name: string }>().name).toBe(`${sha(jpg).slice(0, 16)}.jpg`);
  });

  it('415 when the header disagrees with the bytes', async () => {
    const res = await upload(DOC3, TINY_GIF, 'image/png');
    expect(res.statusCode).toBe(415);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('media_type_mismatch');
  });

  it('415 for bytes that are not an image, even with an image header', async () => {
    const res = await upload(DOC3, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/png');
    expect(res.statusCode).toBe(415);
    expect((await upload(DOC3, Buffer.alloc(0), 'image/png')).statusCode).toBe(415);
    expect((await upload(DOC3, Buffer.from('GIF89 too short'), 'image/gif')).statusCode).toBe(415);
  });

  it('415 for content types outside the allow-list', async () => {
    expect((await upload(DOC3, TINY_PNG, 'application/octet-stream')).statusCode).toBe(415);
    const svg = await upload(DOC3, Buffer.from('<svg/>'), 'image/svg+xml');
    expect(svg.statusCode).toBe(415);
    expect(ApiErrorSchema.safeParse(svg.json()).success).toBe(true);
  });

  it('413 above MAX_IMAGE_BYTES', async () => {
    const big = Buffer.concat([TINY_PNG, Buffer.alloc(MAX_IMAGE_BYTES)]);
    const res = await upload(DOC3, big, 'image/png');
    expect(res.statusCode).toBe(413);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('payload_too_large');
  });

  it('404 for an unknown document', async () => {
    expect((await upload('nope', TINY_PNG, 'image/png')).statusCode).toBe(404);
  });
});

describe('download', () => {
  it('serves sample originals byte for byte with the right type and an sha ETag', async () => {
    const png = sampleImage(DOC2, 'delivery-logs-4k.png');
    const res = await env.app.inject(`/api/docs/${DOC2}/images/delivery-logs-4k.png`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers.etag).toBe(`"${sha(png)}"`);
    expect(res.headers['cache-control']).not.toContain('immutable');
    expect(res.rawPayload.equals(png)).toBe(true);

    const jpg = await env.app.inject(`/api/docs/${DOC2}/images/incident-alert-timeline.jpg`);
    expect(jpg.headers['content-type']).toBe('image/jpeg');

    const revalidated = await env.app.inject({
      url: `/api/docs/${DOC2}/images/delivery-logs-4k.png`,
      headers: { 'if-none-match': `"${sha(png)}"` },
    });
    expect(revalidated.statusCode).toBe(304);
  });

  it('serves uploaded (content-addressed) images as immutable', async () => {
    const info = (await upload(DOC3, TINY_PNG, 'image/png')).json<{ name: string }>();
    const res = await env.app.inject(`/api/docs/${DOC3}/images/${info.name}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers.etag).toBe(`"${sha(TINY_PNG)}"`);
  });

  it('404s a missing image and a name with an unsupported extension', async () => {
    expect((await env.app.inject(`/api/docs/${DOC3}/images/missing.png`)).statusCode).toBe(404);
    expect((await env.app.inject(`/api/docs/${DOC3}/images/document.md`)).statusCode).toBe(404);
  });
});

