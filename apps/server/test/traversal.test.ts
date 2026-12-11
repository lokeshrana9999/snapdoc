import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiErrorSchema } from '@snapdoc/contracts';
import { DOC3, TINY_PNG, makeEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
let docSecret: string;
let dataSecret: string;

beforeEach(async () => {
  env = await makeEnv();
  // Real, valid images placed where a traversal would land: next to document.md and in the data root.
  docSecret = path.join(env.dataDir, 'docs', DOC3, 'secret.png');
  dataSecret = path.join(env.dataDir, 'secret.png');
  writeFileSync(docSecret, TINY_PNG);
  writeFileSync(dataSecret, TINY_PNG);
});
afterEach(async () => {
  await env.close();
});

// Names the image regex must reject: always an exact 400, never a read.
const REJECTED = [
  '..%2fsecret.png',
  '..%5csecret.png',
  '%2e%2e%2fsecret.png',
  '%2e%2e%5csecret.png',
  '..%2f..%2fsecret.png',
  '..%2f..%2f..%2fapp.db',
  '..%2f..%2f..%2fsecret.png',
  '..%2fdocument.md',
  '.hidden.png',
  'a..b.png',
  'C%3a%5csecret.png',
  'sub%2fsecret.png',
];

describe('image names', () => {
  it('the planted secrets really are valid images', () => {
    expect(readFileSync(docSecret).equals(TINY_PNG)).toBe(true);
    expect(existsSync(dataSecret)).toBe(true);
  });

  it.each(REJECTED)('GET image %s is a 400 ApiError and never serves a file', async (name) => {
    const res = await env.app.inject(`/api/docs/${DOC3}/images/${name}`);
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toContain('application/json');
    expect(ApiErrorSchema.parse(res.json()).error).toBe('invalid_image_name');
  });

  it.each(REJECTED)('edit routes reject %s with 400', async (name) => {
    for (const method of ['GET', 'PUT', 'DELETE'] as const) {
      const res = await env.app.inject({ method, url: `/api/docs/${DOC3}/edits/${name}`, payload: method === 'PUT' ? {} : undefined });
      expect(res.statusCode, method).toBe(400);
    }
  });

  it('a bare ".." segment is collapsed by URL parsing before routing: 400 or 404, never a file', async () => {
    for (const url of [`/api/docs/${DOC3}/images/..`, `/api/docs/${DOC3}/images/%2e%2e`, `/api/docs/${DOC3}/edits/..`]) {
      const res = await env.app.inject(url);
      expect([400, 404], url).toContain(res.statusCode);
      expect(res.headers['content-type']).toContain('application/json');
    }
  });

  it('a valid-looking name for a file that exists only outside images/ is a 404', async () => {
    // secret.png is a legal name and exists in docs/<id>/, but not in images/.
    const res = await env.app.inject(`/api/docs/${DOC3}/images/secret.png`);
    expect(res.statusCode).toBe(404);
  });
});

describe('doc ids', () => {
  const BAD = ['..%2f..%2f', '..%2f..%2fetc', '..%5c..%5c', 'UPPER', 'a_b', 'x'.repeat(65), '.hidden', '-lead'];

  it.each(BAD)('doc id %s is a 400 on every route', async (id) => {
    const secretBody = TINY_PNG;
    const calls: [string, string, unknown?, Record<string, string>?][] = [
      ['GET', `/api/docs/${id}`],
      ['PUT', `/api/docs/${id}`, { markdown: 'x' }, { 'if-match': '"1"' }],
      ['GET', `/api/docs/${id}/images`],
      ['POST', `/api/docs/${id}/images`, secretBody, { 'content-type': 'image/png' }],
      ['GET', `/api/docs/${id}/images/secret.png`],
      ['GET', `/api/docs/${id}/edits/secret.png`],
      ['PUT', `/api/docs/${id}/edits/secret.png`, {}],
      ['DELETE', `/api/docs/${id}/edits/secret.png`],
    ];
    for (const [method, url, payload, headers] of calls) {
      const res = await env.app.inject({ method: method as 'GET', url, payload: payload as object, headers });
      expect(res.statusCode, `${method} ${url}`).toBe(400);
      expect(ApiErrorSchema.parse(res.json()).error).toBe('invalid_doc_id');
    }
    expect(existsSync(path.join(env.dataDir, '..', 'evil'))).toBe(false);
  });
});
