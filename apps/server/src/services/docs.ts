import { DocIdSchema, type DocDetail, type DocSummary } from '@snapdoc/contracts';
import { sha256 } from '../hash.js';
import type { Deps, DocRow } from '../ports.js';
import { deriveTitle } from '../title.js';
import { storeLayer } from './edits.js';
import { DomainError } from './errors.js';
import { recordSnapshot } from './manifest.js';

export interface LoadedDoc {
  row: DocRow;
  bytes: Buffer;
  markdown: string;
  /** True when the file is invalid UTF-8 and markdown contains replacement characters. */
  lossy: boolean;
}

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

function decodeMarkdown(bytes: Buffer): { markdown: string; lossy: boolean } {
  try {
    return { markdown: strictUtf8.decode(bytes), lossy: false };
  } catch {
    return { markdown: bytes.toString('utf8'), lossy: true };
  }
}

/** Keep a hash-addressed copy of the original as UTF-8 text or base64 for invalid UTF-8. */
export function storeOriginal({ repo }: Deps, bytes: Buffer, lossy: boolean): string {
  const sha = sha256(bytes);
  if (lossy) repo.putBlob(sha, 'raw-b64', bytes.toString('base64'));
  else repo.putBlob(sha, 'md', bytes.toString('utf8'));
  return sha;
}

function summary(row: DocRow): DocSummary {
  return { id: row.id, title: row.title, rev: row.rev, updatedAt: row.updated_at };
}

function detail(doc: LoadedDoc): DocDetail {
  return { ...summary(doc.row), markdown: doc.markdown };
}

/** List the documents whose metadata rows and markdown files both exist. */
export function listLiveDocs({ repo, docs }: Deps, trash = false): DocSummary[] {
  const hidden = repo.trashedIds();
  return repo.listDocs().filter(row => hidden.has(row.id) === trash && docs.exists(row.id)).map(summary);
}

export function createGuide(deps: Deps): DocDetail {
  const id = DocIdSchema.parse('guide-' + deps.ids.uuid());
  if (deps.docs.exists(id) || deps.repo.getDoc(id)) throw new DomainError('busy', 'Try creating the guide again.');
  deps.docs.writeMarkdown(id, Buffer.alloc(0));
  return getDoc(deps, id);
}

// Trash is a persistent list filter. The editor, assets and version history retain their stable IDs.
export function setGuideTrash(deps: Deps, id: string, hidden: boolean): DocSummary {
  const row = requireDoc(deps, id);
  deps.repo.setTrashed(id, hidden);
  return summary(row);
}

/**
 * Edit layers shipped next to a seeded document (eg the in-product docs' annotated screenshots)
 * become the images' current layers on first load. A layer that fails validation is skipped, so a
 * stale seed never blocks the document from opening.
 */
function importLayerSeeds(deps: Deps, docId: string): void {
  for (const seed of deps.docs.readLayerSeeds(docId)) {
    try {
      storeLayer(deps, docId, seed.name, JSON.parse(seed.json));
    } catch {
      // Skipped: invalid JSON, a missing image or a source that does not match the original.
    }
  }
}

