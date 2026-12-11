/** Reading image originals: path safety, probing (sha, size) with an mtime-keyed cache. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ImageNameSchema, srcFromImageName, type ImageInfo } from '@snapdoc/contracts';
import { pathsFor, type AppContext } from './context.js';
import { isInside, mimeFromName, probeImage, sha256 } from './store/files.js';

export interface ImageFile {
  file: string;
  /** ImageInfo without the edit sha, which lives in the database. */
  info: Omit<ImageInfo, 'editSha'>;
}

/** Locate and probe one original. Undefined when missing, outside the images folder, or not an image. */
export function findImage(ctx: AppContext, docId: string, name: string): ImageFile | undefined {
  const { imagesDir } = pathsFor(ctx, docId);
  const file = path.join(imagesDir, name);
  if (!isInside(imagesDir, file) || !mimeFromName(name) || !existsSync(file)) return undefined;
  // Windows and macOS resolve names case-insensitively; only the exact on-disk spelling is an image of this doc.
  if (!readdirSync(imagesDir).includes(name)) return undefined;
  const st = statSync(file);
  if (!st.isFile()) return undefined;
  const cached = ctx.imageCache.get(file);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) return { file, info: cached.info };
  const bytes = readFileSync(file);
  const probed = probeImage(bytes);
  if (!probed) return undefined;
  const info = {
    name,
    src: srcFromImageName(name),
    width: probed.width,
    height: probed.height,
    sha256: sha256(bytes),
  };
  ctx.imageCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, info });
  return { file, info };
}

export function listImages(ctx: AppContext, docId: string): ImageInfo[] {
  const { imagesDir } = pathsFor(ctx, docId);
  if (!existsSync(imagesDir)) return [];
  const edits = ctx.repo.editShas(docId);
  const out: ImageInfo[] = [];
  for (const entry of readdirSync(imagesDir, { withFileTypes: true })) {
    if (!entry.isFile() || !ImageNameSchema.safeParse(entry.name).success) continue;
    const found = findImage(ctx, docId, entry.name);
    if (found) out.push({ ...found.info, editSha: edits.get(entry.name) ?? null });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
