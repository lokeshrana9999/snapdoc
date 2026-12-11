import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ExportFiles } from '../ports.js';

const KEY = /^[a-f0-9]{64}$/;

/** Finished PDFs at <dir>/<cacheKey>.pdf, written through a temp file and a rename. */
export class FsExportFiles implements ExportFiles {
  constructor(private readonly dir: string) {}

  private file(cacheKey: string): string {
    if (!KEY.test(cacheKey)) throw new Error(`Invalid export cache key "${cacheKey}"`);
    return path.join(this.dir, `${cacheKey}.pdf`);
  }

  async has(cacheKey: string): Promise<boolean> {
    try {
      return (await stat(this.file(cacheKey))).isFile();
    } catch {
      return false;
    }
  }

  async write(cacheKey: string, bytes: Buffer): Promise<void> {
    const target = this.file(cacheKey);
    await mkdir(this.dir, { recursive: true });
    const temp = path.join(this.dir, `.${cacheKey}.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, bytes);
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      // Two forced jobs of one version can race to the same key; the bytes are identical.
      if (await this.has(cacheKey)) return;
      throw error;
    }
  }

  async read(cacheKey: string): Promise<Buffer | undefined> {
    try {
      return await readFile(this.file(cacheKey));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }
}
