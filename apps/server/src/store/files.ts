/** Filesystem helpers for atomic writes and the on-disk layout. */
import { randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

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
