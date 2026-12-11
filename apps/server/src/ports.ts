import type { EditLayer, ImageInfo, ImageMime } from '@snapdoc/contracts';

export interface DocRow {
  id: string;
  title: string;
  rev: number;
  md_sha: string;
  updated_at: string;
}

export type VersionKind = 'auto' | 'manual' | 'export' | 'restore' | 'import' | 'conflict';

export interface NewVersion {
  id: string;
  docId: string;
  parentId?: string | null;
  kind: VersionKind;
  label?: string | null;
  mdSha: string;
  createdAt: string;
}

export interface EditRow {
  layer_sha: string;
  updated_at: string;
}

export interface MetaRepo {
  /** List document rows in id order. */
  listDocs(): DocRow[];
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
  /** Look up the current edit layer reference for an image. */
  getEdit(docId: string, name: string): EditRow | undefined;
  /** Return layer hashes keyed by image name for a document. */
  editShas(docId: string): Map<string, string>;
  /** Set the current edit layer reference for an image. */
  upsertEdit(docId: string, name: string, layerSha: string, updatedAt: string): void;
  /** Remove the current edit layer reference for an image. */
  deleteEdit(docId: string, name: string): void;
  /** Insert a new version of a document. */
  insertVersion(version: NewVersion): void;
  /** Find a version id by document, markdown hash and kind. */
  findVersion(docId: string, mdSha: string, kind: VersionKind): string | undefined;
  /** Count a document's versions of the given kind. */
  countVersions(docId: string, kind: VersionKind): number;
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
}

export interface RenderImage {
  name: string;
  mime: ImageMime;
  width: number;
  height: number;
  sha256: string;
  layer: EditLayer | null;
  /** The renderer aborts the signal when it gives up on the render (deadline). */
  bytes: (signal?: AbortSignal) => Promise<Buffer>;
}

export interface RenderOptions {
  pageSize: 'A4';
}

export interface RenderedPdf {
  bytes: Buffer;
  pages: number;
}

export interface Renderer {
  /** Render a PDF from the supplied content, images and options. */
  renderPdf(input: RenderInput): Promise<RenderedPdf>;
  close?(): Promise<void>;
}

export type JobState = 'queued' | 'rendering' | 'done' | 'failed' | 'canceled';

export interface NewJob {
  docId: string;
  versionId: string;
  cacheKey: string;
}

export interface Job extends NewJob {
  id: string;
  state: JobState;
}

export interface JobStore {
  /** Persist a new job. */
  insert(job: Job): void;
  /** Look up a persisted job by id. */
  get(jobId: string): Job | undefined;
  /** Atomically mark the next queued job as rendering and return it, if present. */
  claimNextQueued(): Job | undefined;
  /** Set the persisted state of a job. */
  update(jobId: string, state: JobState): void;
  /** Reset interrupted rendering jobs to queued during startup. */
  requeueRendering(): void;
}

export interface JobQueue {
  /** Enqueue an export or return the existing job for the cache key. */
  enqueue(input: NewJob): Job;
  /** Look up a job by id. */
  get(jobId: string): Job | undefined;
  /** Listen for job changes and return a function that removes the listener. */
  subscribe(listener: (job: Job) => void): () => void;
}

export interface Deps {
  repo: MetaRepo;
  docs: DocFiles;
  images: ImageFiles;
  clock: Clock;
  ids: Ids;
  renderer?: Renderer;
}
