import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiErrorSchema } from '@snapdoc/contracts';
import { makeEnv, type TestEnv } from './helpers.js';

let env: TestEnv | undefined;
let webDist: string | undefined;
afterEach(async () => {
  await env?.close();
  if (webDist) rmSync(webDist, { recursive: true, force: true });
  env = undefined;
  webDist = undefined;
});

describe('web app serving', () => {
  it('serves index.html, assets, and falls back to index.html for non-API GETs', async () => {
    webDist = mkdtempSync(path.join(tmpdir(), 'snapdoc-web-'));
    mkdirSync(path.join(webDist, 'assets'));
    writeFileSync(path.join(webDist, 'index.html'), '<!doctype html><title>snapdoc</title>');
    writeFileSync(path.join(webDist, 'assets', 'app.js'), 'console.log(1)');
    env = await makeEnv({ webDist });

    const root = await env.app.inject('/');
    expect(root.statusCode).toBe(200);
    expect(root.body).toContain('<title>snapdoc</title>');
    expect((await env.app.inject('/assets/app.js')).body).toBe('console.log(1)');
    const deep = await env.app.inject('/doc/03-checkout-visual-audit');
    expect(deep.statusCode).toBe(200);
    expect(deep.body).toContain('<title>snapdoc</title>');

    // The API still answers, and unknown API paths stay JSON 404s, never the SPA.
    expect((await env.app.inject('/api/health')).statusCode).toBe(200);
    const unknown = await env.app.inject('/api/nope');
    expect(unknown.statusCode).toBe(404);
    expect(ApiErrorSchema.parse(unknown.json()).error).toBe('not_found');
    expect((await env.app.inject({ method: 'POST', url: '/somewhere' })).statusCode).toBe(404);
  });

  it('works without a web build: JSON 404 for everything that is not the API', async () => {
    env = await makeEnv({ webDist: path.join(tmpdir(), 'snapdoc-no-such-dist') });
    const res = await env.app.inject('/');
    expect(res.statusCode).toBe(404);
    expect(ApiErrorSchema.safeParse(res.json()).success).toBe(true);
    expect((await env.app.inject('/api/health')).statusCode).toBe(200);
  });
});
