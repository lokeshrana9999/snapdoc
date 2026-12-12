/**
 * Screenshot swap (phase 7.5d Refresh) over HTTP against the real adapters: POST
 * /api/docs/:id/images/:name/replace rewrites the references, stores the new layer, bumps the rev
 * and records a version; the old original and its layer stay, so restore brings everything back.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  ReplaceImageResponseSchema, RestoreResponseSchema, SaveConflictSchema, VersionSummarySchema, api,
  type EditLayer, type ImageInfo,
} from '@snapdoc/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { rewriteReferences } from '../src/services/replace.js';
import { DOC1, DOC3, TINY_GIF, TINY_PNG, hashTree, ifMatch, makeEnv, sha, type TestEnv } from './helpers.js';

const OLD = 'billing-redaction-screen.png';
const OLD_SRC = `./images/${OLD}`;

let env: TestEnv;
beforeEach(async () => {
  env = await makeEnv();
});
afterEach(async () => {
  await env.close();
});

const replaceUrl = (doc: string, name: string) => `/api/docs/${doc}/images/${name}/replace`;
const post = (doc: string, name: string, payload: unknown) =>
  env.app.inject({ method: 'POST', url: replaceUrl(doc, name), payload: payload as object });

async function rev(doc = DOC3): Promise<number> {
  return (await env.app.inject(api.doc(doc))).json<{ rev: number }>().rev;
}

async function upload(doc: string, bytes: Buffer, mime: string): Promise<ImageInfo> {
  const res = await env.app.inject({ method: 'POST', url: api.images(doc), headers: { 'content-type': mime }, payload: bytes });
  expect([200, 201]).toContain(res.statusCode);
  return res.json<ImageInfo>();
}

const sourceOf = (info: { sha256: string; width: number; height: number }) => ({
  sha256: info.sha256, width: info.width, height: info.height,
});
const blur = (id: string) => ({ id, type: 'blur', box: { x: 0, y: 0, w: 1, h: 1 }, style: { mode: 'mosaic', block: 12 } });
const layerFor = (info: { sha256: string; width: number; height: number }, ids: string[]): EditLayer => ({
  schema: 1, source: sourceOf(info), crop: null, items: ids.map(blur) as EditLayer['items'],
});

async function infoOf(doc: string, name: string): Promise<ImageInfo> {
  const list = (await env.app.inject(api.images(doc))).json<ImageInfo[]>();
  return list.find((i) => i.name === name)!;
}

/** The old image with a saved layer of two marks, and the new image uploaded. */
async function arrange() {
  const old = await infoOf(DOC3, OLD);
  const oldLayer = { schema: 1, source: sourceOf(old), crop: null, items: [blur('a'), blur('b')] };
  expect((await env.app.inject({ method: 'PUT', url: api.edit(DOC3, OLD), payload: oldLayer })).statusCode).toBe(200);
  const next = await upload(DOC3, TINY_PNG, 'image/png');
  return { old, next, oldLayer };
}

const markdownOf = (doc = DOC3) => readFileSync(env.docFile(doc), 'utf8');
const imagesDir = (doc = DOC3) => path.join(env.dataDir, 'docs', doc, 'images');
const versionsOf = async (doc = DOC3) =>
  z.array(VersionSummarySchema).parse((await env.app.inject(api.versions(doc))).json());

