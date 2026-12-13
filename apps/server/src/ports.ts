import { createHash } from 'node:crypto';
import type {
  AiAnyFeature, AiErrorCode, AiProvider, AiStatus, Box, EditLayer, ExportJob, ExportJobState, ExportMeta, ImageInfo, ImageMime, VersionKind,
} from '@snapdoc/contracts';

export type { VersionKind } from '@snapdoc/contracts';

export interface DocRow {
  id: string;
  title: string;
  rev: number;
  md_sha: string;
  updated_at: string;
}

export interface NewVersion {
  id: string;
  docId: string;
  parentId?: string | null;
  kind: VersionKind;
  label?: string | null;
  /** Blob holding the text: kind 'md' (UTF-8) or 'raw-b64' (bytes that were not valid UTF-8). */
  mdSha: string;
  createdAt: string;
  /** sha256 of the canonical version manifest; null for text-only versions. */
  manifestSha?: string | null;
  /** JSON of the manifest's image list; null for text-only versions. */
  editsJson?: string | null;
  /** JSON of VersionStats. */
  statsJson?: string | null;
}

export interface VersionRow {
  id: string;
  doc_id: string;
  parent_id: string | null;
  kind: VersionKind;
  label: string | null;
  md_sha: string | null;
  manifest_sha: string | null;
  edits_json: string | null;
  stats_json: string | null;
  created_at: string;
}

/**
 * Immutable version rows of every document. Shares the connection (and so the transactions) of
 * MetaRepo: a version insert inside `repo.transaction` commits or rolls back with it.
 */
export interface VersionStore {
  /** Insert a new version of a document. */
  insert(version: NewVersion): void;
  /** Look up a version by id. */
  get(id: string): VersionRow | undefined;
  /** Find a version id by document, markdown hash and kind. */
  find(docId: string, mdSha: string, kind: VersionKind): string | undefined;
  /** Oldest version of a document with this manifest hash and kind. */
  findByManifest(docId: string, manifestSha: string, kind: VersionKind): VersionRow | undefined;
  /** The document's newest version (by creation time, then insertion order), if any. */
  latest(docId: string): VersionRow | undefined;
  /** The document's versions, newest first. */
  list(docId: string, limit: number): VersionRow[];
  /** Count a document's versions of the given kind. */
  count(docId: string, kind: VersionKind): number;
}

/** Told when a document's content (text or an image edit) changed; drives idle auto-versions. */
export interface ChangeListener {
  changed(docId: string): void;
}

/** Timers behind a port so idle auto-versions are testable without waiting. */
export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface EditRow {
  layer_sha: string;
  updated_at: string;
}

export interface MetaRepo {
  /** List document rows in id order. */
  listDocs(): DocRow[];
  trashedIds(): Set<string>;
  setTrashed(id: string, hidden: boolean): void;
  /** Look up a document by id. */
  getDoc(id: string): DocRow | undefined;
  /** Count all document rows. */
  countDocs(): number;
  /** Insert a new document row. */
  insertDoc(row: DocRow): void;
  /** Update an existing document row. */
  updateDoc(row: DocRow): void;
  /** Store content by hash if that hash is absent. */
  putBlob(sha: string, kind: string, content: string): void;
  /** Look up stored content by hash. */
  getBlob(sha: string): string | undefined;
  /** Look up stored content and its kind by hash. */
  getBlobEntry(sha: string): { kind: string; content: string } | undefined;
  /** Look up the current edit layer reference for an image. */
  getEdit(docId: string, name: string): EditRow | undefined;
  /** Return layer hashes keyed by image name for a document. */
  editShas(docId: string): Map<string, string>;
  /** Set the current edit layer reference for an image. */
  upsertEdit(docId: string, name: string, layerSha: string, updatedAt: string): void;
  /** Remove the current edit layer reference for an image. */
  deleteEdit(docId: string, name: string): void;
  /** Run a synchronous operation in a repository transaction and return its result. */
  transaction<T>(fn: () => T): T;
}

