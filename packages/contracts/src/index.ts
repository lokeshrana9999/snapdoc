/**
 * API contracts shared by apps/web and apps/server.
 *
 * Every HTTP payload is defined here once, as a zod schema plus its inferred type.
 * The server validates requests with these schemas; the web client parses responses with them.
 * Paths are built only through `api` below, so a route rename is a one-line change.
 */
import { z } from 'zod';

export * from './ai';

// ---------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------

/** Document id: the folder name under data/docs, e.g. "03-checkout-visual-audit". */
export const DocIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export type DocId = z.infer<typeof DocIdSchema>;

/** Image file name inside a document's images/ folder, e.g. "billing-redaction-screen.png". No paths. */
export const ImageNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/)
  .refine((n) => !n.includes('..'), 'no ".." in image names');
export type ImageName = z.infer<typeof ImageNameSchema>;

/** Markdown keeps images as `./images/<name>`. Returns the name, or null for any other src. */
export function imageNameFromSrc(src: string): ImageName | null {
  const m = /^\.\/images\/([^/?#]+)$/.exec(src);
  if (!m || !m[1]) return null;
  const parsed = ImageNameSchema.safeParse(decodeURIComponent(m[1]));
  return parsed.success ? parsed.data : null;
}

export function srcFromImageName(name: ImageName): string {
  return `./images/${name}`;
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export const DocSummarySchema = z.object({
  id: DocIdSchema,
  /** First H1 of the markdown, else the id. */
  title: z.string(),
  /** Monotonic revision. Bumped only when the markdown bytes change. */
  rev: z.number().int().nonnegative(),
  updatedAt: z.string(),
});
export type DocSummary = z.infer<typeof DocSummarySchema>;

export const DocDetailSchema = DocSummarySchema.extend({
  markdown: z.string(),
});
export type DocDetail = z.infer<typeof DocDetailSchema>;

/**
 * PUT /api/docs/:id
 * Header `If-Match: "<rev>"` is required (the rev the client edited from).
 * If the markdown bytes equal the stored file, nothing is written and `written` is false.
 */
export const SaveDocRequestSchema = z.object({
  markdown: z.string().max(5_000_000),
});
export type SaveDocRequest = z.infer<typeof SaveDocRequestSchema>;

export const SaveDocResponseSchema = z.object({
  rev: z.number().int().nonnegative(),
  updatedAt: z.string(),
  written: z.boolean(),
});
export type SaveDocResponse = z.infer<typeof SaveDocResponseSchema>;

/**
 * 409 body for PUT /api/docs/:id when If-Match is stale.
 * The server has already stored the rejected markdown as a version (kind "conflict"),
 * so neither side is lost; the client decides which one to continue from.
 */
export const SaveConflictSchema = z.object({
  error: z.literal('conflict'),
  current: DocDetailSchema,
  conflictVersionId: z.string(),
});
export type SaveConflict = z.infer<typeof SaveConflictSchema>;

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

export const ImageMimeSchema = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export type ImageMime = z.infer<typeof ImageMimeSchema>;
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export const ImageInfoSchema = z.object({
  name: ImageNameSchema,
  /** Markdown src, always `./images/<name>`. */
  src: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  /** sha256 of the stored EditLayer JSON, or null when the image has no edits. */
  editSha: z.string().nullable(),
});
export type ImageInfo = z.infer<typeof ImageInfoSchema>;

/**
 * POST /api/docs/:id/images
 * Body: raw image bytes, Content-Type one of ImageMime. Max MAX_IMAGE_BYTES.
 * The stored name is content-addressed: `<first 16 hex of sha256>.<ext>`, so re-uploading
 * the same bytes returns the same name and never duplicates the file.
 * Response 201 (new) or 200 (already present): ImageInfo.
 *
 * GET /api/docs/:id/images            -> ImageInfo[]
 * GET /api/docs/:id/images/:name      -> original bytes (immutable, long cache)
 */

// ---------------------------------------------------------------------------
// Edit layers (non-destructive image edits)
// ---------------------------------------------------------------------------

/** All coordinates are in the original image's native pixel space. */
export const BoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
});
export type Box = z.infer<typeof BoxSchema>;

export const PtSchema = z.object({ x: z.number(), y: z.number() });
export type Pt = z.infer<typeof PtSchema>;

/**
 * Envelope every item satisfies. Tool-specific fields are validated by the tool registry
 * in packages/annotate, not here: unknown `type` values and unknown fields must survive
 * a load/save round trip untouched, so an older build never destroys a newer layer.
 */
export const EditItemSchema = z.looseObject({
  id: z.string().min(1),
  type: z.string().min(1),
});
export type EditItem = z.infer<typeof EditItemSchema>;

export const EditLayerSchema = z.looseObject({
  schema: z.literal(1),
  /** Identifies the original bytes this layer was drawn on. */
  source: z.object({
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  /** Integer native px window, or null for the full image. Never moves items. */
  crop: BoxSchema.nullable(),
  /** Array order is z-order (last drawn on top). */
  items: z.array(EditItemSchema),
});
export type EditLayer = z.infer<typeof EditLayerSchema>;

/**
 * GET    /api/docs/:id/edits/:name  -> EditLayer, or 404 when the image has no edits
 * PUT    /api/docs/:id/edits/:name  body EditLayer -> SaveEditResponse
 *        422 if layer.source.sha256 does not match the stored original.
 * DELETE /api/docs/:id/edits/:name  -> 204 (drops the layer: image shows as original)
 */
export const SaveEditResponseSchema = z.object({
  layerSha: z.string(),
  updatedAt: z.string(),
});
export type SaveEditResponse = z.infer<typeof SaveEditResponseSchema>;

// ---------------------------------------------------------------------------
// Health and errors
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Exports (async PDF jobs)
// ---------------------------------------------------------------------------

export const ExportJobStateSchema = z.enum(['queued', 'rendering', 'done', 'failed', 'canceled']);
export type ExportJobState = z.infer<typeof ExportJobStateSchema>;

/** Most queued jobs at once; POST /api/exports answers 429 beyond it. */
export const MAX_QUEUED_EXPORTS = 200;

/**
 * POST /api/exports  body ExportRequest -> 202 ExportAccepted
 * Commits a content-addressed version of the document (markdown + every referenced image and
 * its edit layer), then queues a render of that version. `force` bypasses the PDF cache and
 * the dedupe of identical in-flight jobs (used by the determinism and load suites).
 * 404 unknown doc, 422 unexportable edit, 429 queue full.
 */
export const ExportRequestSchema = z.object({
  docId: DocIdSchema,
  force: z.boolean().optional(),
});
export type ExportRequest = z.infer<typeof ExportRequestSchema>;

export const ExportJobSchema = z.object({
  id: z.string(),
  docId: DocIdSchema,
  versionId: z.string(),
  /** sha256(version manifest sha + renderer version + options). */
  cacheKey: z.string(),
  state: ExportJobStateSchema,
  /** Attempts started so far (1-based once rendering starts). */
  attempt: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  /** Readable error of the last failed attempt, or null. */
  error: z.string().nullable(),
  /** True when the PDF came from the cache without rendering. */
  cached: z.boolean(),
  pages: z.number().int().positive().nullable(),
  bytes: z.number().int().positive().nullable(),
  pdfSha: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  /** Wall time of the successful attempt's render, or null. */
  renderMs: z.number().nonnegative().nullable(),
});
export type ExportJob = z.infer<typeof ExportJobSchema>;

/**
 * Paper metadata frozen when an export job is accepted (phase 7.5d Paper): it never changes for
 * that job, and the PDF's brand line, title block and footer print exactly these strings.
 */
export const ExportMetaSchema = z.object({
  /** Understated brand line, e.g. "snapdoc". */
  brand: z.string().min(1).max(60),
  title: z.string().min(1).max(200),
  /** Document owner (config SNAPDOC_OWNER, default "Local workspace"). */
  owner: z.string().min(1).max(80),
  /** Short revision label derived from the export version, e.g. "r7 · 3f2a9c1". */
  revision: z.string().min(1).max(40),
  /** Explicit, unambiguous date, e.g. "12 Dec 2026" (UTC, from the export version's timestamp). */
  date: z.string().min(1).max(40),
});
export type ExportMeta = z.infer<typeof ExportMetaSchema>;

export const ExportAcceptedSchema = z.object({
  jobId: z.string(),
  job: ExportJobSchema,
});
export type ExportAccepted = z.infer<typeof ExportAcceptedSchema>;

/**
 * GET /api/events: one Server-Sent Events stream per browser tab (not per job: browsers allow
 * six HTTP/1.1 connections per host and the editor's saves need them).
 * Each message is `event: job` with an ExportJob as data. On connect the server first sends
 * the most recent jobs, so a reconnecting tab catches up.
 *
 * GET /api/exports?docId=  -> ExportJob[] (newest first, at most 50)
 * GET /api/exports/:id     -> ExportJob
 * GET /api/exports/:id/pdf -> the PDF when state is done, else 409 not_ready;
 *                            410 gone if the stored PDF was deleted (export again)
 */
export const ExportEventSchema = z.object({
  type: z.literal('job'),
  job: ExportJobSchema,
});
export type ExportEvent = z.infer<typeof ExportEventSchema>;

export const HealthSchema = z.object({
  ok: z.boolean(),
  uptimeS: z.number(),
  docs: z.number().int().nonnegative(),
  queue: z.object({
    queued: z.number().int().nonnegative(),
    running: z.number().int().nonnegative(),
    concurrency: z.number().int().positive(),
    maxQueued: z.number().int().positive(),
  }),
  /** Event-loop delay over the last sampling window (since the previous health call), in ms. */
  eventLoopLagMs: z.object({ p50: z.number(), p99: z.number(), max: z.number() }),
  /**
   * Event-loop delay since the last mark, in ms. `GET /api/health?markLag=1` starts a new mark
   * after reporting the old one; the load suite uses it to measure p99 over its run.
   */
  eventLoopLagSinceMarkMs: z.object({ p50: z.number(), p99: z.number(), max: z.number() }),
  browser: z.object({
    /** idle: not launched yet; up: connected; down: last launch failed or it disconnected. */
    state: z.enum(['idle', 'up', 'down']),
    launches: z.number().int().nonnegative(),
    pid: z.number().int().nullable(),
  }),
  memoryRssMb: z.number(),
});
export type Health = z.infer<typeof HealthSchema>;

/** Every non-2xx response except 409-conflict uses this shape. */
export const ApiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

// ---------------------------------------------------------------------------
// Version history (phase 5)
// ---------------------------------------------------------------------------

/**
 * Every version is a content-addressed snapshot: the markdown plus, for each image the text
 * draws, the original's sha256 and the edit layer's sha (the same manifest exports use).
 * Two versions with the same manifestSha show exactly the same document.
 *
 * GET  /api/docs/:id/versions               -> VersionSummary[] (newest first, at most 200)
 * POST /api/docs/:id/versions               body CreateVersionRequest -> CreateVersionResponse
 *      (201 when created; 200 with created=false when the latest version has this content)
 * GET  /api/docs/:id/versions/:vid          -> VersionDetail (compared with the current document)
 * POST /api/docs/:id/versions/:vid/restore  -> RestoreResponse. One transaction: it first
 *      records the current state, so restoring `undoVersionId` undoes the restore.
 * 404 unknown doc or version (a version of another doc counts as unknown).
 */
export const VersionKindSchema = z.enum(['auto', 'manual', 'export', 'restore', 'import', 'conflict']);
export type VersionKind = z.infer<typeof VersionKindSchema>;

/** What a screenshot swap recorded (phase 7.5d Refresh): old/new name and hash, and marks carried over. */
export const ImageReplaceStatsSchema = z.object({
  from: ImageNameSchema,
  to: ImageNameSchema,
  fromSha: z.string().regex(/^[a-f0-9]{64}$/),
  toSha: z.string().regex(/^[a-f0-9]{64}$/),
  /** Edit items carried over to the new image. */
  edits: z.number().int().nonnegative(),
});
export type ImageReplaceStats = z.infer<typeof ImageReplaceStatsSchema>;

export const VersionStatsSchema = z.object({
  words: z.number().int().nonnegative(),
  images: z.number().int().nonnegative(),
  editedImages: z.number().int().nonnegative(),
  /** Present on the version a screenshot swap created. */
  replace: ImageReplaceStatsSchema.optional(),
});
export type VersionStats = z.infer<typeof VersionStatsSchema>;

export const VersionSummarySchema = z.object({
  id: z.string(),
  docId: DocIdSchema,
  kind: VersionKindSchema,
  label: z.string().nullable(),
  createdAt: z.string(),
  /** null for text-only versions (rejected saves, rows from before phase 5). */
  manifestSha: z.string().nullable(),
  /** The version a `restore` version brought back. */
  parentId: z.string().nullable(),
  /** False when restoring brings back the text only (no image snapshot). */
  hasImages: z.boolean(),
  stats: VersionStatsSchema.nullable(),
});
export type VersionSummary = z.infer<typeof VersionSummarySchema>;

export const VersionImageSchema = z.object({
  name: ImageNameSchema,
  /** sha256 of the original when the version was taken; null if it was missing then. */
  sha256: z.string().nullable(),
  layerSha: z.string().nullable(),
  layer: EditLayerSchema.nullable(),
  /** False when today's original is not the one the version saw (the preview shows it plain). */
  originalMatches: z.boolean(),
});
export type VersionImage = z.infer<typeof VersionImageSchema>;

/** One line of a line diff. `add`: restoring brings the line back; `del`: restoring removes it. */
export const DiffLineSchema = z.object({
  op: z.enum(['eq', 'add', 'del']),
  text: z.string(),
});
export type DiffLine = z.infer<typeof DiffLineSchema>;

export const TextDiffSchema = z.object({
  lines: z.array(DiffLineSchema),
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  /** True when the texts were too large to diff line by line; `lines` is then empty. */
  truncated: z.boolean(),
});
export type TextDiff = z.infer<typeof TextDiffSchema>;

/** What restoring a version would do to one image's edits (current layer -> version layer). */
export const ImageChangeSchema = z.object({
  name: ImageNameSchema,
  /** Item counts by tool type, now and in the version. */
  before: z.record(z.string(), z.number().int()),
  after: z.record(z.string(), z.number().int()),
  /** Items (by id) only in the version, only in the current layer, or in both but different. */
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  changed: z.number().int().nonnegative(),
  cropChanged: z.boolean(),
});
export type ImageChange = z.infer<typeof ImageChangeSchema>;

export const VersionDetailSchema = z.object({
  version: VersionSummarySchema,
  markdown: z.string(),
  /** null for text-only versions. */
  images: z.array(VersionImageSchema).nullable(),
  /** current document -> this version. */
  diff: TextDiffSchema,
  /** Only images whose edits would change. */
  imageChanges: z.array(ImageChangeSchema),
});
export type VersionDetail = z.infer<typeof VersionDetailSchema>;

export const CreateVersionRequestSchema = z.object({
  kind: z.enum(['auto', 'manual']),
  label: z.string().trim().min(1).max(80).optional(),
});
export type CreateVersionRequest = z.infer<typeof CreateVersionRequestSchema>;

export const CreateVersionResponseSchema = z.object({
  version: VersionSummarySchema,
  /** False when the latest version already had this exact content (dedupe by manifest sha). */
  created: z.boolean(),
});
export type CreateVersionResponse = z.infer<typeof CreateVersionResponseSchema>;

export const RestoreResponseSchema = z.object({
  /** False when the document already matched the version: nothing was written. */
  changed: z.boolean(),
  rev: z.number().int().positive(),
  updatedAt: z.string(),
  markdown: z.string(),
  /** The `restore` version recording the new state (null when nothing changed). */
  version: VersionSummarySchema.nullable(),
  /** Restore this version to undo the restore. */
  undoVersionId: z.string(),
  /** Every image whose edit layer the restore set, with the layer it has now (null: no edits). */
  images: z.array(z.object({ name: ImageNameSchema, layer: EditLayerSchema.nullable() })),
});
export type RestoreResponse = z.infer<typeof RestoreResponseSchema>;

// ---------------------------------------------------------------------------
// Screenshot swap (phase 7.5d Refresh)
// ---------------------------------------------------------------------------

/**
 * POST /api/docs/:id/images/:name/replace  body ReplaceImageRequest -> ReplaceImageResponse
 * The new image is uploaded first (POST /api/docs/:id/images, content-addressed and immutable),
 * so the old original is never touched. In ONE transaction the server then rewrites every
 * `./images/<name>` reference in the markdown to `./images/<to>`, stores `layer` (already
 * reprojected by the client against the new pixels, source = the new image) as the new image's
 * edit layer, bumps the doc rev and records a `manual` version labelled "Replaced screenshot"
 * whose stats carry `replace`. Restoring an older version brings back the old image and marks.
 * 404 unknown doc or image, 409 rev mismatch (SaveConflict), 422 layer source does not match `to`
 * or the markdown does not reference `name`.
 */
export const ReplaceImageRequestSchema = z.object({
  to: ImageNameSchema,
  layer: EditLayerSchema.nullable(),
  baseRev: z.number().int().nonnegative(),
});
export type ReplaceImageRequest = z.infer<typeof ReplaceImageRequestSchema>;

export const ReplaceImageResponseSchema = z.object({
  rev: z.number().int().positive(),
  updatedAt: z.string(),
  markdown: z.string(),
  version: VersionSummarySchema,
  /** Restore this version to undo the swap. */
  undoVersionId: z.string(),
  replace: ImageReplaceStatsSchema,
  /** References rewritten in the markdown (>= 1). */
  references: z.number().int().positive(),
});
export type ReplaceImageResponse = z.infer<typeof ReplaceImageResponseSchema>;

// ---------------------------------------------------------------------------
// Smart redaction (phase 6)
// ---------------------------------------------------------------------------

/** What a suggested redaction covers. The matched text itself never leaves the server. */
export const RedactionKindSchema = z.enum(['email', 'iban', 'card', 'tax_id', 'secret', 'phone']);
export type RedactionKind = z.infer<typeof RedactionKindSchema>;

export const RedactionSuggestionSchema = z.object({
  /** Stable within one response (kind + box), so the UI can key and dismiss suggestions. */
  id: z.string().min(1),
  kind: RedactionKindSchema,
  /** Native image px, padded around the matched words and clamped to the image. */
  box: BoxSchema,
});
export type RedactionSuggestion = z.infer<typeof RedactionSuggestionSchema>;

/**
 * POST /api/docs/:id/images/:name/redactions -> RedactionResponse
 * Runs local OCR on the ORIGINAL image and pattern-matches the text. 404 unknown doc/image,
 * 503 `ocr_unavailable` when OCR is switched off (OCR_ADAPTER=none), 429 `busy` when OCR is full.
 */
export const RedactionResponseSchema = z.object({
  /** sha256 of the original the boxes belong to. */
  sha256: z.string(),
  suggestions: z.array(RedactionSuggestionSchema),
  /** OCR time in ms (0 when served from the cache). */
  ms: z.number().nonnegative(),
});
export type RedactionResponse = z.infer<typeof RedactionResponseSchema>;

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const enc = encodeURIComponent;

export const api = {
  health: () => '/api/health',
  docs: () => '/api/docs',
  doc: (id: DocId) => `/api/docs/${enc(id)}`,
  images: (id: DocId) => `/api/docs/${enc(id)}/images`,
  image: (id: DocId, name: ImageName) => `/api/docs/${enc(id)}/images/${enc(name)}`,
  edit: (id: DocId, name: ImageName) => `/api/docs/${enc(id)}/edits/${enc(name)}`,
  redactions: (id: DocId, name: ImageName) => `/api/docs/${enc(id)}/images/${enc(name)}/redactions`,
  exports: () => '/api/exports',
  exportsOf: (docId: DocId) => `/api/exports?docId=${enc(docId)}`,
  export: (jobId: string) => `/api/exports/${enc(jobId)}`,
  exportPdf: (jobId: string) => `/api/exports/${enc(jobId)}/pdf`,
  events: () => '/api/events',
  versions: (id: DocId) => `/api/docs/${enc(id)}/versions`,
  version: (id: DocId, versionId: string) => `/api/docs/${enc(id)}/versions/${enc(versionId)}`,
  restoreVersion: (id: DocId, versionId: string) => `/api/docs/${enc(id)}/versions/${enc(versionId)}/restore`,
  ai: {
    status: () => '/api/ai/status',
    refresh: () => '/api/ai/status/refresh',
    run: () => '/api/ai/run',
  },
} as const;

/** If-Match / ETag value for a revision. */
export function etagForRev(rev: number): string {
  return `"${rev}"`;
}

export function revFromIfMatch(header: string | undefined): number | null {
  if (!header) return null;
  const m = /^(?:W\/)?"?(\d+)"?$/.exec(header.trim());
  return m && m[1] ? Number(m[1]) : null;
}
