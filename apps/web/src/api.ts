/**
 * Typed HTTP client. The only place the web app builds URLs or parses responses.
 * Every response is validated with the shared zod contracts.
 */
import {
  AI_HEADER,
  api,
  ApiErrorSchema,
  CreateVersionResponseSchema,
  DocDetailSchema,
  RedactionResponseSchema,
  ReplaceImageResponseSchema,
  RestoreResponseSchema,
  VersionDetailSchema,
  type RedactionResponse,
  type ReplaceImageRequest,
  type ReplaceImageResponse,
  VersionSummarySchema,
  type CreateVersionRequest,
  type CreateVersionResponse,
  type RestoreResponse,
  type VersionDetail,
  type VersionSummary,
  DocSummarySchema,
  EditLayerSchema,
  etagForRev,
  ExportAcceptedSchema,
  ExportJobSchema,
  ImageInfoSchema,
  SaveConflictSchema,
  SaveDocResponseSchema,
  SaveEditResponseSchema,
  type DocDetail,
  type DocId,
  type DocSummary,
  type EditLayer,
  type ExportAccepted,
  type ExportJob,
  type ImageInfo,
  type ImageName,
  type SaveConflict,
  type SaveDocResponse,
  type SaveEditResponse,
} from '@snapdoc/contracts';
import { z } from 'zod';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function fail(res: Response): Promise<never> {
  let code = 'http_error';
  let message = `${res.status} ${res.statusText}`;
  try {
    const body = ApiErrorSchema.safeParse(await res.json());
    if (body.success) ({ error: code, message } = body.data);
  } catch {
    /* non-JSON error body */
  }
  throw new ApiError(res.status, code, message);
}

async function json<T>(res: Response, schema: z.ZodType<T>): Promise<T> {
  if (!res.ok) await fail(res);
  return schema.parse(await res.json());
}

export const createGuide = () => fetch(api.docs(), { method: 'POST' }).then(r => json(r, DocDetailSchema));
export const trashedGuides = () => fetch(api.docs() + '?trash=1').then(r => json(r, z.array(DocSummarySchema)));
export const setGuideTrash = (id: DocId, hidden: boolean) =>
  fetch(api.doc(id) + '/trash', { method: hidden ? 'PUT' : 'DELETE' }).then(r => json(r, DocSummarySchema));

export function listDocs(): Promise<DocSummary[]> {
  return fetch(api.docs()).then((r) => json(r, z.array(DocSummarySchema)));
}

export function getDoc(id: DocId): Promise<DocDetail> {
  return fetch(api.doc(id), { cache: 'no-store' }).then((r) => json(r, DocDetailSchema));
}

export type SaveResult =
  | { ok: true; value: SaveDocResponse }
  | { ok: false; conflict: SaveConflict };

/**
 * PUT the markdown, conditional on `baseRev`.
 * `keepalive: true` lets the request outlive the page (used by the pagehide flush;
 * browsers cap keepalive bodies at 64 KiB, so callers pass it only for small docs).
 */
export async function saveDoc(
  id: DocId,
  markdown: string,
  baseRev: number,
  opts: { keepalive?: boolean } = {},
): Promise<SaveResult> {
  const res = await fetch(api.doc(id), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'If-Match': etagForRev(baseRev) },
    body: JSON.stringify({ markdown }),
    keepalive: opts.keepalive ?? false,
  });
  if (res.status === 409) return { ok: false, conflict: SaveConflictSchema.parse(await res.json()) };
  return { ok: true, value: await json(res, SaveDocResponseSchema) };
}

export function listImages(id: DocId): Promise<ImageInfo[]> {
  return fetch(api.images(id)).then((r) => json(r, z.array(ImageInfoSchema)));
}

/**
 * Calls back (with the document id) after a request of this tab changed which images a document
 * holds or what they are: an upload, a swap, a restore. Whoever caches the image list (annotate/
 * imageInfo.ts) drops its copy here, so no caller of those functions has to remember to.
 */
const imagesChangedListeners = new Set<(id: DocId) => void>();
export function onImagesChanged(listener: (id: DocId) => void): () => void {
  imagesChangedListeners.add(listener);
  return () => imagesChangedListeners.delete(listener);
}
function imagesChanged(id: DocId): void {
  for (const listener of [...imagesChangedListeners]) listener(id);
}

export function uploadImage(id: DocId, file: Blob): Promise<ImageInfo> {
  return fetch(api.images(id), {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  })
    .then((r) => json(r, ImageInfoSchema))
    .then((info) => (imagesChanged(id), info));
}

