/** HTTP layer of version history: status codes, bodies (parsed with the shared contracts), idle auto-versions. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CreateVersionResponseSchema, RestoreResponseSchema, VersionDetailSchema, VersionSummarySchema, api,
} from '@snapdoc/contracts';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import { ManualTimers } from './fakes/index.js';
import { DOC1, DOC3, SEED_DIR, ifMatch } from './helpers.js';

let dir: string;
let app: FastifyInstance;
let timers: ManualTimers;

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-history-http-'));
  timers = new ManualTimers();
  app = buildApp({ dataDir: dir, seedDir: SEED_DIR, logger: false, timers, versionIdleMs: 1234 });
  await app.ready();
});

afterEach(async () => {
  await app?.close();
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const list = async (id = DOC1) => z.array(VersionSummarySchema).parse((await app.inject(api.versions(id))).json());
const put = (markdown: string, rev: number) =>
  app.inject({ method: 'PUT', url: api.doc(DOC1), headers: ifMatch(rev), payload: { markdown } });

describe('version routes', () => {
  it('lists the import version of a seeded document', async () => {
    const res = await app.inject(api.versions(DOC3));
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(z.array(VersionSummarySchema).parse(res.json())).toMatchObject([{ kind: 'import', docId: DOC3 }]);
  });

  it('creates a manual version (201), then answers 200 created=false for the same content', async () => {
    expect((await put('# Changed\n', 1)).statusCode).toBe(200);
    const first = await app.inject({ method: 'POST', url: api.versions(DOC1), payload: { kind: 'manual', label: '  Draft 1 ' } });
    expect(first.statusCode).toBe(201);
    expect(CreateVersionResponseSchema.parse(first.json())).toMatchObject({ created: true, version: { label: 'Draft 1' } });
    const again = await app.inject({ method: 'POST', url: api.versions(DOC1), payload: { kind: 'manual' } });
    expect(again.statusCode).toBe(200);
    expect(CreateVersionResponseSchema.parse(again.json()).created).toBe(false);
  });

  it('rejects bad bodies and ids, and unknown docs', async () => {
    expect((await app.inject({ method: 'POST', url: api.versions(DOC1), payload: { kind: 'export' } })).json()).toMatchObject({ error: 'invalid_body' });
    expect((await app.inject(api.version(DOC1, 'not a uuid!'))).statusCode).toBe(400);
    expect((await app.inject(api.version(DOC1, '00000000-0000-0000-0000-000000000000'))).statusCode).toBe(404);
    expect((await app.inject(api.versions('no-such-doc'))).statusCode).toBe(404);
  });

  it('shows a version with its diff, and restores it; the undo version restores the later text', async () => {
    const [imported] = await list();
    const original = (await app.inject(api.doc(DOC1))).json<{ markdown: string }>().markdown;
    expect((await put('# Later\n', 1)).statusCode).toBe(200);

    const detail = VersionDetailSchema.parse((await app.inject(api.version(DOC1, imported!.id))).json());
    expect(detail.markdown).toBe(original);
    expect(detail.diff.lines).toContainEqual({ op: 'del', text: '# Later' });

    const res = await app.inject({ method: 'POST', url: api.restoreVersion(DOC1, imported!.id) });
    expect(res.statusCode).toBe(200);
    const restored = RestoreResponseSchema.parse(res.json());
    expect(restored).toMatchObject({ changed: true, rev: 3, markdown: original });
    // The editor's next save must use the new rev: rev 2 is now a conflict.
    expect((await put('# stale\n', 2)).statusCode).toBe(409);

    const undo = RestoreResponseSchema.parse((await app.inject({ method: 'POST', url: api.restoreVersion(DOC1, restored.undoVersionId) })).json());
    expect(undo).toMatchObject({ changed: true, rev: 4, markdown: '# Later\n' });
  });

  it('takes an idle auto-version after a save once the timer fires', async () => {
    expect((await put('# Idle\n', 1)).statusCode).toBe(200);
    expect([...timers.due.values()].map((t) => t.ms)).toEqual([1234]);
    expect((await list()).map((v) => v.kind)).toEqual(['import']);
    timers.fireAll();
    expect(await list()).toMatchObject([{ kind: 'auto', label: 'idle' }, { kind: 'import' }]);
    // Quiet again with nothing new: the next idle checkpoint dedupes to the same version.
    timers.fireAll();
    expect(await list()).toHaveLength(2);
  });

  it('takes waiting idle versions when the server shuts down', async () => {
    expect((await put('# Closing\n', 1)).statusCode).toBe(200);
    await app.close();
    app = buildApp({ dataDir: dir, seedDir: SEED_DIR, logger: false, timers: new ManualTimers() });
    await app.ready();
    expect((await list())[0]).toMatchObject({ kind: 'auto', label: 'idle' });
  });
});
