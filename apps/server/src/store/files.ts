/**
 * Filesystem helpers: hashing, atomic writes, path building, image probing.
 * Nothing here knows about HTTP or SQLite.
 */
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { imageSize } from 'image-size';
import type { ImageMime } from '@snapdoc/contracts';

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Write `data` to `target` through a temp file in the same folder, then rename over it.
 * A crash leaves either the old file or the new one, never a torn file.
 */
export function atomicWrite(target: string, data: Buffer | string): void {
  const dir = path.dirname(target);
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(target)}.${randomBytes(6).toString('hex')}.tmp`);
  let fd: number | undefined;
  try {
    fd = openSync(tmp, 'w');
    writeFileSync(fd, data);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameWithRetry(tmp, target);
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        /* already closed */
      }
    }
    try {
      unlinkSync(tmp);
    } catch {
      /* temp never created or already gone */
    }
    throw err;
  }
}

/** Windows can briefly refuse a rename over a file that a scanner or reader has open. */
function renameWithRetry(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err;
      const until = Date.now() + 20 * (attempt + 1);
      while (Date.now() < until) {
        /* short busy wait: the call is synchronous by design */
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Layout under dataDir
// ---------------------------------------------------------------------------

export interface DocPaths {
  dir: string;
  markdown: string;
  imagesDir: string;
}

export function docPaths(docsDir: string, docId: string): DocPaths {
  const dir = path.join(docsDir, docId);
  return { dir, markdown: path.join(dir, 'document.md'), imagesDir: path.join(dir, 'images') };
}

/** True when `child` is strictly inside `parent` (defence in depth after id/name validation). */
export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

const EXT_TO_MIME: Record<string, ImageMime> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

const TYPE_TO_MIME: Record<string, ImageMime> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

const MIME_TO_EXT: Record<ImageMime, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

export function mimeFromName(name: string): ImageMime | null {
  const ext = path.extname(name).slice(1).toLowerCase();
  return EXT_TO_MIME[ext] ?? null;
}

export function extFromMime(mime: ImageMime): string {
  return MIME_TO_EXT[mime];
}

export interface ProbedImage {
  mime: ImageMime;
  width: number;
  height: number;
}

/** Real type and size from the bytes; null when the bytes are not a supported image. */
export function probeImage(bytes: Buffer): ProbedImage | null {
  try {
    const r = imageSize(bytes);
    const mime = TYPE_TO_MIME[r.type ?? ''];
    if (!mime || !r.width || !r.height) return null;
    return { mime, width: r.width, height: r.height };
  } catch {
    return null;
  }
}

export const MAX_IMAGE_PIXELS = 100_000_000;

const PNG_IEND = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

/**
 * image-size only reads headers. A cheap structural check that the file is complete:
 * PNG ends with the IEND chunk, JPEG with FFD9, GIF with 0x3B, WebP's RIFF size matches the length.
 */
export function hasValidTrailer(bytes: Buffer, mime: ImageMime): boolean {
  const n = bytes.length;
  switch (mime) {
    case 'image/png':
      return n >= PNG_IEND.length && bytes.subarray(n - PNG_IEND.length).equals(PNG_IEND);
    case 'image/jpeg':
      return n >= 4 && bytes[n - 2] === 0xff && bytes[n - 1] === 0xd9;
    case 'image/gif':
      return n >= 14 && bytes[n - 1] === 0x3b;
    case 'image/webp':
      return (
        n >= 12 &&
        bytes.toString('latin1', 0, 4) === 'RIFF' &&
        bytes.toString('latin1', 8, 12) === 'WEBP' &&
        bytes.readUInt32LE(4) + 8 === n
      );
  }
}

/** `<first 16 hex of sha256>.<ext>` */
export function contentAddressedName(sha: string, mime: ImageMime): string {
  return `${sha.slice(0, 16)}.${MIME_TO_EXT[mime]}`;
}

const CONTENT_ADDRESSED = /^[a-f0-9]{16}\.(png|jpg|gif|webp)$/;
export function isContentAddressedName(name: string): boolean {
  return CONTENT_ADDRESSED.test(name);
}