export interface DocFiles {
  /** Read the original markdown bytes, or return undefined if the file is missing. */
  readMarkdown(docId: string): Buffer | undefined;
  /** Check whether the document's markdown file exists. */
  exists(docId: string): boolean;
  /** Atomically replace the document's markdown file. */
  writeMarkdown(docId: string, bytes: Buffer): void;
  /** List the names of the folders under the documents directory. */
  listFolders(): string[];
  /** Clear interrupted copies and atomically install missing seed document folders. */
  seedFrom(seedDir: string): void;
  /**
   * Edit layers shipped with a seeded document: `<doc>/edits/<image name>.json`, sorted by image
   * name. Imported once, when the document is first loaded; afterwards the database owns them.
   */
  readLayerSeeds(docId: string): { name: string; json: string }[];
}

export interface OriginalImage {
  info: Omit<ImageInfo, 'editSha'>;
  mime: ImageMime;
}

export interface ImageFiles {
  /** Check whether the document's images folder exists. */
  hasDirectory(docId: string): boolean;
  /** Find and probe an exact-case original, caching metadata by file mtime and size. */
  find(docId: string, name: string): OriginalImage | undefined;
  /** List probed originals for a document in name order. */
  list(docId: string): OriginalImage[];
  /** Atomically write an absent original and return whether it already existed. */
  writeIfAbsent(docId: string, name: string, bytes: Buffer): boolean;
  /** Read the bytes of an original previously resolved by find. */
  read(docId: string, name: string): Buffer;
  /** Same as read, without blocking the event loop. */
  readAsync(docId: string, name: string): Promise<Buffer>;
}

export interface Clock {
  /** Return the current time. */
  now(): Date;
}

export interface Ids {
  /** Generate a new UUID. */
  uuid(): string;
}

export interface RenderInput {
  docId: string;
  markdown: string;
  images: RenderImage[];
  createdAt: string;
  options: RenderOptions;
  /**
   * Paper metadata frozen when the export job was accepted (brand line, title block, footer).
   * Absent for renders that are not export jobs (no footer metadata, just "Page X of Y").
   */
  meta?: ExportMeta;
}

export interface RenderImage {
  name: string;
  mime: ImageMime;
  width: number;
  height: number;
  sha256: string;
  layer: EditLayer | null;
  /**
   * The original's bytes. Not verified: a Renderer must check them against `sha256` (use
   * verifiedBytes) so a file swapped after the export was requested never reaches a PDF.
   * The renderer aborts the signal when it gives up on the render (deadline). Each call returns
   * a fresh Buffer the caller owns (a renderer may transfer it to another thread).
   */
  bytes: (signal?: AbortSignal) => Promise<Buffer>;
}

/** An image's bytes, rejecting with a readable error if they no longer match its sha256. */
export async function verifiedBytes(image: Pick<RenderImage, 'name' | 'sha256' | 'bytes'>, signal?: AbortSignal): Promise<Buffer> {
  const bytes = await image.bytes(signal);
  if (createHash('sha256').update(bytes).digest('hex') !== image.sha256) {
    throw new Error(`Image "${image.name}" changed during export`);
  }
  return bytes;
}

export interface RenderOptions {
  pageSize: 'A4';
}

export interface RenderedPdf {
  bytes: Buffer;
  pages: number;
  /** sha256 of bytes, when the renderer already computed it (off the event loop). */
  sha256?: string;
}

export interface BrowserStatus {
  /** idle: not launched yet; up: connected; down: last launch failed or it disconnected. */
  state: 'idle' | 'up' | 'down';
  launches: number;
  pid: number | null;
}

export interface Renderer {
  /** Render a PDF from the supplied content, images and options. */
  renderPdf(input: RenderInput): Promise<RenderedPdf>;
  close?(): Promise<void>;
  /** Browser process state for /api/health. */
  status?(): BrowserStatus;
  /** Changes whenever output bytes could change (engine, post-step); part of the cache key. */
  readonly version?: string;
}

// ---------------------------------------------------------------------------
// Export jobs (phase 4)
// ---------------------------------------------------------------------------

/**
 * The job as the HTTP contract describes it. Its Paper metadata (ExportMeta) is stored beside it
 * (NewJob.meta, JobStore.metaOf) and stays server-side: it is not part of ExportJobSchema.
 */
export type Job = ExportJob;
export type JobState = ExportJobState;