/**
 * Swap the screenshot `name` for the already uploaded `request.to`, carrying `request.layer`
 * (reprojected onto the new pixels) with it, in one server transaction. Throws ApiError: 404
 * unknown doc or image, 409 `conflict` (the document moved on since `baseRev`), 422.
 */
export async function replaceImage(id: DocId, name: ImageName, request: ReplaceImageRequest): Promise<ReplaceImageResponse> {
  const res = await fetch(`${api.image(id, name)}/replace`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (res.status === 409) throw new ApiError(409, 'conflict', 'The document changed somewhere else. Reload it, then swap the screenshot again.');
  const result = await json(res, ReplaceImageResponseSchema);
  imagesChanged(id);
  return result;
}

/** URL of the original bytes. */
export function imageUrl(id: DocId, name: ImageName): string {
  return api.image(id, name);
}

/** The image's edit layer, or null when it has none. */
export async function getEdit(id: DocId, name: ImageName): Promise<EditLayer | null> {
  const res = await fetch(api.edit(id, name) + '?optional=1', { cache: 'no-store' });
  if (res.status === 204) return null;
  return json(res, EditLayerSchema);
}

export function putEdit(
  id: DocId,
  name: ImageName,
  layer: EditLayer,
  opts: { keepalive?: boolean } = {},
): Promise<SaveEditResponse> {
  return fetch(api.edit(id, name), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(layer),
    keepalive: opts.keepalive ?? false,
  }).then((r) => json(r, SaveEditResponseSchema));
}

export async function deleteEdit(id: DocId, name: ImageName): Promise<void> {
  const res = await fetch(api.edit(id, name), { method: 'DELETE' });
  if (!res.ok && res.status !== 404) await fail(res);
}

/**
 * Suggested redaction boxes for an image (server-side OCR of the original). Throws ApiError:
 * 503 `ocr_unavailable`, 429 `busy`, 502 `ocr_failed`, 404.
 */
export function suggestRedactions(id: DocId, name: ImageName, signal?: AbortSignal): Promise<RedactionResponse> {
  // No body and no Content-Type: Fastify would reject an empty JSON body. The custom header is the
  // server's same-origin check (a cross-site page cannot send it without a preflight).
  return fetch(api.redactions(id, name), { method: 'POST', signal, headers: { [AI_HEADER]: '1' } }).then((r) =>
    json(r, RedactionResponseSchema),
  );
}

// --- Exports (async PDF jobs) ------------------------------------------------------------

/**
 * Queue a PDF export of the document as saved on the server. 202 with the new job; throws
 * ApiError on failure (404 unknown doc, 422 `unexportable_edit`, 429 `queue_full`).
 */
export function requestExport(docId: DocId, opts: { force?: boolean } = {}): Promise<ExportAccepted> {
  return fetch(api.exports(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ docId, ...(opts.force ? { force: true } : {}) }),
  }).then((r) => json(r, ExportAcceptedSchema));
}

/** The document's export jobs, newest first. */
export function listExports(docId: DocId): Promise<ExportJob[]> {
  return fetch(api.exportsOf(docId), { cache: 'no-store' }).then((r) => json(r, z.array(ExportJobSchema)));
}

/** URL of a finished job's PDF. */
export function exportPdfUrl(jobId: string): string {
  return api.exportPdf(jobId);
}

// --- Version history ------------------------------------------------------------------------

/** The document's versions, newest first. */
export function listVersions(docId: DocId): Promise<VersionSummary[]> {
  return fetch(api.versions(docId), { cache: 'no-store' }).then((r) => json(r, z.array(VersionSummarySchema)));
}

/** One version with its diff against the current document. */
export function getVersion(docId: DocId, versionId: string): Promise<VersionDetail> {
  return fetch(api.version(docId, versionId), { cache: 'no-store' }).then((r) => json(r, VersionDetailSchema));
}

/** Version the document as the server holds it now; `created` is false when nothing changed since the newest version. */
export function createVersion(docId: DocId, request: CreateVersionRequest): Promise<CreateVersionResponse> {
  return fetch(api.versions(docId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  }).then((r) => json(r, CreateVersionResponseSchema));
}

/** Restore a version (text and image edits). Restore `undoVersionId` of the result to undo it. */
export function restoreVersion(docId: DocId, versionId: string): Promise<RestoreResponse> {
  return fetch(api.restoreVersion(docId, versionId), { method: 'POST' })
    .then((r) => json(r, RestoreResponseSchema))
    .then((result) => (imagesChanged(docId), result));
}
