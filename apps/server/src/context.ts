/** Shared server state and the one place that reconciles a document's file with its database row. */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ImageInfo } from '@snapdoc/contracts';
import { HttpError } from './http.js';
import type { DocRow, Repo } from './store/db.js';
import { docPaths, sha256, type DocPaths } from './store/files.js';
import { deriveTitle } from './title.js';

export interface AppContext {
  dataDir: string;
  docsDir: string;
  repo: Repo;
  /** Probed image cache keyed by absolute path; entries are valid while mtime and size match. */
  imageCache: Map<string, { mtimeMs: number; size: number; info: Omit<ImageInfo, 'editSha'> }>;
}

export function makeContext(dataDir: string, repo: Repo): AppContext {
  return { dataDir, docsDir: path.join(dataDir, 'docs'), repo, imageCache: new Map() };
}

export function pathsFor(ctx: AppContext, docId: string): DocPaths {
  return docPaths(ctx.docsDir, docId);
}

/** 404 unless the document exists (row and file). Cheap: does not read the markdown when the row is known. */
export function requireDoc(ctx: AppContext, docId: string): DocRow {
  const known = ctx.repo.getDoc(docId);
  if (known && existsSync(pathsFor(ctx, docId).markdown)) return known;
  const loaded = loadDoc(ctx, docId);
  if (!loaded) throw new HttpError(404, 'not_found', `No document "${docId}"`);
  return loaded.row;
}

export interface LoadedDoc {
  row: DocRow;
  bytes: Buffer;
  /** What clients receive. For a file that is not valid UTF-8 this is the lossy decoding. */
  markdown: string;
  /** True when the file is not valid UTF-8, so `markdown` is not a faithful copy of `bytes`. */
  lossy: boolean;
}

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/** Decode as UTF-8 if valid; otherwise the replacement-character decoding and lossy=true. */
export function decodeMarkdown(bytes: Buffer): { markdown: string; lossy: boolean } {
  try {
    return { markdown: strictUtf8.decode(bytes), lossy: false };
  } catch {
    return { markdown: bytes.toString('utf8'), lossy: true };
  }
}

/**
 * Keep the exact original of a document file in the blob store, keyed by its sha256:
 * valid UTF-8 as text (kind 'md'), anything else as base64 (kind 'raw-b64').
 */
export function storeOriginal(ctx: AppContext, bytes: Buffer, lossy: boolean): string {
  const sha = sha256(bytes);
  if (lossy) ctx.repo.putBlob(sha, 'raw-b64', bytes.toString('base64'));
  else ctx.repo.putBlob(sha, 'md', bytes.toString('utf8'));
  return sha;
}

/** Documents that have both a row and a document.md; broken folders are skipped. */
export function listLiveDocs(ctx: AppContext): DocRow[] {
  return ctx.repo.listDocs().filter((d) => existsSync(pathsFor(ctx, d.id).markdown));
}

/**
 * Read a document's file and make the row agree with it.
 * - no row yet: insert at rev 1
 * - file hash differs from md_sha (hand edit): rev + 1 and an `import` version, never overwritten
 * Returns undefined when the document file does not exist.
 */
export function loadDoc(ctx: AppContext, docId: string): LoadedDoc | undefined {
  const file = pathsFor(ctx, docId).markdown;
  if (!existsSync(file)) return undefined;
  const bytes = readFileSync(file);
  const sha = sha256(bytes);
  const { markdown, lossy } = decodeMarkdown(bytes);
  const now = new Date().toISOString();
  const row = ctx.repo.transaction(() => {
    const existing = ctx.repo.getDoc(docId);
    if (!existing) {
      const created: DocRow = { id: docId, title: deriveTitle(markdown, docId), rev: 1, md_sha: sha, updated_at: now };
      ctx.repo.insertDoc(created);
      return created;
    }
    if (existing.md_sha === sha) return existing;
    const updated: DocRow = {
      id: docId,
      title: deriveTitle(markdown, docId),
      rev: existing.rev + 1,
      md_sha: sha,
      updated_at: now,
    };
    storeOriginal(ctx, bytes, lossy);
    ctx.repo.updateDoc(updated);
    ctx.repo.insertVersion({ id: randomUUID(), docId, kind: 'import', label: 'edited on disk', mdSha: sha, createdAt: now });
    return updated;
  });
  return { row, bytes, markdown, lossy };
}
