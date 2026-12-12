/**
 * Export versions: commitExportVersion, exportCacheKey, versionRenderInput, requestExport.
 * Runs the real services over real SQLite and a real (temp) data dir with the seeded samples;
 * no Fastify app and no renderer.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FsDocFiles } from '../src/adapters/fs-doc-files.js';
import { FsImageFiles } from '../src/adapters/fs-image-files.js';
import { SqliteRepo } from '../src/adapters/sqlite-repo.js';
import { SqliteVersionStore } from '../src/adapters/sqlite-version-store.js';
import { cryptoIds } from '../src/adapters/system.js';
import { verifiedBytes, type Clock, type Deps } from '../src/ports.js';
import { getDoc, saveDoc } from '../src/services/docs.js';
import { deleteEdit, saveEdit } from '../src/services/edits.js';
import { DomainError } from '../src/services/errors.js';
import {
  commitExportVersion, exportCacheKey, RENDER_OPTIONS, requestExport, versionRenderInput,
} from '../src/services/export.js';
import { openDb } from '../src/store/db.js';
import { FakeJobQueue } from './fakes/index.js';
import { DOC3, SEED_DIR, TINY_PNG, sampleImage, sha } from './helpers.js';

const NAME = 'billing-redaction-screen.png';
const OTHER = 'payment-state-diagram.png';
const ALL_IMAGES = ['billing-redaction-screen.png', 'checkout-fullpage-tall.png', 'payment-state-diagram.png'];

let dir: string;
let db: Database.Database;
let deps: Deps;
let tick: number;

/** A clock that moves one minute per read, so every timestamp in a test is distinct and predictable. */
const clock: Clock = { now: () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)) };

beforeEach(() => {
  tick = 0;
  dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-version-'));
  const docsDir = path.join(dir, 'docs');
  db = openDb(path.join(dir, 'app.db'));
  const docs = new FsDocFiles(docsDir);
  docs.seedFrom(SEED_DIR);
  deps = { repo: new SqliteRepo(db), versions: new SqliteVersionStore(db), docs, images: new FsImageFiles(docsDir), clock, ids: cryptoIds };
});

