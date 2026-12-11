/**
 * One contract suite for the ExportFiles port, run against the in-memory fake and the file system
 * adapter. The queue tests use the fake, so the two must agree (key shape, overwrite, races).
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FsExportFiles } from '../src/adapters/fs-export-files.js';
import type { ExportFiles } from '../src/ports.js';
import { keyFor, MemoryExportFiles } from './fakes/index.js';

interface Harness {
  files: ExportFiles;
  /** Names left in the backing directory (undefined for the fake). */
  leftovers?: () => string[];
  close: () => void;
}

const removeDir = (dir: string): void => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

const factories: Array<{ name: string; make: () => Harness }> = [
  { name: 'MemoryExportFiles', make: () => ({ files: new MemoryExportFiles(), close: () => undefined }) },
  {
    name: 'FsExportFiles',
    make: () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-pdfs-'));
      // A directory that does not exist yet: write has to create it.
      const target = path.join(dir, 'exports');
      return {
        files: new FsExportFiles(target),
        leftovers: () => readdirSync(target),
        close: () => removeDir(dir),
      };
    },
  },
];

const bytes = (text: string): Buffer => Buffer.from(`%PDF-1.7 ${text}`);

describe.each(factories)('ExportFiles contract: $name', ({ make }) => {
  let h: Harness;
  let files: ExportFiles;
  beforeEach(() => {
    h = make();
    files = h.files;
  });
  afterEach(() => {
    h.close();
  });

  it('reports a missing key as absent', async () => {
    const key = keyFor('missing');
    expect(await files.has(key)).toBe(false);
    expect(await files.read(key)).toBeUndefined();
  });

  it('reads back exactly the bytes that were written', async () => {
    const key = keyFor('a');
    const data = Buffer.from([0, 1, 2, 250, 251, 252, 255, 10, 13]);
    await files.write(key, data);
    expect(await files.has(key)).toBe(true);
    const read = await files.read(key);
    expect(read).toBeDefined();
    expect(Buffer.compare(read!, data)).toBe(0);
    // Other keys stay absent.
    expect(await files.has(keyFor('b'))).toBe(false);
  });

  it('does not alias the caller buffer: changing it after write leaves the stored bytes alone', async () => {
    const key = keyFor('alias');
    const data = bytes('original');
    await files.write(key, data);
    data.fill(0);
    expect((await files.read(key))?.toString()).toBe('%PDF-1.7 original');
  });

  it('overwrites an existing key (rename over an existing file on Windows)', async () => {
    const key = keyFor('over');
    await files.write(key, bytes('first'));
    await files.write(key, bytes('second, and longer'));
    expect((await files.read(key))?.toString()).toBe('%PDF-1.7 second, and longer');
    await files.write(key, bytes('3'));
    expect((await files.read(key))?.toString()).toBe('%PDF-1.7 3');
  });

  it('rejects a key that is not 64 lowercase hex characters', async () => {
    const bad = ['', 'same-key', '../etc/passwd', keyFor('x').slice(1), `${keyFor('x')}0`, keyFor('x').toUpperCase(), `${keyFor('x').slice(0, 63)}g`];
    for (const key of bad) {
      await expect(files.write(key, bytes('x'))).rejects.toThrow(/Invalid export cache key/);
      await expect(files.read(key)).rejects.toThrow(/Invalid export cache key/);
      expect(await files.has(key)).toBe(false);
    }
  });

  it('two concurrent writes of the same key both resolve and leave one intact file', async () => {
    const key = keyFor('race');
    const data = bytes('identical bytes from two forced jobs');
    const results = await Promise.allSettled([files.write(key, data), files.write(key, data)]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(Buffer.compare((await files.read(key))!, data)).toBe(0);
  });

  it('many concurrent writes of the same key all resolve', async () => {
    const key = keyFor('race-many');
    const data = bytes('same');
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => files.write(key, data)));
    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    expect((await files.read(key))?.toString()).toBe('%PDF-1.7 same');
  });

  it('leaves no temp files behind after writes', async () => {
    const key = keyFor('tidy');
    await Promise.all([files.write(key, bytes('t')), files.write(key, bytes('t'))]);
    await files.write(key, bytes('t2'));
    if (h.leftovers) expect(h.leftovers()).toEqual([`${key}.pdf`]);
  });
});
