import { drawableItem } from '@snapdoc/annotate';
import { EditLayerSchema, type EditLayer, type ImageMime } from '@snapdoc/contracts';
import { referencedPrintImages } from '@snapdoc/markdown/print';
import { sha256 } from '../hash.js';
import type { AppDeps, Deps, Job, JobQueue, RenderImage, RenderInput, RenderOptions, RenderedPdf } from '../ports.js';
import { loadDoc } from './docs.js';
import { DomainError } from './errors.js';
import { requireImage } from './images.js';

export const RENDER_OPTIONS: RenderOptions = { pageSize: 'A4' };

interface ResolvedImage {
  name: string;
  mime: ImageMime;
  width: number;
  height: number;
  sha256: string;
  layer: EditLayer | null;
  layerSha: string | null;
}

/** Image names per markdown text: parsing is the costly part of a commit, and the same text is exported repeatedly. */
const imageNamesByText = new Map<string, readonly string[]>();
function printImageNames(markdown: string): readonly string[] {
  const key = sha256(markdown);
  let names = imageNamesByText.get(key);
  if (!names) {
    names = referencedPrintImages(markdown);
    if (imageNamesByText.size >= 64) imageNamesByText.delete(imageNamesByText.keys().next().value!);
    imageNamesByText.set(key, names);
  }
  return names;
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
  const images = resolveImages(deps, docId, doc.markdown).map((image) => renderImage(deps, docId, image));
  return deps.renderer.renderPdf({
    docId, markdown: doc.markdown, images, createdAt: doc.row.updated_at, options: RENDER_OPTIONS,
  });
}

/** Content address of what an export renders: the text and every drawn image with its edits. */
interface Manifest {
  schema: 1;
  docId: string;
  mdSha: string;
  images: { name: string; sha256: string; layerSha: string | null }[];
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
  const resolved = resolveImages(deps, docId, doc.markdown);
  const mdSha = sha256(doc.markdown);
  const images = resolved
    .map(({ name, sha256: imageSha, layerSha }) => ({ name, sha256: imageSha, layerSha }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const manifest: Manifest = { schema: 1, docId, mdSha, images };
  const manifestSha = sha256(JSON.stringify(manifest));
  const { repo, ids, clock } = deps;
  return repo.transaction(() => {
    const existing = repo.findVersionByManifest(docId, manifestSha, 'export');
    if (existing) return { versionId: existing.id, manifestSha, created: false };
    const versionId = ids.uuid();
    repo.putBlob(mdSha, 'md', doc.markdown);
    repo.insertVersion({
      id: versionId, docId, kind: 'export', label: 'export', mdSha,
      manifestSha, editsJson: JSON.stringify(images), createdAt: clock.now().toISOString(),
    });
    return { versionId, manifestSha, created: true };
  });
}

/** sha256(version manifest + renderer version + options): equal keys mean byte-identical PDFs. */
export function exportCacheKey(manifestSha: string, rendererVersion: string, options: RenderOptions = RENDER_OPTIONS): string {
  return sha256(JSON.stringify({ manifestSha, renderer: rendererVersion, options }));
}

/** Rebuild the render input of a committed version; fails if an original it references changed or vanished. */
export function versionRenderInput(deps: Deps, versionId: string): RenderInput {
  const version = deps.repo.getVersion(versionId);
  if (!version || version.kind !== 'export' || !version.md_sha || !version.edits_json) {
    throw new Error(`Export version ${versionId} is missing`);
  }
  const markdown = deps.repo.getBlob(version.md_sha);
  if (markdown === undefined) throw new Error(`Text of export version ${versionId} is missing`);
  const docId = version.doc_id;
  const entries = JSON.parse(version.edits_json) as Manifest['images'];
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
  deps: Deps & { queue: JobQueue; rendererVersion: string },
  { docId, force = false }: { docId: string; force?: boolean },
): Promise<Job> {
  const { versionId, manifestSha } = commitExportVersion(deps, docId);
  const cacheKey = exportCacheKey(manifestSha, deps.rendererVersion);
  return deps.queue.enqueue({ docId, versionId, cacheKey, force });
}