describe('POST /api/docs/:id/images/:name/replace', () => {
  it('rewrites the reference, stores the layer for the new image and keeps the old original and layer', async () => {
    const { old, next, oldLayer } = await arrange();
    const before = markdownOf();
    const oldBytes = readFileSync(path.join(imagesDir(), OLD));
    const oldEdit = env.query<{ layer_sha: string }>('SELECT layer_sha FROM image_edits WHERE doc_id = ? AND image_name = ?', DOC3, OLD)[0]!;
    const revBefore = await rev();
    const layer = layerFor(next, ['n1', 'n2', 'n3']);

    const res = await post(DOC3, OLD, { to: next.name, layer, baseRev: revBefore });
    expect(res.statusCode).toBe(200);
    const body = ReplaceImageResponseSchema.parse(res.json());

    expect(body.rev).toBe(revBefore + 1);
    expect(res.headers.etag).toBe(`"${revBefore + 1}"`);
    expect(body.references).toBe(1);
    expect(body.markdown).toBe(before.replace(OLD_SRC, `./images/${next.name}`));
    expect(markdownOf()).toBe(body.markdown);
    expect(await rev()).toBe(revBefore + 1);

    // The new image has the stored layer (same canonical bytes as a normal edit PUT).
    const stored = (await env.app.inject(api.edit(DOC3, next.name))).json<EditLayer>();
    expect(stored.items).toHaveLength(3);
    expect((await infoOf(DOC3, next.name)).editSha).toBe(
      env.query<{ layer_sha: string }>('SELECT layer_sha FROM image_edits WHERE doc_id = ? AND image_name = ?', DOC3, next.name)[0]!.layer_sha,
    );

    // The swap version, with correct hashes and mark count.
    expect(body.version).toMatchObject({ kind: 'manual', label: 'Replaced screenshot' });
    expect(body.version.stats?.replace).toEqual({
      from: OLD, to: next.name, fromSha: old.sha256, toSha: next.sha256, edits: 3,
    });
    expect(body.replace).toEqual(body.version.stats?.replace);
    expect((await versionsOf())[0]!.id).toBe(body.version.id);
    expect(body.version.manifestSha).toBeTruthy();

    // The old original and its layer are untouched.
    expect(readFileSync(path.join(imagesDir(), OLD)).equals(oldBytes)).toBe(true);
    expect(sha(oldBytes)).toBe(old.sha256);
    expect(env.query<{ layer_sha: string }>('SELECT layer_sha FROM image_edits WHERE doc_id = ? AND image_name = ?', DOC3, OLD)[0]).toEqual(oldEdit);
    expect((await env.app.inject(api.edit(DOC3, OLD))).json()).toMatchObject({ items: oldLayer.items });
  });

  it('with a null layer, clears any layer the new image had', async () => {
    const next = await upload(DOC3, TINY_PNG, 'image/png');
    await env.app.inject({ method: 'PUT', url: api.edit(DOC3, next.name), payload: layerFor(next, ['x']) });
    const res = await post(DOC3, OLD, { to: next.name, layer: null, baseRev: await rev() });
    expect(res.statusCode).toBe(200);
    expect(ReplaceImageResponseSchema.parse(res.json()).replace.edits).toBe(0);
    expect((await env.app.inject(api.edit(DOC3, next.name))).statusCode).toBe(404);
  });

  it('restoring undoVersionId brings back the old reference and the old layer; restoring the swap brings back the new one', async () => {
    const { next, oldLayer } = await arrange();
    const markdown = markdownOf();
    // The new image already had a layer: undo must restore that exact state (none).
    const res = await post(DOC3, OLD, { to: next.name, layer: layerFor(next, ['n1', 'n2']), baseRev: await rev() });
    const swap = ReplaceImageResponseSchema.parse(res.json());

    const undone = RestoreResponseSchema.parse(
      (await env.app.inject({ method: 'POST', url: api.restoreVersion(DOC3, swap.undoVersionId) })).json(),
    );
    expect(undone).toMatchObject({ changed: true, markdown });
    expect(markdownOf()).toBe(markdown);
    expect(markdownOf()).toContain(OLD_SRC);
    expect((await env.app.inject(api.edit(DOC3, OLD))).json()).toMatchObject({ items: oldLayer.items });
    expect((await env.app.inject(api.edit(DOC3, next.name))).statusCode).toBe(404);

    const redone = RestoreResponseSchema.parse(
      (await env.app.inject({ method: 'POST', url: api.restoreVersion(DOC3, swap.version.id) })).json(),
    );
    expect(redone).toMatchObject({ changed: true, markdown: swap.markdown });
    expect(markdownOf()).toBe(swap.markdown);
    expect(markdownOf()).not.toContain(OLD_SRC);
    expect((await env.app.inject(api.edit(DOC3, next.name))).json<EditLayer>().items).toHaveLength(2);
    // The old image and its marks are still there for a later undo.
    expect((await env.app.inject(api.edit(DOC3, OLD))).json()).toMatchObject({ items: oldLayer.items });
  });

  it('answers 409 with the SaveConflict shape on a stale rev, and changes no file', async () => {
    const { next } = await arrange();
    const stale = await rev();
    await env.app.inject({ method: 'PUT', url: api.doc(DOC3), headers: ifMatch(stale), payload: { markdown: `${markdownOf()}\nlater\n` } });
    const files = { md: markdownOf(), images: hashTree(imagesDir()) };

    const res = await post(DOC3, OLD, { to: next.name, layer: null, baseRev: stale });
    expect(res.statusCode).toBe(409);
    const conflict = SaveConflictSchema.parse(res.json());
    expect(conflict.current.rev).toBe(stale + 1);
    expect(conflict.current.markdown).toBe(files.md);
    expect(res.headers.etag).toBe(`"${stale + 1}"`);
    expect(markdownOf()).toBe(files.md);
    expect(hashTree(imagesDir())).toEqual(files.images);
    expect(await rev()).toBe(stale + 1);
    expect(env.query('SELECT 1 FROM image_edits WHERE doc_id = ? AND image_name = ?', DOC3, next.name)).toHaveLength(0);
  });

  it('answers 422 when the layer does not describe the new image, and changes nothing', async () => {
    const { old, next } = await arrange();
    const files = { md: markdownOf(), images: hashTree(imagesDir()), rev: await rev() };
    const versions = (await versionsOf()).length;

    const wrongSha = { ...layerFor(next, ['n1']), source: sourceOf(old) };
    const wrongSize = { ...layerFor(next, ['n1']), source: { ...sourceOf(next), width: next.width + 1 } };
    const outOfBounds = { ...layerFor(next, ['n1']), crop: { x: 0, y: 0, w: next.width + 5, h: next.height } };
    for (const layer of [wrongSha, wrongSize]) {
      const res = await post(DOC3, OLD, { to: next.name, layer, baseRev: files.rev });
      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ error: 'source_mismatch' });
    }
    const crop = await post(DOC3, OLD, { to: next.name, layer: outOfBounds, baseRev: files.rev });
    expect(crop.statusCode).toBe(422);
    expect(crop.json()).toMatchObject({ error: 'crop_out_of_bounds' });

    expect(markdownOf()).toBe(files.md);
    expect(hashTree(imagesDir())).toEqual(files.images);
    expect(await rev()).toBe(files.rev);
    expect(await versionsOf()).toHaveLength(versions);
    expect(env.query('SELECT 1 FROM image_edits WHERE doc_id = ? AND image_name = ?', DOC3, next.name)).toHaveLength(0);
  });

  it('answers 422 when the markdown does not reference the image', async () => {
    const { next } = await arrange();
    // Reference the old image nowhere, then try to swap it.
    const stripped = markdownOf().replace(/!\[[^\n]*\]\(\.\/images\/billing-redaction-screen\.png\)\n?/, '');
    const saved = await env.app.inject({ method: 'PUT', url: api.doc(DOC3), headers: ifMatch(await rev()), payload: { markdown: stripped } });
    expect(saved.statusCode).toBe(200);
    const files = { md: markdownOf(), rev: await rev() };

    const res = await post(DOC3, OLD, { to: next.name, layer: null, baseRev: files.rev });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: 'not_referenced' });
    expect(markdownOf()).toBe(files.md);
    expect(await rev()).toBe(files.rev);
  });

  it('answers 404 for an unknown doc, an unknown image, and an unknown replacement', async () => {
    const next = await upload(DOC3, TINY_PNG, 'image/png');
    const base = await rev();
    expect((await post('no-such-doc', OLD, { to: next.name, layer: null, baseRev: 1 })).statusCode).toBe(404);
    expect((await post(DOC3, 'missing.png', { to: next.name, layer: null, baseRev: base })).statusCode).toBe(404);
    expect((await post(DOC3, OLD, { to: 'not-uploaded.png', layer: null, baseRev: base })).statusCode).toBe(404);
    expect((await post(DOC3, OLD, { to: sha('x') + '.png', layer: null, baseRev: base })).statusCode).toBe(404);
    expect(await rev()).toBe(base);
  });

  it('answers 400 for a bad body, and 400 when replacing an image with itself', async () => {
    const base = await rev();
    const next = await upload(DOC3, TINY_GIF, 'image/gif');
    for (const payload of [
      {}, { to: next.name }, { to: next.name, layer: null }, { to: '../x.png', layer: null, baseRev: base },
      { to: next.name, layer: { schema: 2 }, baseRev: base }, { to: next.name, layer: null, baseRev: -1 },
      { to: next.name, layer: null, baseRev: 1.5 }, [],
    ]) {
      const res = await post(DOC3, OLD, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_body' });
    }
    expect((await post(DOC3, 'bad name!', { to: next.name, layer: null, baseRev: base })).statusCode).toBe(400);
    expect((await post(DOC3, OLD, { to: OLD, layer: null, baseRev: base })).statusCode).toBe(400);
    expect(await rev()).toBe(base);
  });

  it('cancel: with no request nothing changes, and a rejected request leaves every file byte for byte', async () => {
    const { next } = await arrange();
    const snapshot = () => ({ md: readFileSync(env.docFile(DOC3)), images: hashTree(imagesDir()), docs: hashTree(path.join(env.dataDir, 'docs')) });
    const before = snapshot();
    const versions = (await versionsOf()).length;
    const stale = (await rev()) - 1;

    expect((await post(DOC3, OLD, { to: next.name, layer: layerFor(next, ['a']), baseRev: stale })).statusCode).toBe(409);
    expect((await post(DOC3, OLD, { to: next.name, layer: { schema: 1 }, baseRev: await rev() })).statusCode).toBe(400);
    expect((await post(DOC3, OLD, { to: 'nope.png', layer: null, baseRev: await rev() })).statusCode).toBe(404);

    const after = snapshot();
    expect(after.md.equals(before.md)).toBe(true);
    expect(after.images).toEqual(before.images);
    expect(after.docs).toEqual(before.docs);
    // Only the rejected-swap record of the 409 may be added to the history.
    expect((await versionsOf()).filter((v) => v.kind !== 'conflict')).toHaveLength(versions);
  });

  it('swaps a document that shares no state with another document', async () => {
    const next = await upload(DOC3, TINY_PNG, 'image/png');
    const other = await rev(DOC1);
    expect((await post(DOC3, OLD, { to: next.name, layer: null, baseRev: await rev() })).statusCode).toBe(200);
    expect(await rev(DOC1)).toBe(other);
  });
});