afterEach(() => {
  // beforeEach may have failed before db (or even dir) was set: do not mask its error.
  db?.close();
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const imageFile = (name: string): string => path.join(dir, 'docs', DOC3, 'images', name);

function original(name: string): { sha256: string; width: number; height: number } {
  const found = deps.images.find(DOC3, name);
  if (!found) throw new Error(`sample image ${name} missing`);
  return { sha256: found.info.sha256, width: found.info.width, height: found.info.height };
}

const rect = (id: string) => ({ id, type: 'rect', box: { x: 1, y: 2, w: 30, h: 40 }, style: { color: '#f00', width: 3 } });

function layerOf(name: string, items: object[]): object {
  return { schema: 1, source: original(name), crop: null, items };
}

function saveMarkdown(markdown: string): void {
  const result = saveDoc(deps, { id: DOC3, baseRev: getDoc(deps, DOC3).rev, markdown });
  expect(result.kind).toBe('saved');
}

const exportVersionCount = (): number => deps.versions.count(DOC3, 'export');

describe('commitExportVersion', () => {
  it('creates an export version on the first call and reuses it while nothing changed', () => {
    const first = commitExportVersion(deps, DOC3);
    expect(first.created).toBe(true);
    const second = commitExportVersion(deps, DOC3);
    expect(second).toEqual({ versionId: first.versionId, manifestSha: first.manifestSha, created: false });
    expect(exportVersionCount()).toBe(1);
    const row = deps.versions.get(first.versionId);
    expect(row).toMatchObject({ doc_id: DOC3, kind: 'export', manifest_sha: first.manifestSha });
    expect(row?.md_sha).toBe(sha(getDoc(deps, DOC3).markdown));
  });

  it('records every referenced image, sorted by name, with no edit layer yet', () => {
    const { versionId } = commitExportVersion(deps, DOC3);
    const entries = JSON.parse(deps.versions.get(versionId)!.edits_json!) as { name: string; sha256: string; layerSha: string | null }[];
    expect(entries.map((e) => e.name)).toEqual(ALL_IMAGES);
    expect(entries.every((e) => e.layerSha === null)).toBe(true);
    expect(entries.find((e) => e.name === NAME)?.sha256).toBe(sha(sampleImage(DOC3, NAME)));
  });

  it('stores the markdown it exported so it can be read back later', () => {
    const { versionId } = commitExportVersion(deps, DOC3);
    const mdSha = deps.versions.get(versionId)!.md_sha!;
    expect(deps.repo.getBlob(mdSha)).toBe(getDoc(deps, DOC3).markdown);
  });

  it('creates a new version after the markdown is saved', () => {
    const first = commitExportVersion(deps, DOC3);
    saveMarkdown(`${getDoc(deps, DOC3).markdown}\n\nOne more paragraph.\n`);
    const second = commitExportVersion(deps, DOC3);
    expect(second.created).toBe(true);
    expect(second.versionId).not.toBe(first.versionId);
    expect(second.manifestSha).not.toBe(first.manifestSha);
    expect(exportVersionCount()).toBe(2);
    // And that new content is stable too.
    expect(commitExportVersion(deps, DOC3)).toMatchObject({ versionId: second.versionId, created: false });
  });

  it('picks up a markdown file edited on disk outside the app', () => {
    const first = commitExportVersion(deps, DOC3);
    const edited = `${getDoc(deps, DOC3).markdown}\nHand edit.\n`;
    deps.docs.writeMarkdown(DOC3, Buffer.from(edited, 'utf8'));
    const second = commitExportVersion(deps, DOC3);
    expect(second.versionId).not.toBe(first.versionId);
    expect(versionRenderInput(deps, second.versionId).markdown).toBe(edited);
  });

  it('creates a new version after an image edit, with a different manifest', () => {
    const first = commitExportVersion(deps, DOC3);
    const { layerSha } = saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('a')]));
    const second = commitExportVersion(deps, DOC3);
    expect(second.created).toBe(true);
    expect(second.versionId).not.toBe(first.versionId);
    expect(second.manifestSha).not.toBe(first.manifestSha);
    const entries = JSON.parse(deps.versions.get(second.versionId)!.edits_json!) as { name: string; layerSha: string | null }[];
    expect(entries.find((e) => e.name === NAME)?.layerSha).toBe(layerSha);
    expect(entries.filter((e) => e.name !== NAME).every((e) => e.layerSha === null)).toBe(true);
  });

  it('saving an identical edit again keeps the version; a different edit makes a new one', () => {
    saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('a')]));
    const first = commitExportVersion(deps, DOC3);
    saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('a')]));
    expect(commitExportVersion(deps, DOC3)).toMatchObject({ versionId: first.versionId, created: false });
    saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('a'), rect('b')]));
    const third = commitExportVersion(deps, DOC3);
    expect(third.created).toBe(true);
    expect(third.manifestSha).not.toBe(first.manifestSha);
  });

  it('returns to the earlier version when an edit is removed again', () => {
    const plain = commitExportVersion(deps, DOC3);
    saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('a')]));
    const edited = commitExportVersion(deps, DOC3);
    deleteEdit(deps, DOC3, NAME);
    const back = commitExportVersion(deps, DOC3);
    expect(edited.versionId).not.toBe(plain.versionId);
    expect(back).toMatchObject({ versionId: plain.versionId, manifestSha: plain.manifestSha, created: false });
  });

  it('lists only the images the document still references', () => {
    const first = commitExportVersion(deps, DOC3);
    saveMarkdown(getDoc(deps, DOC3).markdown.replace(/!\[[^\]]*\]\(\.\/images\/payment-state-diagram\.png\)/, 'No diagram here.'));
    const second = commitExportVersion(deps, DOC3);
    const entries = JSON.parse(deps.versions.get(second.versionId)!.edits_json!) as { name: string }[];
    expect(entries.map((e) => e.name)).toEqual(ALL_IMAGES.filter((n) => n !== OTHER));
    expect(second.manifestSha).not.toBe(first.manifestSha);
  });

  it('exports a document without images with an empty image list', () => {
    saveMarkdown('# Plain\n\nNo pictures.\n');
    const { versionId } = commitExportVersion(deps, DOC3);
    expect(JSON.parse(deps.versions.get(versionId)!.edits_json!)).toEqual([]);
    expect(versionRenderInput(deps, versionId).images).toEqual([]);
  });

  it('throws DomainError not_found for an unknown document', () => {
    expect(() => commitExportVersion(deps, 'no-such-doc')).toThrowError(DomainError);
    try {
      commitExportVersion(deps, 'no-such-doc');
    } catch (error) {
      expect(error).toMatchObject({ code: 'not_found' });
    }
  });

  it('refuses an image that is referenced but missing, as not_found', () => {
    rmSync(imageFile(OTHER));
    let caught: unknown;
    try {
      commitExportVersion(deps, DOC3);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'not_found' });
    expect((caught as Error).message).toContain(OTHER);
    expect(exportVersionCount()).toBe(0);
  });

  describe('unexportable edits', () => {
    it.each([
      ['an unknown item type', { id: 'future-1', type: 'hologram', beam: { angle: 3 } }, 'future-1', 'hologram'],
      ['a blur without a box', { id: 'no-box', type: 'blur', mode: 'mosaic', block: 20 }, 'no-box', 'blur'],
      ['a blur with a zero-size box', { id: 'flat', type: 'blur', box: { x: 1, y: 1, w: 0, h: 10 }, mode: 'solid' }, 'flat', 'blur'],
    ])('rejects %s with DomainError unexportable_edit and commits nothing', (_label, item, id, type) => {
      saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('ok'), item]));
      let caught: unknown;
      try {
        commitExportVersion(deps, DOC3);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(DomainError);
      expect(caught).toMatchObject({ code: 'unexportable_edit' });
      const message = (caught as Error).message;
      expect(message).toContain(NAME);
      expect(message).toContain(`"${id}"`);
      expect(message).toContain(`"${type}"`);
      expect(exportVersionCount()).toBe(0);
    });

    it('is exportable again once the offending item is removed', () => {
      saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('ok'), { id: 'x', type: 'hologram' }]));
      expect(() => commitExportVersion(deps, DOC3)).toThrowError(/cannot export/);
      saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('ok')]));
      expect(commitExportVersion(deps, DOC3).created).toBe(true);
    });

    it('rejects an edit layer whose original changed afterwards with source_mismatch', () => {
      saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('a')]));
      writeFileSync(imageFile(NAME), TINY_PNG);
      let caught: unknown;
      try {
        commitExportVersion(deps, DOC3);
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ code: 'source_mismatch' });
      expect(exportVersionCount()).toBe(0);
    });
  });
});