/** Reconcile the markdown with its row, importing hand edits and assigning new documents rev 1. */
export function loadDoc(deps: Deps, docId: string): LoadedDoc | undefined {
  const { docs, repo, clock } = deps;
  const bytes = docs.readMarkdown(docId);
  if (!bytes) return undefined;
  const sha = sha256(bytes);
  const { markdown, lossy } = decodeMarkdown(bytes);
  const now = clock.now().toISOString();
  const row = repo.transaction(() => {
    const existing = repo.getDoc(docId);
    if (!existing) {
      const created: DocRow = { id: docId, title: deriveTitle(markdown, docId), rev: 1, md_sha: sha, updated_at: now };
      repo.insertDoc(created);
      importLayerSeeds(deps, docId);
      // The first entry of the timeline: the document as it arrived (with any shipped edit layers).
      const textSha = storeOriginal(deps, bytes, lossy);
      recordSnapshot(deps, { docId, markdown, textSha, kind: 'import', label: 'imported', dedupe: 'none' });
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
    storeOriginal(deps, bytes, lossy);
    repo.updateDoc(updated);
    recordSnapshot(deps, { docId, markdown, textSha: sha, kind: 'import', label: 'edited on disk', dedupe: 'none' });
    return updated;
  });
  return { row, bytes, markdown, lossy };
}

export function loadRequiredDoc(deps: Deps, docId: string): LoadedDoc {
  const loaded = loadDoc(deps, docId);
  if (!loaded) throw new DomainError('not_found', `No document "${docId}"`);
  return loaded;
}

/** Check that the document exists without reading markdown for a known row. */
export function requireDoc(deps: Deps, docId: string): DocRow {
  const known = deps.repo.getDoc(docId);
  if (known && deps.docs.exists(docId)) return known;
  return loadRequiredDoc(deps, docId).row;
}

export function getDoc(deps: Deps, docId: string): DocDetail {
  return detail(loadRequiredDoc(deps, docId));
}

export function reconcileDocs(deps: Deps, warn: (message: string) => void): void {
  for (const id of deps.docs.listFolders()) {
    if (!DocIdSchema.safeParse(id).success) continue;
    if (!loadDoc(deps, id)) warn(`docs/${id} has no document.md; skipping it`);
  }
}

export type SaveDocResult =
  | { kind: 'unchanged'; rev: number; updatedAt: string }
  | { kind: 'conflict'; current: DocDetail; conflictVersionId: string }
  | { kind: 'saved'; rev: number; updatedAt: string };

export function saveDoc(
  deps: Deps,
  { id, baseRev, markdown }: { id: string; baseRev: number; markdown: string },
): SaveDocResult {
  const { repo, versions, docs, clock, ids } = deps;
  // A lone surrogate would silently become U+FFFD on encoding.
  if (!markdown.isWellFormed()) {
    throw new DomainError('invalid_body', 'markdown contains unpaired surrogate code units');
  }

  const current = loadRequiredDoc(deps, id);
  // Saving the lossy text unchanged must preserve the original file bytes.
  const bytes = Buffer.from(markdown, 'utf8');
  const unchanged = current.lossy ? markdown === current.markdown : bytes.equals(current.bytes);
  if (unchanged) {
    // Also covers a retry with a stale revision after a lost response.
    return { kind: 'unchanged', rev: current.row.rev, updatedAt: current.row.updated_at };
  }

  if (baseRev !== current.row.rev) {
    const mdSha = sha256(bytes);
    const conflictVersionId = repo.transaction(() => {
      const existing = versions.find(id, mdSha, 'conflict');
      if (existing) return existing;
      const created = ids.uuid();
      repo.putBlob(mdSha, 'md', markdown);
      versions.insert({
        id: created,
        docId: id,
        kind: 'conflict',
        label: `rejected at rev ${baseRev}`,
        mdSha,
        createdAt: clock.now().toISOString(),
      });
      return created;
    });
    return { kind: 'conflict', current: detail(current), conflictVersionId };
  }

  const now = clock.now().toISOString();
  const next: DocRow = {
    id,
    title: deriveTitle(markdown, id),
    rev: current.row.rev + 1,
    md_sha: sha256(bytes),
    updated_at: now,
  };
  repo.transaction(() => {
    const oldSha = storeOriginal(deps, current.bytes, current.lossy);
    if (current.lossy && !versions.find(id, oldSha, 'import')) {
      versions.insert({
        id: ids.uuid(),
        docId: id,
        kind: 'import',
        label: 'original file was not valid UTF-8',
        mdSha: oldSha,
        createdAt: now,
      });
    }
    docs.writeMarkdown(id, bytes);
    repo.updateDoc(next);
  });
  deps.changes?.changed(id);
  return { kind: 'saved', rev: next.rev, updatedAt: now };
}