describe('rewriteReferences', () => {
  const to = 'b-new.png';
  const run = (md: string) => rewriteReferences(md, 'a.png', to);

  it('rewrites inline images, image-reference definitions and HTML img tags, and nothing else', () => {
    const md = [
      '# Doc',
      '',
      '![one](./images/a.png)',
      '',
      'Text ![two](<./images/a.png> "title") and [a link](./images/a.png).',
      '',
      '![three][ref]',
      '',
      '<img alt="x" src="./images/a.png">',
      '',
      '```',
      '![code](./images/a.png)',
      '```',
      '',
      '![other](./images/c.png)',
      '',
      '[ref]: ./images/a.png "t"',
      '',
    ].join('\n');
    const out = run(md);
    expect(out.references).toBe(4);
    expect(out.markdown).toBe(
      md
        .replace('![one](./images/a.png)', `![one](./images/${to})`)
        .replace('<./images/a.png> "title"', `<./images/${to}> "title"`)
        .replace('<img alt="x" src="./images/a.png">', `<img alt="x" src="./images/${to}">`)
        .replace('[ref]: ./images/a.png', `[ref]: ./images/${to}`),
    );
  });

  it('keeps CRLF line endings and a BOM exactly', () => {
    const md = '﻿# T\r\n\r\n![a](./images/a.png)\r\n\r\n![b](./images/a.png)\r\n';
    const out = run(md);
    expect(out.references).toBe(2);
    expect(out.markdown).toBe(md.replaceAll('./images/a.png', `./images/${to}`));
  });

  it('does not touch a longer name that starts with the same text, or a definition no image uses', () => {
    const md = '![x](./images/a.png.bak)\n\n![y](./images/aa.png)\n\n[l]: ./images/a.png\n\n[l]\n';
    expect(run(md)).toEqual({ markdown: md, references: 0 });
  });
});