describe('exportCacheKey', () => {
  const manifest = sha('manifest-1');

  it('is stable for equal inputs and a sha256 hex string', () => {
    const key = exportCacheKey(manifest, 'chromium-1');
    expect(key).toBe(exportCacheKey(manifest, 'chromium-1'));
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });

  it('defaults to the standard render options', () => {
    expect(exportCacheKey(manifest, 'v1')).toBe(exportCacheKey(manifest, 'v1', { ...RENDER_OPTIONS }));
  });

  it('differs by renderer version', () => {
    expect(exportCacheKey(manifest, 'v1')).not.toBe(exportCacheKey(manifest, 'v2'));
  });

  it('differs by options', () => {
    const other = { pageSize: 'Letter' } as unknown as typeof RENDER_OPTIONS;
    expect(exportCacheKey(manifest, 'v1')).not.toBe(exportCacheKey(manifest, 'v1', other));
  });

  it('differs by manifest', () => {
    expect(exportCacheKey(manifest, 'v1')).not.toBe(exportCacheKey(sha('manifest-2'), 'v1'));
  });

  it('follows the committed content: same content same key, edited content a new key', () => {
    const a = commitExportVersion(deps, DOC3);
    const again = commitExportVersion(deps, DOC3);
    expect(exportCacheKey(a.manifestSha, 'fake-1')).toBe(exportCacheKey(again.manifestSha, 'fake-1'));
    saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('a')]));
    const b = commitExportVersion(deps, DOC3);
    expect(exportCacheKey(b.manifestSha, 'fake-1')).not.toBe(exportCacheKey(a.manifestSha, 'fake-1'));
  });
});

