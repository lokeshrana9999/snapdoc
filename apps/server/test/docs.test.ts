import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ApiErrorSchema,
  DocDetailSchema,
  DocSummarySchema,
  HealthSchema,
  SaveConflictSchema,
  SaveDocResponseSchema,
} from '@snapdoc/contracts';
import { DOC1, DOC2, ifMatch, makeEnv, mtimeMs, sha, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeEach(async () => {
  env = await makeEnv();
});
afterEach(async () => {
  await env.close();
});

const put = (id: string, markdown: string, headers: Record<string, string>) =>
  env.app.inject({ method: 'PUT', url: `/api/docs/${id}`, headers, payload: { markdown } });

it('creates a blank guide and restores its saved title and text from trash', async () => {
  const doc = DocDetailSchema.parse((await env.app.inject({method: 'POST', url: '/api/docs'})).json());
  expect(doc.markdown).toBe('');
  const url = '/api/docs/' + doc.id;
  const markdown = '# Practice\n\nKeep this.\n';
  expect((await put(doc.id, markdown, ifMatch(doc.rev))).statusCode).toBe(200);
  expect((await env.app.inject({method:'PUT', url:url + '/trash'})).statusCode).toBe(200);
  expect((await env.app.inject('/api/docs')).body).not.toContain(doc.id);
  expect((await env.app.inject('/api/docs?trash=1')).json()).toMatchObject([{id:doc.id,title:'Practice'}]);
  await env.app.inject({method:'DELETE', url:url + '/trash'});
  expect((await env.app.inject('/api/docs')).body).toContain(doc.id);
  expect((await env.app.inject(url)).json().markdown).toBe(markdown);
});

describe('read', () => {
  it('health reports the doc count', async () => {
    const res = await env.app.inject('/api/health');
    expect(res.statusCode).toBe(200);
    expect(HealthSchema.parse(res.json())).toMatchObject({ ok: true, docs: 3 });
  });

  it('lists documents and returns one with an ETag', async () => {
    const list = await env.app.inject('/api/docs');
    expect(DocSummarySchema.array().parse(list.json())).toHaveLength(3);

    const res = await env.app.inject(`/api/docs/${DOC1}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers.etag).toBe('"1"');
    const doc = DocDetailSchema.parse(res.json());
    expect(doc.markdown).toBe(readFileSync(env.docFile(DOC1), 'utf8'));

    const cached = await env.app.inject({ url: `/api/docs/${DOC1}`, headers: { 'if-none-match': '"1"' } });
    expect(cached.statusCode).toBe(304);
  });

  it('404s an unknown document with the ApiError shape', async () => {
    const res = await env.app.inject('/api/docs/nope');
    expect(res.statusCode).toBe(404);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('not_found');
  });
});

describe('save', () => {
  it('requires If-Match (428)', async () => {
    const before = readFileSync(env.docFile(DOC1));
    const res = await put(DOC1, '# x\n', {});
    expect(res.statusCode).toBe(428);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('precondition_required');
    expect(readFileSync(env.docFile(DOC1)).equals(before)).toBe(true);
  });

  it('rejects a malformed If-Match and a malformed body (400)', async () => {
    expect((await put(DOC1, '# x', { 'if-match': 'abc' })).statusCode).toBe(400);
    const bad = await env.app.inject({
      method: 'PUT',
      url: `/api/docs/${DOC1}`,
      headers: ifMatch(1),
      payload: { markdown: 42 },
    });
    expect(bad.statusCode).toBe(400);
    expect(ApiErrorSchema.safeParse(bad.json()).success).toBe(true);
  });

  it('equal bytes: written false, no rev bump, no file write', async () => {
    const file = env.docFile(DOC1);
    const markdown = readFileSync(file, 'utf8');
    const mtime = mtimeMs(file);
    const res = await put(DOC1, markdown, ifMatch(1));
    expect(res.statusCode).toBe(200);
    expect(SaveDocResponseSchema.parse(res.json())).toMatchObject({ rev: 1, written: false });
    expect(mtimeMs(file)).toBe(mtime);
    const doc = DocSummarySchema.parse((await env.app.inject(`/api/docs/${DOC1}`)).json());
    expect(doc.rev).toBe(1);
  });

  it('writes exactly the bytes received, bumps rev, re-derives the title', async () => {
    const markdown = '```\n# not a title\n```\r\n\r\n# Real  Title \r\n\r\n- a\r\n- b   \n\n\n\ttail without newline';
    const res = await put(DOC2, markdown, ifMatch(1));
    expect(res.statusCode).toBe(200);
    expect(res.headers.etag).toBe('"2"');
    expect(SaveDocResponseSchema.parse(res.json())).toMatchObject({ rev: 2, written: true });
    expect(readFileSync(env.docFile(DOC2)).equals(Buffer.from(markdown, 'utf8'))).toBe(true);
    const doc = DocSummarySchema.parse((await env.app.inject(`/api/docs/${DOC2}`)).json());
    expect(doc).toMatchObject({ rev: 2, title: 'Real  Title' });
    const rows = env.query<{ md_sha: string }>('SELECT md_sha FROM docs WHERE id = ?', DOC2);
    expect(rows[0]?.md_sha).toBe(sha(markdown));
  });

  it('keeps non-ASCII text intact', async () => {
    const markdown = '# Zürich — 日本語 \u{1F600}\n';
    await put(DOC1, markdown, ifMatch(1));
    expect(readFileSync(env.docFile(DOC1), 'utf8')).toBe(markdown);
  });

  it('a stale If-Match returns 409 and stores the rejected text as a conflict version', async () => {
    const first = await put(DOC1, '# Server side\n', ifMatch(1));
    expect(first.statusCode).toBe(200);

    const stale = await put(DOC1, '# Client side\n', ifMatch(1));
    expect(stale.statusCode).toBe(409);
    const conflict = SaveConflictSchema.parse(stale.json());
    expect(conflict.current).toMatchObject({ id: DOC1, rev: 2, markdown: '# Server side\n' });

    // The file is untouched; the rejected text is in the versions table and the blob store.
    expect(readFileSync(env.docFile(DOC1), 'utf8')).toBe('# Server side\n');
    const versions = env.query<{ id: string; kind: string; md_sha: string; doc_id: string }>(
      "SELECT id, kind, md_sha, doc_id FROM versions WHERE kind = 'conflict'",
    );
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({
      id: conflict.conflictVersionId,
      kind: 'conflict',
      doc_id: DOC1,
      md_sha: sha('# Client side\n'),
    });
    const blob = env.query<{ content: string }>('SELECT content FROM blobs WHERE sha = ?', sha('# Client side\n'));
    expect(blob[0]?.content).toBe('# Client side\n');
  });

  it('a revision from the future is stale too', async () => {
    expect((await put(DOC1, '# x\n', ifMatch(9))).statusCode).toBe(409);
  });

  it('accepts weak and unquoted If-Match forms', async () => {
    expect((await put(DOC1, '# a\n', { 'if-match': 'W/"1"' })).statusCode).toBe(200);
    expect((await put(DOC1, '# b\n', { 'if-match': '2' })).statusCode).toBe(200);
  });
});

describe('path safety', () => {
  it.each(['..', '%2e%2e', '..%2f..%2fetc', 'UPPER', 'a_b', 'x'.repeat(65), '.hidden'])(
    'rejects doc id %s without touching the disk',
    async (id) => {
      for (const method of ['GET', 'PUT'] as const) {
        const res = await env.app.inject({
          method,
          url: `/api/docs/${id}`,
          headers: ifMatch(1),
          payload: method === 'PUT' ? { markdown: 'x' } : undefined,
        });
        expect([400, 404]).toContain(res.statusCode);
        expect(ApiErrorSchema.safeParse(res.json()).success).toBe(true);
      }
    },
  );
});
