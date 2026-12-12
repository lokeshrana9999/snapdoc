/**
 * Version history use cases: list, inspect (diff against the current document), take a version
 * and restore one. Every version is a manifest snapshot (manifest.ts), the scheme exports use.
 *
 * Restore runs in one transaction: it first records the current state (deduped against the newest
 * version), then sets the text and every snapshotted edit layer, then records a `restore` version.
 * Restoring the recorded "before" version is the undo.
 */
import {
  EditLayerSchema,
  VersionStatsSchema,
  type CreateVersionRequest,
  type EditLayer,
  type ImageChange,
  type RestoreResponse,
  type VersionDetail,
  type VersionImage,
  type VersionSummary,
} from '@snapdoc/contracts';
import { sha256 } from '../hash.js';
import type { Deps, DocRow, VersionRow } from '../ports.js';
import { deriveTitle } from '../title.js';
import { loadRequiredDoc, requireDoc, storeOriginal, type LoadedDoc } from './docs.js';
import { DomainError } from './errors.js';
import { imageChange } from './image-diff.js';
import { recordSnapshot, type ManifestImage } from './manifest.js';
import { diffLines } from './text-diff.js';

/** Newest versions returned by the list; the timeline is a drawer, not an archive browser. */
export const MAX_LISTED_VERSIONS = 200;

function parseStats(json: string | null): VersionSummary['stats'] {
  if (!json) return null;
  const parsed = VersionStatsSchema.safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : null;
}

export function toSummary(row: VersionRow): VersionSummary {
  return {
    id: row.id,
    docId: row.doc_id,
    kind: row.kind,
    label: row.label,
    createdAt: row.created_at,
    manifestSha: row.manifest_sha,
    parentId: row.parent_id,
    hasImages: row.edits_json !== null,
    stats: parseStats(row.stats_json),
  };
}

export function listVersions(deps: Deps, docId: string): VersionSummary[] {
  requireDoc(deps, docId);
  return deps.versions.list(docId, MAX_LISTED_VERSIONS).map(toSummary);
}

function requireVersion(deps: Deps, docId: string, versionId: string): VersionRow {
  const row = deps.versions.get(versionId);
  // A version of another document is "not found" here, never restorable into this one.
  if (!row || row.doc_id !== docId || !row.md_sha) throw new DomainError('not_found', `No version "${versionId}" of "${docId}"`);
  return row;
}

/** The version's text as bytes (exactly what was on disk) and as shown. */
function versionText(deps: Deps, row: VersionRow): { bytes: Buffer; markdown: string } {
  const blob = deps.repo.getBlobEntry(row.md_sha!);
  if (!blob) throw new Error(`Text of version ${row.id} is missing`);
  const bytes = blob.kind === 'raw-b64' ? Buffer.from(blob.content, 'base64') : Buffer.from(blob.content, 'utf8');
  return { bytes, markdown: blob.kind === 'raw-b64' ? bytes.toString('utf8') : blob.content };
}

function versionImages(row: VersionRow): ManifestImage[] | null {
  return row.edits_json === null ? null : (JSON.parse(row.edits_json) as ManifestImage[]);
}

function loadLayer(deps: Deps, layerSha: string | null): EditLayer | null {
  if (!layerSha) return null;
  const stored = deps.repo.getBlob(layerSha);
  if (stored === undefined) throw new Error(`Edit layer ${layerSha} is missing`);
  return EditLayerSchema.parse(JSON.parse(stored));
}

/** Version the document as it is now (text as saved, current edit layers). */
export function recordCurrent(
  deps: Deps,
  docId: string,
  opts: { kind: 'auto' | 'manual'; label?: string | null },
  current: LoadedDoc = loadRequiredDoc(deps, docId),
): { row: VersionRow; created: boolean } {
  return deps.repo.transaction(() => {
    const textSha = storeOriginal(deps, current.bytes, current.lossy);
    return recordSnapshot(deps, { docId, markdown: current.markdown, textSha, kind: opts.kind, label: opts.label ?? null });
  });
}

/** POST /api/docs/:id/versions. */
export function createVersion(deps: Deps, docId: string, request: CreateVersionRequest): { version: VersionSummary; created: boolean } {
  const { row, created } = recordCurrent(deps, docId, { kind: request.kind, label: request.label ?? null });
  return { version: toSummary(row), created };
}

