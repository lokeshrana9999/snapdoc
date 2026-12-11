import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageNameSchema, srcFromImageName } from '@snapdoc/contracts';
import { sha256 } from '../hash.js';
import { mimeFromName, probeImage } from '../image-format.js';
import type { ImageFiles, OriginalImage } from '../ports.js';
import { atomicWrite, docPaths, isInside } from '../store/files.js';

export class FsImageFiles implements ImageFiles {
  private readonly cache = new Map<string, { mtimeMs: number; size: number; original: OriginalImage }>();

  constructor(private readonly docsDir: string) {}

  hasDirectory(docId: string): boolean {
    return existsSync(docPaths(this.docsDir, docId).imagesDir);
  }

  find(docId: string, name: string): OriginalImage | undefined {
    const { imagesDir } = docPaths(this.docsDir, docId);
    const file = path.join(imagesDir, name);
    if (!isInside(imagesDir, file)) return undefined;
    const mime = mimeFromName(name);
    if (!mime || !existsSync(file)) return undefined;
    // Case-insensitive filesystems also resolve aliases. Require the exact on-disk spelling.
    if (!readdirSync(imagesDir).includes(name)) return undefined;
    const stat = statSync(file);
    if (!stat.isFile()) return undefined;
    const cached = this.cache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.original;

    const bytes = readFileSync(file);
    const probed = probeImage(bytes);
    if (!probed) return undefined;
    const original: OriginalImage = {
      mime,
      info: {
        name,
        src: srcFromImageName(name),
        width: probed.width,
        height: probed.height,
        sha256: sha256(bytes),
      },
    };
    this.cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, original });
    return original;
  }

  list(docId: string): OriginalImage[] {
    const { imagesDir } = docPaths(this.docsDir, docId);
    if (!existsSync(imagesDir)) return [];
    const originals: OriginalImage[] = [];
    for (const entry of readdirSync(imagesDir, { withFileTypes: true })) {
      if (!entry.isFile() || !ImageNameSchema.safeParse(entry.name).success) continue;
      const found = this.find(docId, entry.name);
      if (found) originals.push(found);
    }
    return originals.sort((a, b) => a.info.name.localeCompare(b.info.name));
  }

  writeIfAbsent(docId: string, name: string, bytes: Buffer): boolean {
    const target = path.join(docPaths(this.docsDir, docId).imagesDir, name);
    const existed = existsSync(target);
    if (!existed) atomicWrite(target, bytes);
    return existed;
  }

  read(docId: string, name: string): Buffer {
    return readFileSync(path.join(docPaths(this.docsDir, docId).imagesDir, name));
  }

  readAsync(docId: string, name: string): Promise<Buffer> {
    return readFile(path.join(docPaths(this.docsDir, docId).imagesDir, name));
  }
}
