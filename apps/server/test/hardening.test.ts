import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ApiErrorSchema,
  DocSummarySchema,
  ImageInfoSchema,
  SaveConflictSchema,
  SaveDocResponseSchema,
} from '@snapdoc/contracts';
import { buildApp } from '../src/app.js';
import { DOC1, DOC2, DOC3, SEED_DIR, TINY_GIF, TINY_PNG, hashTree, ifMatch, makeEnv, sampleImage, sha, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeEach(async () => {
  env = await makeEnv();
});
afterEach(async () => {
  await env.close();
});

const put = (id: string, markdown: string, headers: Record<string, string>) =>
  env.app.inject({ method: 'PUT', url: `/api/docs/${id}`, headers, payload: { markdown } });
const upload = (doc: string, body: Buffer, type: string) =>
  env.app.inject({ method: 'POST', url: `/api/docs/${doc}/images`, headers: { 'content-type': type }, payload: body });

describe('1. lost-response retry and conflict dedupe', () => {
  it('a stale If-Match with bytes equal to the current file is a 200 no-op without a conflict version', async () => {
    expect((await put(DOC1, '# Saved\n', ifMatch(1))).statusCode).toBe(200);
    // The client never saw that response and retries with its old rev.
    const retry = await put(DOC1, '# Saved\n', ifMatch(1));
    expect(retry.statusCode).toBe(200);
    expect(SaveDocResponseSchema.parse(retry.json())).toMatchObject({ rev: 2, written: false });
    expect(env.query('SELECT * FROM versions WHERE kind = ?', 'conflict')).toHaveLength(0);
    expect(DocSummarySchema.parse((await env.app.inject(`/api/docs/${DOC1}`)).json()).rev).toBe(2);
  });

  it('the same rejected text twice stores one conflict version and returns the same id', async () => {
    await put(DOC1, '# Server\n', ifMatch(1));
    const a = SaveConflictSchema.parse((await put(DOC1, '# Mine\n', ifMatch(1))).json());
    const b = SaveConflictSchema.parse((await put(DOC1, '# Mine\n', ifMatch(1))).json());
    expect(b.conflictVersionId).toBe(a.conflictVersionId);
    expect(env.query('SELECT * FROM versions WHERE kind = ?', 'conflict')).toHaveLength(1);
    const c = SaveConflictSchema.parse((await put(DOC1, '# Other\n', ifMatch(1))).json());
    expect(c.conflictVersionId).not.toBe(a.conflictVersionId);
    expect(env.query('SELECT * FROM versions WHERE kind = ?', 'conflict')).toHaveLength(2);
  });
});

describe('3. seeding is crash safe', () => {
  it('removes leftover .seeding-* folders on boot and leaves no temp folder after seeding', async () => {
    const stray = path.join(env.dataDir, 'docs', `.${DOC1}.seeding-abcd1234`);
    mkdirSync(path.join(stray, 'images'), { recursive: true });
    writeFileSync(path.join(stray, 'images', 'half.png'), 'partial');
    await env.reboot();
    expect(readdirSync(path.join(env.dataDir, 'docs')).sort()).toEqual([DOC1, DOC2, DOC3]);
  });

  it('a boot that finds no docs folder seeds all three through temp siblings', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-seed-'));
    try {
      const app = buildApp({ dataDir: dir, seedDir: SEED_DIR });
      await app.ready();
      expect(readdirSync(path.join(dir, 'docs')).sort()).toEqual([DOC1, DOC2, DOC3]);
      expect(hashTree(path.join(dir, 'docs'))).toEqual(hashTree(SEED_DIR));
      await app.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a docs folder without document.md is skipped from the list instead of 404ing forever', async () => {
    mkdirSync(path.join(env.dataDir, 'docs', 'broken-doc', 'images'), { recursive: true });
    await env.reboot();
    const list = DocSummarySchema.array().parse((await env.app.inject('/api/docs')).json());
    expect(list.map((d) => d.id)).toEqual([DOC1, DOC2, DOC3]);
    expect((await env.app.inject('/api/health')).json<{ docs: number }>().docs).toBe(3);
    expect((await env.app.inject('/api/docs/broken-doc')).statusCode).toBe(404);
    // A doc whose file disappears later also drops out of the list.
    rmSync(env.docFile(DOC2));
    const after = DocSummarySchema.array().parse((await env.app.inject('/api/docs')).json());
    expect(after.map((d) => d.id)).toEqual([DOC1, DOC3]);
  });
});

describe('4. the replaced text always survives', () => {
  it('stores the previous markdown as a blob in the same save', async () => {
    const original = readFileSync(env.docFile(DOC1));
    await put(DOC1, '# One\n', ifMatch(1));
    const blob = env.query<{ kind: string; content: string }>('SELECT kind, content FROM blobs WHERE sha = ?', sha(original));
    expect(blob).toEqual([{ kind: 'md', content: original.toString('utf8') }]);
    await put(DOC1, '# Two\n', ifMatch(2));
    expect(env.query('SELECT content FROM blobs WHERE sha = ?', sha('# One\n'))).toEqual([{ content: '# One\n' }]);
  });

  it('runs with synchronous = FULL', async () => {
    const { default: Database } = await import('better-sqlite3');
    const { openDb } = await import('../src/store/db.js');
    const dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-db-'));
    const db: InstanceType<typeof Database> = openDb(path.join(dir, 'x.db'));
    try {
      expect(db.pragma('synchronous', { simple: true })).toBe(2);
      expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('5. upload validation', () => {
  it('rejects truncated files of every type with 415', async () => {
    const jpg = sampleImage(DOC2, 'incident-alert-timeline.jpg');
    const cases: [Buffer, string][] = [
      [TINY_PNG.subarray(0, TINY_PNG.length - 3), 'image/png'],
      [TINY_GIF.subarray(0, TINY_GIF.length - 1), 'image/gif'],
      [jpg.subarray(0, jpg.length - 100), 'image/jpeg'],
    ];
    for (const [body, type] of cases) {
      const res = await upload(DOC3, body, type);
      expect(res.statusCode, type).toBe(415);
      expect(ApiErrorSchema.parse(res.json()).error).toBe('invalid_image');
    }
  });

  it('rejects images above 100 megapixels with 413', async () => {
    // Header-only PNG claiming 20000 x 20000 (400 MP) with a well-formed IHDR and IEND.
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
      Buffer.from('IHDR', 'latin1'),
      Buffer.from([0, 0, 0x4e, 0x20, 0, 0, 0x4e, 0x20, 8, 6, 0, 0, 0]),
      Buffer.alloc(4),
      Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]),
    ]);
    const res = await upload(DOC3, png, 'image/png');
    expect(res.statusCode).toBe(413);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('image_too_large');
    expect(readdirSync(path.join(env.dataDir, 'docs', DOC3, 'images'))).toHaveLength(3);
  });

  it('still accepts the largest sample (4K) and complete small images', async () => {
    expect((await upload(DOC3, sampleImage(DOC2, 'delivery-logs-4k.png'), 'image/png')).statusCode).toBe(201);
    expect((await upload(DOC3, TINY_GIF, 'image/gif')).statusCode).toBe(201);
  });
});

describe('6. non-UTF-8 documents', () => {
  const latin1 = Buffer.concat([Buffer.from('# Caf'), Buffer.from([0xe9]), Buffer.from('\n\ntext\n')]);

  it('saving the text the client received leaves the file bytes alone', async () => {
    writeFileSync(env.docFile(DOC1), latin1);
    const got = (await env.app.inject(`/api/docs/${DOC1}`)).json<{ rev: number; markdown: string }>();
    expect(got.markdown).toBe('# Caf�\n\ntext\n');
    const res = await put(DOC1, got.markdown, ifMatch(got.rev));
    expect(res.statusCode).toBe(200);
    expect(SaveDocResponseSchema.parse(res.json())).toMatchObject({ rev: got.rev, written: false });
    expect(readFileSync(env.docFile(DOC1)).equals(latin1)).toBe(true);
  });

  it('the first real edit keeps the raw original as a blob and an import version', async () => {
    writeFileSync(env.docFile(DOC1), latin1);
    const got = (await env.app.inject(`/api/docs/${DOC1}`)).json<{ rev: number }>();
    const res = await put(DOC1, '# Café fixed\n', ifMatch(got.rev));
    expect(res.statusCode).toBe(200);
    expect(readFileSync(env.docFile(DOC1), 'utf8')).toBe('# Café fixed\n');
    const raw = env.query<{ kind: string; content: string }>('SELECT kind, content FROM blobs WHERE sha = ?', sha(latin1));
    expect(raw).toHaveLength(1);
    expect(raw[0]?.kind).toBe('raw-b64');
    expect(Buffer.from(raw[0]?.content ?? '', 'base64').equals(latin1)).toBe(true);
    expect(
      env.query('SELECT id FROM versions WHERE doc_id = ? AND kind = ? AND md_sha = ?', DOC1, 'import', sha(latin1)),
    ).not.toHaveLength(0);
  });

  it('rejects markdown with unpaired surrogates (400) and writes nothing', async () => {
    const before = readFileSync(env.docFile(DOC1));
    const res = await env.app.inject({
      method: 'PUT',
      url: `/api/docs/${DOC1}`,
      headers: { ...ifMatch(1), 'content-type': 'application/json' },
      payload: '{"markdown":"# bad \\ud800 text"}',
    });
    expect(res.statusCode).toBe(400);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('invalid_body');
    expect(readFileSync(env.docFile(DOC1)).equals(before)).toBe(true);
    // A valid surrogate pair is fine.
    expect((await put(DOC1, '# ok \u{1F600}\n', ifMatch(1))).statusCode).toBe(200);
  });
});

describe('7. case aliasing', () => {
  it('an image name in the wrong case is a 404 everywhere and creates no edit row', async () => {
    const upper = 'BILLING-REDACTION-SCREEN.PNG';
    expect((await env.app.inject(`/api/docs/${DOC3}/images/${upper}`)).statusCode).toBe(404);
    const info = ImageInfoSchema.array()
      .parse((await env.app.inject(`/api/docs/${DOC3}/images`)).json())
      .find((i) => i.name === 'billing-redaction-screen.png');
    const layer = { schema: 1, source: { sha256: info?.sha256, width: info?.width, height: info?.height }, crop: null, items: [] };
    const res = await env.app.inject({ method: 'PUT', url: `/api/docs/${DOC3}/edits/${upper}`, payload: layer });
    expect(res.statusCode).toBe(404);
    expect(env.query('SELECT * FROM image_edits')).toHaveLength(0);
    // The exact spelling still works.
    const ok = await env.app.inject({ method: 'PUT', url: `/api/docs/${DOC3}/edits/billing-redaction-screen.png`, payload: layer });
    expect(ok.statusCode).toBe(200);
  });
});

describe('10. image headers', () => {
  it('sends X-Content-Type-Options: nosniff', async () => {
    const res = await env.app.inject(`/api/docs/${DOC3}/images/billing-redaction-screen.png`);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
