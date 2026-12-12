/**
 * Version history use cases against the real SQLite adapters and a seeded docs folder:
 * import/auto/manual/export versions, dedupe by manifest sha, the preview diff, and restore
 * (one transaction, undoable).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FsDocFiles } from '../src/adapters/fs-doc-files.js';
import { FsImageFiles } from '../src/adapters/fs-image-files.js';
import { SqliteRepo } from '../src/adapters/sqlite-repo.js';
import { SqliteVersionStore } from '../src/adapters/sqlite-version-store.js';
import { cryptoIds } from '../src/adapters/system.js';
import type { Clock, Deps } from '../src/ports.js';
import { getDoc, saveDoc } from '../src/services/docs.js';
import { saveEdit, deleteEdit } from '../src/services/edits.js';
import { DomainError } from '../src/services/errors.js';
import { commitExportVersion } from '../src/services/export.js';
import { createVersion, getVersionDetail, listVersions, restoreVersion } from '../src/services/versions.js';
import { openDb } from '../src/store/db.js';
import { DOC1, DOC3, SEED_DIR, TINY_PNG, sha } from './helpers.js';

const NAME = 'billing-redaction-screen.png';
const ALL_IMAGES = ['billing-redaction-screen.png', 'checkout-fullpage-tall.png', 'payment-state-diagram.png'];

let dir: string;
let db: Database.Database;
let deps: Deps;
let tick: number;
const clock: Clock = { now: () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)) };

beforeEach(() => {
  tick = 0;
  dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-history-'));
  const docsDir = path.join(dir, 'docs');
  db = openDb(path.join(dir, 'app.db'));
  const docs = new FsDocFiles(docsDir);
  docs.seedFrom(SEED_DIR);
  deps = { repo: new SqliteRepo(db), versions: new SqliteVersionStore(db), docs, images: new FsImageFiles(docsDir), clock, ids: cryptoIds };
});

afterEach(() => {
  db?.close();
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const docFile = (id: string) => path.join(dir, 'docs', id, 'document.md');

function original(name: string) {
  const found = deps.images.find(DOC3, name)!;
  return { sha256: found.info.sha256, width: found.info.width, height: found.info.height };
}
const blur = (id: string) => ({ id, type: 'blur', box: { x: 10, y: 10, w: 80, h: 40 }, style: { mode: 'mosaic', block: 12 } });
const layerWith = (items: object[]) => ({ schema: 1, source: original(NAME), crop: null, items });

function save(id: string, markdown: string): void {
  const result = saveDoc(deps, { id, baseRev: getDoc(deps, id).rev, markdown });
  expect(result.kind).toBe('saved');
}

const count = (id = DOC3) => listVersions(deps, id).length;

describe('version timeline', () => {
  it('records the document as imported on first load, with its image manifest', () => {
    const versions = listVersions(deps, DOC3);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ kind: 'import', label: 'imported', hasImages: true, parentId: null });
    expect(versions[0]!.stats).toMatchObject({ images: ALL_IMAGES.length, editedImages: 0 });
    expect(versions[0]!.stats!.words).toBeGreaterThan(20);
    const row = deps.versions.get(versions[0]!.id)!;
    expect((JSON.parse(row.edits_json!) as { name: string }[]).map((e) => e.name)).toEqual(ALL_IMAGES);
  });

  it('dedupes manual and auto versions against the newest version by manifest sha', () => {
    expect(createVersion(deps, DOC3, { kind: 'manual' }).created).toBe(false); // same as the import
    save(DOC3, `${getDoc(deps, DOC3).markdown}\nmore\n`);
    const manual = createVersion(deps, DOC3, { kind: 'manual', label: 'Before review' });
    expect(manual).toMatchObject({ created: true, version: { kind: 'manual', label: 'Before review' } });
    expect(createVersion(deps, DOC3, { kind: 'auto' })).toEqual({ created: false, version: manual.version });
    // An image edit alone is a new state.
    saveEdit(deps, DOC3, NAME, layerWith([blur('b1')]));
    const auto = createVersion(deps, DOC3, { kind: 'auto' });
    expect(auto.created).toBe(true);
    expect(auto.version.manifestSha).not.toBe(manual.version.manifestSha);
    expect(auto.version.stats).toMatchObject({ editedImages: 1 });
    expect(listVersions(deps, DOC3).map((v) => v.kind)).toEqual(['auto', 'manual', 'import']);
  });

  it('uses one manifest scheme: an export of the same state has the same manifest sha', () => {
    saveEdit(deps, DOC3, NAME, layerWith([blur('b1')]));
    const auto = createVersion(deps, DOC3, { kind: 'auto' });
    const exported = commitExportVersion(deps, DOC3);
    expect(exported.manifestSha).toBe(auto.version.manifestSha);
    expect(listVersions(deps, DOC3)[0]).toMatchObject({ kind: 'export', hasImages: true, manifestSha: auto.version.manifestSha });
  });
});

describe('version detail', () => {
  it('diffs the current document against the version and summarises image edits', () => {
    const imported = listVersions(deps, DOC3)[0]!;
    const before = getDoc(deps, DOC3).markdown;
    save(DOC3, `${before}A line added later\n`);
    saveEdit(deps, DOC3, NAME, layerWith([blur('b1'), blur('b2')]));
    const detail = getVersionDetail(deps, DOC3, imported.id);
    expect(detail.markdown).toBe(before);
    expect(detail.diff).toMatchObject({ added: 0, removed: 1, truncated: false });
    expect(detail.diff.lines.filter((l) => l.op === 'del')).toEqual([{ op: 'del', text: 'A line added later' }]);
    expect(detail.imageChanges).toEqual([
      { name: NAME, before: { blur: 2 }, after: {}, added: 0, removed: 2, changed: 0, cropChanged: false },
    ]);
    const image = detail.images!.find((i) => i.name === NAME)!;
    expect(image).toMatchObject({ layer: null, layerSha: null, originalMatches: true, sha256: original(NAME).sha256 });
  });

  it('returns the layer of each image as the version saw it', () => {
    saveEdit(deps, DOC3, NAME, layerWith([blur('b1')]));
    const { version } = createVersion(deps, DOC3, { kind: 'manual' });
    deleteEdit(deps, DOC3, NAME);
    const detail = getVersionDetail(deps, DOC3, version.id);
    expect(detail.images!.find((i) => i.name === NAME)!.layer?.items).toEqual([blur('b1')]);
    expect(detail.imageChanges[0]).toMatchObject({ name: NAME, added: 1, after: { blur: 1 } });
  });

  it('treats a version of another document, or an unknown id, as not found', () => {
    const other = listVersions(deps, DOC1)[0]!;
    expect(() => getVersionDetail(deps, DOC3, other.id)).toThrow(DomainError);
    expect(() => restoreVersion(deps, DOC3, other.id)).toThrow(/No version/);
    expect(() => getVersionDetail(deps, DOC3, '00000000-0000-0000-0000-000000000000')).toThrow(DomainError);
  });
});

describe('restore', () => {
  it('brings back text and blur together, and restoring undoVersionId returns to the later state', () => {
    const base = getDoc(deps, DOC3).markdown;
    save(DOC3, `${base}\nALPHA marker\n`);
    saveEdit(deps, DOC3, NAME, layerWith([blur('b1')]));
    const blurSha = deps.repo.getEdit(DOC3, NAME)!.layer_sha;
    const earlier = createVersion(deps, DOC3, { kind: 'manual' }).version;

    save(DOC3, `${base}\nBETA marker\n`);
    deleteEdit(deps, DOC3, NAME);
    const revBefore = getDoc(deps, DOC3).rev;

    const restored = restoreVersion(deps, DOC3, earlier.id);
    expect(restored).toMatchObject({ changed: true, rev: revBefore + 1, markdown: `${base}\nALPHA marker\n` });
    expect(restored.images).toEqual([{ name: NAME, layer: expect.objectContaining({ items: [blur('b1')] }) }]);
    expect(readFileSync(docFile(DOC3), 'utf8')).toBe(`${base}\nALPHA marker\n`);
    expect(deps.repo.getEdit(DOC3, NAME)?.layer_sha).toBe(blurSha);
    expect(getDoc(deps, DOC3)).toMatchObject({ rev: revBefore + 1, markdown: `${base}\nALPHA marker\n` });
    expect(restored.version).toMatchObject({ kind: 'restore', parentId: earlier.id, manifestSha: earlier.manifestSha });
    const undo = deps.versions.get(restored.undoVersionId)!;
    expect(undo).toMatchObject({ kind: 'auto', label: 'before restore' });

    const undone = restoreVersion(deps, DOC3, restored.undoVersionId);
    expect(undone).toMatchObject({ changed: true, markdown: `${base}\nBETA marker\n` });
    expect(undone.images).toEqual([{ name: NAME, layer: null }]);
    expect(readFileSync(docFile(DOC3), 'utf8')).toBe(`${base}\nBETA marker\n`);
    expect(deps.repo.getEdit(DOC3, NAME)).toBeUndefined();
    // ...and that undo can itself be undone.
    const redo = restoreVersion(deps, DOC3, undone.undoVersionId);
    expect(redo.markdown).toBe(`${base}\nALPHA marker\n`);
    expect(deps.repo.getEdit(DOC3, NAME)?.layer_sha).toBe(blurSha);
  });

  it('changes nothing (and records nothing) when the document already matches', () => {
    const latest = listVersions(deps, DOC3)[0]!;
    const before = count();
    const rev = getDoc(deps, DOC3).rev;
    const result = restoreVersion(deps, DOC3, latest.id);
    expect(result).toMatchObject({ changed: false, version: null, rev, undoVersionId: latest.id, images: [] });
    expect(count()).toBe(before);
  });

  it('restores an image-only change without bumping the text revision', () => {
    const plain = listVersions(deps, DOC3)[0]!;
    saveEdit(deps, DOC3, NAME, layerWith([blur('b1')]));
    const rev = getDoc(deps, DOC3).rev;
    const result = restoreVersion(deps, DOC3, plain.id);
    expect(result).toMatchObject({ changed: true, rev, images: [{ name: NAME, layer: null }] });
    expect(deps.repo.getEdit(DOC3, NAME)).toBeUndefined();
  });

  it('restores the text of a text-only (rejected save) version and keeps current edits', () => {
    const rev = getDoc(deps, DOC3).rev;
    save(DOC3, '# Saved\n');
    const conflict = saveDoc(deps, { id: DOC3, baseRev: rev, markdown: '# Rejected text\n' });
    expect(conflict.kind).toBe('conflict');
    saveEdit(deps, DOC3, NAME, layerWith([blur('b1')]));
    const row = listVersions(deps, DOC3).find((v) => v.kind === 'conflict')!;
    expect(row.hasImages).toBe(false);
    const layerSha = deps.repo.getEdit(DOC3, NAME)!.layer_sha;
    expect(restoreVersion(deps, DOC3, row.id)).toMatchObject({ changed: true, markdown: '# Rejected text\n', images: [] });
    expect(deps.repo.getEdit(DOC3, NAME)?.layer_sha).toBe(layerSha);
  });

  it('rolls back every row when the file write fails', () => {
    const plain = listVersions(deps, DOC3)[0]!;
    save(DOC3, '# Later\n');
    saveEdit(deps, DOC3, NAME, layerWith([blur('b1')]));
    const layerSha = deps.repo.getEdit(DOC3, NAME)!.layer_sha;
    const rev = getDoc(deps, DOC3).rev;
    const versionsBefore = count();
    const failing: Deps = {
      ...deps,
      docs: Object.assign(Object.create(deps.docs) as typeof deps.docs, {
        writeMarkdown: () => {
          throw new Error('disk full');
        },
      }),
    };
    expect(() => restoreVersion(failing, DOC3, plain.id)).toThrow('disk full');
    expect(getDoc(deps, DOC3)).toMatchObject({ rev, markdown: '# Later\n' });
    expect(deps.repo.getEdit(DOC3, NAME)?.layer_sha).toBe(layerSha);
    expect(count()).toBe(versionsBefore); // not even the "before restore" version stays
  });

  it('leaves an image alone when its original changed since the version', () => {
    const plain = listVersions(deps, DOC3)[0]!;
    // A layer drawn on the new pixels, then the version from before is restored.
    writeFileSync(path.join(dir, 'docs', DOC3, 'images', NAME), TINY_PNG);
    const now = original(NAME);
    expect(now.sha256).toBe(sha(TINY_PNG));
    saveEdit(deps, DOC3, NAME, { schema: 1, source: now, crop: null, items: [] });
    const layerSha = deps.repo.getEdit(DOC3, NAME)!.layer_sha;
    restoreVersion(deps, DOC3, plain.id);
    expect(deps.repo.getEdit(DOC3, NAME)?.layer_sha).toBe(layerSha);
    const detail = getVersionDetail(deps, DOC3, plain.id);
    expect(detail.images!.find((i) => i.name === NAME)!.originalMatches).toBe(false);
    expect(detail.imageChanges).toEqual([]); // the preview lists only what restore would apply
  });

  it('records nothing for an older version that already matches the document', () => {
    const plain = listVersions(deps, DOC3)[0]!;
    const base = getDoc(deps, DOC3).markdown;
    save(DOC3, '# Later\n');
    createVersion(deps, DOC3, { kind: 'manual' });
    save(DOC3, base); // back to the imported text by hand; the import is no longer the newest version
    const before = count();
    const result = restoreVersion(deps, DOC3, plain.id);
    expect(result).toMatchObject({ changed: false, version: null, undoVersionId: plain.id });
    expect(count()).toBe(before);
  });

  it('undo puts back the layer of an image the current text no longer shows', () => {
    const base = getDoc(deps, DOC3).markdown;
    saveEdit(deps, DOC3, NAME, layerWith([blur('b1')]));
    const earlier = createVersion(deps, DOC3, { kind: 'manual' }).version;
    // Later: the image is dropped from the text, but its (different) layer stays in the db.
    const without = base.split('\n').filter((line) => !line.includes(NAME)).join('\n');
    expect(without).not.toBe(base);
    save(DOC3, without);
    saveEdit(deps, DOC3, NAME, layerWith([blur('b2')]));
    const laterSha = deps.repo.getEdit(DOC3, NAME)!.layer_sha;

    const restored = restoreVersion(deps, DOC3, earlier.id);
    expect(deps.repo.getEdit(DOC3, NAME)?.layer_sha).not.toBe(laterSha);
    const undone = restoreVersion(deps, DOC3, restored.undoVersionId);
    expect(undone.markdown).toBe(without);
    expect(deps.repo.getEdit(DOC3, NAME)?.layer_sha).toBe(laterSha);
  });

  it('dedupes against the newest snapshot even when a rejected save came after it', () => {
    const rev = getDoc(deps, DOC3).rev;
    save(DOC3, '# Saved\n');
    const manual = createVersion(deps, DOC3, { kind: 'manual' });
    expect(manual.created).toBe(true);
    expect(saveDoc(deps, { id: DOC3, baseRev: rev, markdown: '# Rejected\n' }).kind).toBe('conflict');
    expect(listVersions(deps, DOC3)[0]!.kind).toBe('conflict');
    expect(createVersion(deps, DOC3, { kind: 'auto' })).toEqual({ created: false, version: manual.version });
  });

  it('writes back the exact bytes of a file that was not valid UTF-8', () => {
    const latin1 = Buffer.concat([Buffer.from('# Caf'), Buffer.from([0xe9]), Buffer.from('\n\ntext\n')]);
    writeFileSync(docFile(DOC1), latin1); // before the first load: this is what gets imported
    const imported = listVersions(deps, DOC1)[0]!;
    expect(imported.kind).toBe('import');
    save(DOC1, '# Cafe\n\nrewritten\n');
    const result = restoreVersion(deps, DOC1, imported.id);
    expect(result.changed).toBe(true);
    expect(readFileSync(docFile(DOC1)).equals(latin1)).toBe(true);
  });
});