/** A job as first persisted, before any attempt. */
export interface NewJob {
  id: string;
  docId: string;
  versionId: string;
  cacheKey: string;
  maxAttempts: number;
  createdAt: string;
  /** Paper metadata frozen at acceptance; never rewritten. Absent for jobs created before 7.5d. */
  meta?: ExportMeta;
}

export interface JobResult {
  pages: number;
  bytes: number;
  pdfSha: string;
  /** Render wall time; null for a cache hit. */
  renderMs: number | null;
}

export interface JobStore {
  /** Persist a new queued job (attempt 0, runnable now). */
  insert(job: NewJob): Job;
  /** Persist a job that finished from the cache without rendering (state done, cached true). */
  insertCached(job: NewJob, result: JobResult, finishedAt: string): Job;
  /** Look up a job by id. */
  get(jobId: string): Job | undefined;
  /** The Paper metadata frozen with the job, if it has any. */
  metaOf(jobId: string): ExportMeta | undefined;
  /** The newest inserted jobs first, optionally for one document. */
  recent(limit: number, docId?: string): Job[];
  /** The oldest queued or rendering job for this cache key, if any (dedupe). */
  findActive(cacheKey: string): Job | undefined;
  /** The newest done job for this cache key, if any (its result describes the cached PDF). */
  lastDone(cacheKey: string): Job | undefined;
  /** Count queued and rendering jobs. */
  counts(): { queued: number; rendering: number };
  /**
   * Atomically take the oldest queued job whose retry time has come (notBefore <= now),
   * mark it rendering, increment its attempt, set startedAt = now, and return it.
   */
  claimNext(now: string): Job | undefined;
  /** Put a failed attempt back in the queue, runnable from notBefore. Records the error. */
  retry(jobId: string, error: string, notBefore: string): Job;
  /** Finish a job successfully; clears the error. */
  complete(jobId: string, result: JobResult, finishedAt: string): Job;
  /** Fail a job for good. */
  fail(jobId: string, error: string, finishedAt: string): Job;
  /** Startup: every rendering job (its process died) goes back to queued, runnable now. Returns how many. */
  requeueRendering(now?: string): number;
  /** Earliest notBefore among queued jobs, if any; the queue sets a timer for it. */
  nextRunnableAt(): string | undefined;
}

/** Finished PDFs, addressed by cache key. */
export interface ExportFiles {
  /** Whether a finished PDF exists for the key. */
  has(cacheKey: string): Promise<boolean>;
  /** Atomically write the PDF for the key (temp file + rename). */
  write(cacheKey: string, bytes: Buffer): Promise<void>;
  /** Read the PDF for the key, or undefined if absent. */
  read(cacheKey: string): Promise<Buffer | undefined>;
}

export interface ExportEvent {
  type: 'job';
  job: Job;
}

/** Fan-out of job changes to every listener (the SSE transport is one). */
export interface EventStream {
  /** Deliver an event to every current listener; a throwing listener does not affect the others. */
  publish(event: ExportEvent): void;
  /** Add a listener; returns a function that removes it. */
  subscribe(listener: (event: ExportEvent) => void): () => void;
}

export interface QueueStats {
  queued: number;
  running: number;
  concurrency: number;
  maxQueued: number;
}

export interface EnqueueInput {
  docId: string;
  versionId: string;
  cacheKey: string;
  /** Skip the cache and the in-flight dedupe. */
  force: boolean;
  /** Paper metadata frozen now; the cache key already covers it. */
  meta?: ExportMeta;
}

export interface JobQueue {
  /**
   * Queue a render of a committed version. Returns the existing job for the same cache key when
   * one is queued or rendering (unless forced), a done job at once on a cache hit, and throws
   * DomainError('queue_full') when the queued limit is reached.
   */
  enqueue(input: EnqueueInput): Promise<Job>;
  /** Look up a job by id. */
  get(jobId: string): Job | undefined;
  /** The newest jobs first, optionally for one document. */
  recent(limit: number, docId?: string): Job[];
  stats(): QueueStats;
  /** Requeue interrupted jobs and start working. Call once after construction. */
  start(): void;
  /** Stop taking jobs and wait for running attempts to settle; they stay rendering for the next boot. */
  stop(): Promise<void>;
}