describe('versionRenderInput', () => {
  it('rebuilds the markdown, document id, options, timestamp and images of the version', () => {
    const { versionId } = commitExportVersion(deps, DOC3);
    const version = deps.versions.get(versionId)!;
    const input = versionRenderInput(deps, versionId);
    expect(input.docId).toBe(DOC3);
    expect(input.markdown).toBe(getDoc(deps, DOC3).markdown);
    expect(input.options).toEqual(RENDER_OPTIONS);
    expect(input.createdAt).toBe(version.created_at);
    expect(input.images.map((i) => i.name)).toEqual(ALL_IMAGES);
    for (const image of input.images) {
      expect(image).toMatchObject({ mime: 'image/png', layer: null });
      expect(image.width).toBeGreaterThan(0);
      expect(image.height).toBeGreaterThan(0);
    }
  });

  it('pins the timestamp to the version, not to the time of the render or of a repeated commit', () => {
    const first = commitExportVersion(deps, DOC3);
    const createdAt = deps.versions.get(first.versionId)!.created_at;
    const again = commitExportVersion(deps, DOC3);
    expect(again.versionId).toBe(first.versionId);
    expect(versionRenderInput(deps, again.versionId).createdAt).toBe(createdAt);
    // The doc row's updated_at is a different, earlier or later, moment.
    expect(createdAt).not.toBe(getDoc(deps, DOC3).updatedAt);
  });

  it('serves the committed markdown after the document was edited (export while editing)', () => {
    const committed = getDoc(deps, DOC3).markdown;
    const { versionId } = commitExportVersion(deps, DOC3);
    saveMarkdown(`${committed}\n\nA later edit that the export must not contain.\n`);
    expect(getDoc(deps, DOC3).markdown).not.toBe(committed);
    expect(versionRenderInput(deps, versionId).markdown).toBe(committed);
  });

  it('includes the edit layer for edited images only, as it was when committed', async () => {
    const first = layerOf(NAME, [rect('a')]);
    saveEdit(deps, DOC3, NAME, first);
    const { versionId } = commitExportVersion(deps, DOC3);
    // A later edit must not leak into the committed version.
    saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('a'), rect('later')]));
    saveEdit(deps, DOC3, OTHER, layerOf(OTHER, [rect('other')]));
    const input = versionRenderInput(deps, versionId);
    const edited = input.images.find((i) => i.name === NAME)!;
    expect(edited.layer).toMatchObject({ schema: 1, crop: null, source: original(NAME) });
    expect(edited.layer?.items.map((item) => item.id)).toEqual(['a']);
    expect(input.images.filter((i) => i.name !== NAME).map((i) => i.layer)).toEqual([null, null]);
    // bytes() serves the original file bytes.
    const bytes = await edited.bytes();
    expect(sha(bytes)).toBe(edited.sha256);
    expect(bytes.equals(sampleImage(DOC3, NAME))).toBe(true);
  });

  it('keeps working when an image is edited after commit, but the original is untouched', () => {
    const { versionId } = commitExportVersion(deps, DOC3);
    saveEdit(deps, DOC3, NAME, layerOf(NAME, [rect('late')]));
    expect(versionRenderInput(deps, versionId).images.find((i) => i.name === NAME)?.layer).toBeNull();
  });

  it('throws a readable error when an original changed after the export was requested', () => {
    const { versionId } = commitExportVersion(deps, DOC3);
    writeFileSync(imageFile(NAME), TINY_PNG);
    expect(() => versionRenderInput(deps, versionId)).toThrowError(
      `Image "${NAME}" changed or was removed after the export was requested`,
    );
  });

  it('throws the same readable error when an original was removed', () => {
    const { versionId } = commitExportVersion(deps, DOC3);
    rmSync(imageFile(OTHER));
    expect(() => versionRenderInput(deps, versionId)).toThrowError(
      `Image "${OTHER}" changed or was removed after the export was requested`,
    );
  });

  it('bytes() reads the current file; verifiedBytes rejects if it changed between building the input and reading it', async () => {
    const { versionId } = commitExportVersion(deps, DOC3);
    const input = versionRenderInput(deps, versionId);
    writeFileSync(imageFile(NAME), TINY_PNG);
    const image = input.images.find((i) => i.name === NAME)!;
    // bytes() no longer hashes: it serves whatever is on disk now.
    expect((await image.bytes()).equals(TINY_PNG)).toBe(true);
    await expect(verifiedBytes(image)).rejects.toThrowError(`Image "${NAME}" changed during export`);
    // The untouched images still verify.
    const untouched = input.images.find((i) => i.name === OTHER)!;
    expect((await verifiedBytes(untouched)).equals(sampleImage(DOC3, OTHER))).toBe(true);
  });

  it('throws for an unknown version id', () => {
    expect(() => versionRenderInput(deps, 'no-such-version')).toThrowError(/no-such-version.*missing/);
  });

  it('throws for a version that is not an export version', () => {
    deps.versions.insert({
      id: 'auto-1', docId: DOC3, kind: 'auto', mdSha: sha('x'), createdAt: new Date(0).toISOString(),
    });
    expect(() => versionRenderInput(deps, 'auto-1')).toThrowError(/auto-1.*missing/);
  });
});

