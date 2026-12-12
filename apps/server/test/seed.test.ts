import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { DocSummary } from '@snapdoc/contracts';
import { DOC1, DOC2, DOC3, SEED_DIR, hashTree, makeEnv, sha, type TestEnv } from './helpers.js';

let env: TestEnv;
let sampleHashesBefore: Record<string, string>;

beforeAll(() => {
  sampleHashesBefore = hashTree(SEED_DIR);
});

afterEach(async () => {
  await env.close();
  // Samples must never change, whatever a test did.
  expect(hashTree(SEED_DIR)).toEqual(sampleHashesBefore);
});

describe('seed', () => {
  it('copies every sample byte for byte and inserts rev 1 rows', async () => {
    env = await makeEnv();
    expect(hashTree(path.join(env.dataDir, 'docs'))).toEqual(sampleHashesBefore);
    const res = await env.app.inject('/api/docs');
    const docs = res.json<DocSummary[]>();
    expect(docs.map((d) => d.id)).toEqual([DOC1, DOC2, DOC3]);
    expect(docs.every((d) => d.rev === 1)).toBe(true);
    expect(docs[0]?.title).toBe('Setting Up SAML 2.0 SSO & Role Permissions');
  });

  it('is idempotent: a second boot changes nothing', async () => {
    env = await makeEnv();
    const before = (await env.app.inject('/api/docs')).json<DocSummary[]>();
    const filesBefore = hashTree(path.join(env.dataDir, 'docs'));
    const rowsBefore = env.query('SELECT * FROM docs ORDER BY id');
    const versionsBefore = env.query('SELECT * FROM versions');

    await env.reboot();
    await env.reboot();

    expect((await env.app.inject('/api/docs')).json<DocSummary[]>()).toEqual(before);
    expect(hashTree(path.join(env.dataDir, 'docs'))).toEqual(filesBefore);
    expect(env.query('SELECT * FROM docs ORDER BY id')).toEqual(rowsBefore);
    expect(env.query('SELECT * FROM versions')).toEqual(versionsBefore);
  });

  it('does not overwrite a saved doc when the app boots again', async () => {
    env = await makeEnv();
    const put = await env.app.inject({
      method: 'PUT',
      url: `/api/docs/${DOC1}`,
      headers: { 'if-match': '"1"' },
      payload: { markdown: '# Mine\n' },
    });
    expect(put.statusCode).toBe(200);
    await env.reboot();
    expect(readFileSync(env.docFile(DOC1), 'utf8')).toBe('# Mine\n');
    const doc = (await env.app.inject(`/api/docs/${DOC1}`)).json<DocSummary>();
    expect(doc).toMatchObject({ rev: 2, title: 'Mine' });
  });

  it('picks up a hand edit as rev + 1 instead of overwriting it', async () => {
    env = await makeEnv();
    writeFileSync(env.docFile(DOC2), '# Edited by hand\n\ntext\n');
    await env.reboot();
    const doc = (await env.app.inject(`/api/docs/${DOC2}`)).json<DocSummary & { markdown: string }>();
    expect(doc.rev).toBe(2);
    expect(doc.title).toBe('Edited by hand');
    expect(doc.markdown).toBe('# Edited by hand\n\ntext\n');
    expect(readFileSync(env.docFile(DOC2), 'utf8')).toBe('# Edited by hand\n\ntext\n');
    const versions = env.query<{ kind: string; md_sha: string }>("SELECT kind, md_sha FROM versions WHERE doc_id = ? AND label = 'edited on disk'", DOC2);
    expect(versions).toEqual([{ kind: 'import', md_sha: sha('# Edited by hand\n\ntext\n') }]);
  });

  it('picks up a hand edit made while the server runs on the next read', async () => {
    env = await makeEnv();
    writeFileSync(env.docFile(DOC3), '# Live edit\n');
    const doc = (await env.app.inject(`/api/docs/${DOC3}`)).json<DocSummary>();
    expect(doc.rev).toBe(2);
    // A client still on rev 1 is now stale.
    const put = await env.app.inject({
      method: 'PUT',
      url: `/api/docs/${DOC3}`,
      headers: { 'if-match': '"1"' },
      payload: { markdown: '# Client\n' },
    });
    expect(put.statusCode).toBe(409);
  });
});
