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
  exports: () => '/api/exports',
  exportsOf: (docId: DocId) => `/api/exports?docId=${enc(docId)}`,
  export: (jobId: string) => `/api/exports/${enc(jobId)}`,
  exportPdf: (jobId: string) => `/api/exports/${enc(jobId)}/pdf`,
  events: () => '/api/events',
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