/** GET /api/docs/:id/versions/:vid: the version, and what restoring it would change. */
export function getVersionDetail(deps: Deps, docId: string, versionId: string): VersionDetail {
  const row = requireVersion(deps, docId, versionId);
  const { markdown } = versionText(deps, row);
  const current = loadRequiredDoc(deps, docId);
  const entries = versionImages(row);
  const images: VersionImage[] | null = entries?.map((entry) => ({
    name: entry.name,
    sha256: entry.sha256,
    layerSha: entry.layerSha,
    layer: loadLayer(deps, entry.layerSha),
    originalMatches: entry.sha256 !== null && deps.images.find(docId, entry.name)?.info.sha256 === entry.sha256,
  })) ?? null;
  // Only what restore would actually apply (same rule as restoreVersion).
  const imageChanges: ImageChange[] = [];
  for (const entry of restorableImages(deps, docId, entries)) {
    const currentSha = deps.repo.getEdit(docId, entry.name)?.layer_sha ?? null;
    const layer = images?.find((image) => image.name === entry.name)?.layer ?? null;
    const change = imageChange(entry.name, loadLayer(deps, currentSha), layer);
    if (change) imageChanges.push(change);
  }
  return { version: toSummary(row), markdown, images, diff: diffLines(current.markdown, markdown), imageChanges };
}

/**
 * The version's image entries a restore would apply: the layer differs from the current one, and
 * the original is unchanged since the version. A layer drawn on other pixels would land in the
 * wrong place (and fail export), so an image whose original changed keeps its current edits.
 */
function restorableImages(deps: Deps, docId: string, entries: ReturnType<typeof versionImages>) {
  return (entries ?? []).filter((entry) => {
    const currentSha = deps.repo.getEdit(docId, entry.name)?.layer_sha ?? null;
    if (currentSha === entry.layerSha) return false;
    return (deps.images.find(docId, entry.name)?.info.sha256 ?? null) === entry.sha256;
  });
}

/** POST /api/docs/:id/versions/:vid/restore. */
export function restoreVersion(deps: Deps, docId: string, versionId: string): RestoreResponse {
  const target = requireVersion(deps, docId, versionId);
  const text = versionText(deps, target);
  const entries = versionImages(target);
  const current = loadRequiredDoc(deps, docId);
  const { repo, docs, clock } = deps;

  return repo.transaction(() => {
    const now = clock.now().toISOString();
    const pending = restorableImages(deps, docId, entries);
    const textChanged = !text.bytes.equals(current.bytes);
    if (!textChanged && pending.length === 0) {
      // Nothing to change: no rows, and "undo" is the version itself (it already matches).
      const row = current.row;
      return { changed: false, rev: row.rev, updatedAt: row.updated_at, markdown: text.markdown, version: null, undoVersionId: target.id, images: [] };
    }

    // The before-snapshot also covers images only the target draws, so Undo puts their layers back
    // exactly even when the current text no longer shows them.
    const textSha = storeOriginal(deps, current.bytes, current.lossy);
    const before = recordSnapshot(deps, {
      docId, markdown: current.markdown, textSha, kind: 'auto', label: 'before restore',
      extraImages: (entries ?? []).map((entry) => entry.name),
    }).row;

    const images: RestoreResponse['images'] = [];
    for (const entry of pending) {
      const layer = loadLayer(deps, entry.layerSha); // throws (rolls back) if the blob is gone
      if (entry.layerSha) repo.upsertEdit(docId, entry.name, entry.layerSha, now);
      else repo.deleteEdit(docId, entry.name);
      images.push({ name: entry.name, layer });
    }

    let row: DocRow = current.row;
    if (textChanged) {
      row = { id: docId, title: deriveTitle(text.markdown, docId), rev: row.rev + 1, md_sha: sha256(text.bytes), updated_at: now };
      repo.updateDoc(row);
    }

    const label = `restored version from ${target.created_at}`;
    const after = recordSnapshot(deps, {
      docId, markdown: text.markdown, textSha: target.md_sha!, kind: 'restore', label, parentId: target.id, dedupe: 'none',
    }).row;
    // The file goes last: if anything above throws, nothing on disk has changed. If the write
    // throws, the transaction rolls back and the old file is still in place (atomic rename).
    if (textChanged) docs.writeMarkdown(docId, text.bytes);
    return {
      changed: true, rev: row.rev, updatedAt: row.updated_at, markdown: text.markdown,
      version: toSummary(after), undoVersionId: before.id, images,
    };
  });
}