describe('requestExport', () => {
  it('commits a version and enqueues it under the cache key of that version and the renderer version', async () => {
    const queue = new FakeJobQueue();
    const base = { ...deps, queue, rendererVersion: 'fake-1' };
    const job = await requestExport(base, { docId: DOC3 });
    const committed = commitExportVersion(deps, DOC3);
    expect(committed.created).toBe(false);
    const meta = queue.enqueued[0]!.meta!;
    expect(meta).toMatchObject({ brand: 'snapdoc' });
    expect(queue.enqueued).toEqual([{
      docId: DOC3,
      versionId: committed.versionId,
      cacheKey: exportCacheKey(committed.manifestSha, 'fake-1', RENDER_OPTIONS, meta),
      force: false,
      meta,
    }]);
    expect(job.versionId).toBe(committed.versionId);
  });

  it('passes force through and reuses the version for identical content', async () => {
    const queue = new FakeJobQueue();
    const base = { ...deps, queue, rendererVersion: 'fake-1' };
    await requestExport(base, { docId: DOC3 });
    await requestExport(base, { docId: DOC3, force: true });
    expect(queue.enqueued).toHaveLength(2);
    expect(queue.enqueued[1]).toMatchObject({ force: true });
    expect(queue.enqueued[1]!.versionId).toBe(queue.enqueued[0]!.versionId);
    expect(queue.enqueued[1]!.cacheKey).toBe(queue.enqueued[0]!.cacheKey);
    expect(exportVersionCount()).toBe(1);
  });

  it('commits nothing and enqueues nothing for an unexportable edit', async () => {
    saveEdit(deps, DOC3, NAME, layerOf(NAME, [{ id: 'x', type: 'hologram' }]));
    const queue = new FakeJobQueue();
    await expect(requestExport({ ...deps, queue, rendererVersion: 'fake-1' }, { docId: DOC3 }))
      .rejects.toMatchObject({ code: 'unexportable_edit' });
    expect(queue.enqueued).toEqual([]);
    expect(exportVersionCount()).toBe(0);
  });
});
