import { drawableItem } from '@snapdoc/annotate';
import { EditLayerSchema, ExportMetaSchema, type EditLayer, type ExportMeta, type ImageMime } from '@snapdoc/contracts';
import { configuredOwner } from '../config.js';
import { sha256 } from '../hash.js';
import type { AppDeps, Deps, Job, JobQueue, RenderImage, RenderInput, RenderOptions, RenderedPdf } from '../ports.js';
import { deriveTitle } from '../title.js';
import { loadDoc } from './docs.js';
import { DomainError } from './errors.js';
import { requireImage } from './images.js';
import { printImageNames, snapshotOf, type ManifestImage } from './manifest.js';

export const RENDER_OPTIONS: RenderOptions = { pageSize: 'A4' };

/** The understated brand line and footer lead. */
export const EXPORT_BRAND = 'snapdoc';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** "12 Dec 2026": an unambiguous UTC date from an ISO timestamp, independent of locale and time zone. */
export function formatExportDate(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) throw new Error(`Invalid export timestamp "${iso}"`);
  return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;
}

export interface ExportMetaSource {
  docId: string;
  /** The version's markdown: the title comes from the content being exported, never from live state. */
  markdown: string;
  owner: string;
  /** The document's revision counter when the export was accepted. */
  docRev: number;
  /** The export version's manifest sha. */
  manifestSha: string;
  /** The export version's createdAt (ISO): its UTC day is the printed date. */
  versionCreatedAt: string;
}

/**
 * The Paper metadata of one export: a pure function of its inputs (no wall clock, no environment),
 * so equal inputs print equal paper, and the metadata can be frozen with the job.
 */
export function buildExportMeta(source: ExportMetaSource): ExportMeta {
  const title = [...deriveTitle(source.markdown, source.docId).replace(/\s+/g, ' ').trim()].slice(0, 200).join('').trim();
  return ExportMetaSchema.parse({
    brand: EXPORT_BRAND,
    title: title || source.docId,
    owner: source.owner,
    revision: `r${source.docRev} · ${source.manifestSha.slice(0, 7)}`,
    date: formatExportDate(source.versionCreatedAt),
  });
}

interface ResolvedImage {
  name: string;
  mime: ImageMime;
  width: number;
  height: number;
  sha256: string;
  layer: EditLayer | null;
  layerSha: string | null;
}

/** Every image the print path draws, with its validated edit layer. Throws a DomainError when one cannot export. */
function resolveImages(deps: Deps, docId: string, markdown: string): ResolvedImage[] {
  return printImageNames(markdown).map((name) => {
    const { info, mime } = requireImage(deps, docId, name);
    const edit = deps.repo.getEdit(docId, name);
    const stored = edit && deps.repo.getBlob(edit.layer_sha);
    if (edit && stored === undefined) throw new Error(`Missing edit layer for "${name}"`);
    const layer = stored === undefined ? null : EditLayerSchema.parse(JSON.parse(stored));
    checkLayer(name, info, layer);
    return {
      name, mime, width: info.width, height: info.height, sha256: info.sha256, layer, layerSha: edit?.layer_sha ?? null,
    };
  });
}

function checkLayer(name: string, info: { sha256: string; width: number; height: number }, layer: EditLayer | null): void {
  if (layer && (layer.source.sha256 !== info.sha256 ||
    layer.source.width !== info.width || layer.source.height !== info.height)) {
    throw new DomainError('source_mismatch', `Edit layer for "${name}" does not match its original`);
  }
  // Export fails closed: the editor keeps items it cannot draw, but a PDF must never ship
  // pixels that an undrawable item (unknown type, boxless blur) was meant to cover.
  for (const item of layer?.items ?? []) {
    if (!drawableItem(item)) {
      throw new DomainError('unexportable_edit',
        `Image "${name}" has an edit this build cannot export: item "${String(item.id)}" (type "${String(item.type)}")`);
    }
  }
}

function renderImage(deps: Deps, docId: string, image: ResolvedImage): RenderImage {
  const { layerSha: _layerSha, ...rest } = image;
  return {
    ...rest,
    // Async read, no hashing here: renderers check bytes against image.sha256 (verifiedBytes in
    // ports.ts), off the event loop when the renderer runs in a worker.
    bytes: () => deps.images.readAsync(docId, image.name),
  };
}

/** Synchronous render of the current document (GET /api/docs/:id/export.pdf, kept for scripts). */
export async function renderDocPdf(deps: Deps, docId: string): Promise<RenderedPdf> {
  const doc = loadDoc(deps, docId);
  if (!doc) throw new DomainError('not_found', `No document "${docId}"`);
  if (!deps.renderer) throw new Error('No PDF renderer configured');
  const resolved = resolveImages(deps, docId, doc.markdown);
  const images = resolved.map((image) => renderImage(deps, docId, image));
  // Same paper as an export job, from the document as it is now (no job exists to freeze it in).
  const meta = buildExportMeta({
    docId, markdown: doc.markdown, owner: configuredOwner(), docRev: doc.row.rev,
    manifestSha: snapshotOf(docId, doc.markdown, resolved).manifestSha, versionCreatedAt: doc.row.updated_at,
  });
  return deps.renderer.renderPdf({
    docId, markdown: doc.markdown, images, createdAt: doc.row.updated_at, options: RENDER_OPTIONS, meta,
  });
}

export interface CommittedVersion {
  versionId: string;
  manifestSha: string;
  /** False when an identical export version already existed. */
  created: boolean;
}

/**
 * Snapshot the document as an immutable, content-addressed `export` version.
 * Identical content returns the existing version, so its timestamp (pinned into the PDF) and
 * therefore the PDF bytes stay the same across re-exports.
 */
