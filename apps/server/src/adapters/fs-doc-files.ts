import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DocIdSchema } from '@snapdoc/contracts';
import type { DocFiles } from '../ports.js';
import { atomicWrite, docPaths } from '../store/files.js';

const SEEDING = /^\..+\.seeding-[a-f0-9]+$/;

export class FsDocFiles implements DocFiles {
  constructor(private readonly docsDir: string) {}

  readMarkdown(docId: string): Buffer | undefined {
    const file = docPaths(this.docsDir, docId).markdown;
    return existsSync(file) ? readFileSync(file) : undefined;
  }

  exists(docId: string): boolean {
    return existsSync(docPaths(this.docsDir, docId).markdown);
  }

  writeMarkdown(docId: string, bytes: Buffer): void {
    atomicWrite(docPaths(this.docsDir, docId).markdown, bytes);
  }

  readLayerSeeds(docId: string): { name: string; json: string }[] {
    const dir = path.join(this.docsDir, docId, 'edits');
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort()
      .map((file) => ({ name: file.slice(0, -'.json'.length), json: readFileSync(path.join(dir, file), 'utf8') }));
  }

  listFolders(): string[] {
    return readdirSync(this.docsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  }

  seedFrom(seedDir: string): void {
    const { docsDir } = this;
    mkdirSync(docsDir, { recursive: true });
    for (const entry of readdirSync(docsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && SEEDING.test(entry.name)) {
        rmSync(path.join(docsDir, entry.name), { recursive: true, force: true });
      }
    }

    if (!existsSync(seedDir)) return;
    for (const entry of readdirSync(seedDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !DocIdSchema.safeParse(entry.name).success) continue;
      const from = path.join(seedDir, entry.name);
      if (!existsSync(path.join(from, 'document.md'))) continue;
      const to = path.join(docsDir, entry.name);
      if (existsSync(to)) continue;
      const tmp = path.join(docsDir, `.${entry.name}.seeding-${randomBytes(4).toString('hex')}`);
      try {
        cpSync(from, tmp, { recursive: true, errorOnExist: true });
        renameSync(tmp, to);
      } catch (err) {
        rmSync(tmp, { recursive: true, force: true });
        throw err;
      }
    }
  }
}