/** Event-loop delay of this process. */
export interface LagMonitor {
  /** p50, p99 and max in ms over the window since the previous call. */
  sample(): LagStats;
  /** Stats since the last mark (or since start), without resetting them. */
  sinceMark(): LagStats;
  /** Start a new since-mark measurement (eg at the start of a load run). */
  mark(): void;
}

export interface LagStats {
  p50: number;
  p99: number;
  max: number;
}

// ---------------------------------------------------------------------------
// Inline AI (phase 4.5). Adapters: adapters/ai-claude-cli.ts, ai-fake.ts, ai-none.ts.
// The AI port has no access to documents, versions or exports: it only turns text into text.
// ---------------------------------------------------------------------------

export interface AiRequest {
  runId: string;
  feature: AiAnyFeature;
  /** Model alias, eg "haiku" (server-controlled; AI_MODEL overrides). */
  model: string;
  /** Static, server-owned system instruction for the feature. Never contains user text. */
  system: string;
  /** The user message (JSON envelope around the selection). Sent on stdin only, never in argv. */
  user: string;
  timeouts: AiTimeouts;
}

export interface AiTimeouts {
  /** First stdout event. */
  firstByteMs: number;
  /** Longest gap between stdout events. */
  idleMs: number;
  /** Whole run. */
  totalMs: number;
}

export type AiChunk =
  | { type: 'text'; delta: string }
  | { type: 'result'; text: string; durationMs: number; model?: string };

/** Thrown (or rejected) by AiPort.stream; the code reaches the client as a terminal SSE error. */
export class AiError extends Error {
  constructor(readonly code: AiErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'AiError';
  }
}

export interface AiPort {
  readonly provider: AiProvider;
  /** Availability. Adapters cache it; `force` re-probes. Never rejects: failures map to a reason. */
  status(opts?: { force?: boolean }): Promise<AiStatus>;
  /**
   * Run one request. Yields zero or more `text` chunks then exactly one `result`, or throws AiError.
   * Aborting `signal` stops the run (child processes killed) and throws AiError('canceled').
   */
  stream(req: AiRequest, signal: AbortSignal): AsyncIterable<AiChunk>;
  /** Kill every child process and refuse new runs. Idempotent. */
  dispose(): Promise<void>;
}

// ---------------------------------------------------------------------------
// OCR for smart redaction (phase 6). Adapters: adapters/ocr-tesseract.ts, ocr-fake.ts, ocr-none.ts.
// The port only turns image bytes into words with boxes; pattern matching is services/redact.
// ---------------------------------------------------------------------------

export interface OcrWord {
  text: string;
  /** Native image px of the image passed in. */
  box: Box;
}

export interface OcrLine {
  words: OcrWord[];
}

export interface OcrResult {
  width: number;
  height: number;
  lines: OcrLine[];
}

/** Thrown by OcrPort.recognize; `unavailable` maps to 503, `busy` to 429, `failed` to 500. */
export class OcrError extends Error {
  constructor(readonly code: 'unavailable' | 'busy' | 'failed', message?: string) {
    super(message ?? code);
    this.name = 'OcrError';
  }
}

export interface OcrPort {
  readonly name: string;
  /** Words and boxes in an encoded image (PNG/JPEG/WebP bytes). Rejects with OcrError. */
  recognize(image: Buffer, size: { width: number; height: number }): Promise<OcrResult>;
  /** Stop any worker. Idempotent. */
  close(): Promise<void>;
}

export interface Deps {
  repo: MetaRepo;
  versions: VersionStore;
  /** Told after every saved change; absent means no idle auto-versions. */
  changes?: ChangeListener;
  docs: DocFiles;
  images: ImageFiles;
  clock: Clock;
  ids: Ids;
  renderer?: Renderer;
}

/** What the export, events and health routes need on top of Deps. */
export interface AppDeps extends Deps {
  queue: JobQueue;
  events: EventStream;
  exportFiles: ExportFiles;
  lag: LagMonitor;
  /** Renderer.version, or 'unknown'; part of every cache key. */
  rendererVersion: string;
}
