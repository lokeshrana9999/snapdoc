import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveDataDir } from '../src/config.js';
import { hasValidTrailer } from '../src/image-format.js';
import { atomicWrite, isInside } from '../src/store/files.js';
import { TINY_GIF, TINY_PNG, sampleImage, DOC2 } from './helpers.js';

const root = mkdtempSync(path.join(tmpdir(), 'snapdoc-files-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('isInside', () => {
  const parent = path.join(root, 'docs', 'a', 'images');
  it('accepts only strict descendants', () => {
    expect(isInside(parent, path.join(parent, 'x.png'))).toBe(true);
    expect(isInside(parent, path.join(parent, 'sub', 'x.png'))).toBe(true);
    expect(isInside(parent, parent)).toBe(false);
    expect(isInside(parent, path.join(parent, '..', 'secret.png'))).toBe(false);
    expect(isInside(parent, path.join(parent, '..', '..', '..', 'secret.png'))).toBe(false);
    expect(isInside(parent, path.join(parent + '-evil', 'x.png'))).toBe(false);
    expect(isInside(parent, path.join(root, 'secret.png'))).toBe(false);
    expect(isInside(parent, path.resolve('/'))).toBe(false);
  });
});

describe('atomicWrite', () => {
  it('replaces the target and leaves no temp file', () => {
    const dir = path.join(root, 'aw1');
    mkdirSync(dir);
    const file = path.join(dir, 'f.txt');
    atomicWrite(file, 'one');
    atomicWrite(file, Buffer.from('two'));
    expect(readFileSync(file, 'utf8')).toBe('two');
    expect(readdirSync(dir)).toEqual(['f.txt']);
  });

  it('removes its temp file when the rename fails', () => {
    const dir = path.join(root, 'aw2');
    mkdirSync(path.join(dir, 'target'), { recursive: true });
    writeFileSync(path.join(dir, 'target', 'keep.txt'), 'x');
    // Renaming a file over a non-empty directory fails on every platform.
    expect(() => atomicWrite(path.join(dir, 'target'), 'data')).toThrow();
    expect(readdirSync(dir)).toEqual(['target']);
    expect(existsSync(path.join(dir, 'target', 'keep.txt'))).toBe(true);
  });
});

describe('hasValidTrailer', () => {
  it('accepts complete files', () => {
    expect(hasValidTrailer(TINY_PNG, 'image/png')).toBe(true);
    expect(hasValidTrailer(TINY_GIF, 'image/gif')).toBe(true);
    expect(hasValidTrailer(sampleImage(DOC2, 'incident-alert-timeline.jpg'), 'image/jpeg')).toBe(true);
    expect(hasValidTrailer(sampleImage(DOC2, 'delivery-logs-4k.png'), 'image/png')).toBe(true);
  });

  it('rejects truncated files', () => {
    expect(hasValidTrailer(TINY_PNG.subarray(0, TINY_PNG.length - 1), 'image/png')).toBe(false);
    expect(hasValidTrailer(TINY_GIF.subarray(0, TINY_GIF.length - 1), 'image/gif')).toBe(false);
    const jpg = sampleImage(DOC2, 'incident-alert-timeline.jpg');
    expect(hasValidTrailer(jpg.subarray(0, jpg.length - 2), 'image/jpeg')).toBe(false);
  });

  it('checks the WebP RIFF size against the length', () => {
    const webp = Buffer.alloc(20);
    webp.write('RIFF', 0, 'latin1');
    webp.writeUInt32LE(12, 4);
    webp.write('WEBP', 8, 'latin1');
    expect(hasValidTrailer(webp, 'image/webp')).toBe(true);
    webp.writeUInt32LE(500, 4);
    expect(hasValidTrailer(webp, 'image/webp')).toBe(false);
  });
});

describe('resolveDataDir', () => {
  it('resolves a relative DATA_DIR against the repo root, not cwd', () => {
    const repo = path.resolve(root, 'repo');
    expect(resolveDataDir(undefined, repo)).toBe(path.join(repo, 'data'));
    expect(resolveDataDir('', repo)).toBe(path.join(repo, 'data'));
    expect(resolveDataDir('tmp/data', repo)).toBe(path.join(repo, 'tmp', 'data'));
    expect(resolveDataDir(path.join(root, 'abs'), repo)).toBe(path.join(root, 'abs'));
  });
});