export function commitExportVersion(deps: Deps, docId: string): CommittedVersion {
  const doc = loadDoc(deps, docId);
  if (!doc) throw new DomainError('not_found', `No document "${docId}"`);
  // Same manifest as history versions (manifest.ts), but strict: every image must exist and export.
  const snap = snapshotOf(docId, doc.markdown, resolveImages(deps, docId, doc.markdown));
  const { manifestSha } = snap;
  const { repo, versions, ids, clock } = deps;
  return repo.transaction(() => {
    const existing = versions.findByManifest(docId, manifestSha, 'export');
    if (existing) return { versionId: existing.id, manifestSha, created: false };
    const versionId = ids.uuid();
    repo.putBlob(snap.mdSha, 'md', doc.markdown);
    versions.insert({
      id: versionId, docId, kind: 'export', label: 'export', mdSha: snap.mdSha, manifestSha,
      editsJson: JSON.stringify(snap.images), statsJson: JSON.stringify(snap.stats), createdAt: clock.now().toISOString(),
    });
    return { versionId, manifestSha, created: true };
  });
}

/**
 * sha256(version manifest + renderer version + options + Paper metadata): equal keys mean
 * byte-identical PDFs. The metadata is part of the key because it prints (owner and revision are not
 * in the manifest), so a changed owner or revision never serves a PDF with the old footer.
 */
export function exportCacheKey(
  manifestSha: string, rendererVersion: string, options: RenderOptions = RENDER_OPTIONS, meta?: ExportMeta,
): string {
  const parts = { manifestSha, renderer: rendererVersion, options };
  return sha256(JSON.stringify(meta ? { ...parts, meta } : parts));
}

/** Rebuild the render input of a committed version; fails if an original it references changed or vanished. */
export function versionRenderInput(deps: Deps, versionId: string): RenderInput {
  const version = deps.versions.get(versionId);
  if (!version || version.kind !== 'export' || !version.md_sha || !version.edits_json) {
    throw new Error(`Export version ${versionId} is missing`);
  }
  const markdown = deps.repo.getBlob(version.md_sha);
  if (markdown === undefined) throw new Error(`Text of export version ${versionId} is missing`);
  const docId = version.doc_id;
  const entries = JSON.parse(version.edits_json) as ManifestImage[];
  const images = entries.map((entry): RenderImage => {
    const found = deps.images.find(docId, entry.name);
    if (!found || found.info.sha256 !== entry.sha256) {
      throw new Error(`Image "${entry.name}" changed or was removed after the export was requested`);
    }
    let layer: EditLayer | null = null;
    if (entry.layerSha) {
      const stored = deps.repo.getBlob(entry.layerSha);
      if (stored === undefined) throw new Error(`Missing edit layer for "${entry.name}"`);
      layer = EditLayerSchema.parse(JSON.parse(stored));
    }
    const image: ResolvedImage = {
      name: entry.name, mime: found.mime, width: found.info.width, height: found.info.height,
      sha256: entry.sha256, layer, layerSha: entry.layerSha,
    };
    checkLayer(entry.name, found.info, layer);
    return renderImage(deps, docId, image);
  });
  return { docId, markdown, images, createdAt: version.created_at, options: RENDER_OPTIONS };
}

/** The finished PDF of a job: not_found, not_ready (not done yet) or gone (file removed) otherwise. */
export function exportedTitle(deps: Deps, job: Job): string {
  const sha = deps.versions.get(job.versionId)?.md_sha;
  return deriveTitle(sha ? deps.repo.getBlob(sha) ?? '' : '', job.docId);
}

export async function exportPdf(deps: Pick<AppDeps, 'queue' | 'exportFiles'>, jobId: string): Promise<{ job: Job; bytes: Buffer }> {
  const job = deps.queue.get(jobId);
  if (!job) throw new DomainError('not_found', `No export job "${jobId}"`);
  if (job.state !== 'done') throw new DomainError('not_ready', `Export "${job.id}" is ${job.state}; the PDF is not ready`);
  const bytes = await deps.exportFiles.read(job.cacheKey);
  if (!bytes) throw new DomainError('gone', `The PDF of export "${job.id}" is no longer stored; export again`);
  return { job, bytes };
}

/** POST /api/exports: commit a version, then queue (or dedupe, or cache-hit) its render. */
export async function requestExport(
  deps: Deps & { queue: JobQueue; rendererVersion: string; owner?: string },
  { docId, force = false }: { docId: string; force?: boolean },
): Promise<Job> {
  const { versionId, manifestSha } = commitExportVersion(deps, docId);
  // Frozen now, from the committed version, the config and the document's revision: no await
  // separates this from the commit, and later edits cannot reach a job that already exists.
  const meta = exportMetaOf(deps, docId, versionId, manifestSha, deps.owner ?? configuredOwner());
  const cacheKey = exportCacheKey(manifestSha, deps.rendererVersion, RENDER_OPTIONS, meta);
  return deps.queue.enqueue({ docId, versionId, cacheKey, force, meta });
}

function exportMetaOf(deps: Deps, docId: string, versionId: string, manifestSha: string, owner: string): ExportMeta {
  const version = deps.versions.get(versionId);
  const markdown = version?.md_sha ? deps.repo.getBlob(version.md_sha) : undefined;
  const doc = loadDoc(deps, docId);
  if (!version || markdown === undefined || !doc) throw new Error(`Export version ${versionId} is missing`);
  return buildExportMeta({
    docId, markdown, owner, docRev: doc.row.rev, manifestSha, versionCreatedAt: version.created_at,
  });
}
