/**
 * Export jobs known to this tab, keyed by id, plus whether the tray is open. A vanilla Zustand
 * store so tests run it in Node.
 *
 * Job updates reach the tab from several places that can race: the POST response, the list fetch,
 * the SSE stream (including the replay of recent jobs on every reconnect). `upsert` therefore keeps
 * the newer state: a job never moves backwards, so a late 'rendering' event cannot overwrite 'done'.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { DocId, ExportJob, ExportJobState } from '@snapdoc/contracts';

const RANK: Record<ExportJobState, number> = { queued: 0, rendering: 1, done: 2, failed: 2, canceled: 2 };

export const isTerminal = (state: ExportJobState): boolean => RANK[state] === 2;

/**
 * Position of a job update on its one-way path. The server increments `attempt` when it claims a
 * job, so the sequence is queued(0), rendering(1), [queued(1) retry, rendering(2), ...], terminal.
 * rendering(a) = 2a-1, queued(a) = 2a, terminal last.
 */
function position(job: ExportJob): number {
  if (isTerminal(job.state)) return Number.POSITIVE_INFINITY;
  return job.state === 'rendering' ? 2 * job.attempt - 1 : 2 * job.attempt;
}

/**
 * True when `incoming` should replace `current`: it is at the same or a later position, so a
 * repeated event refreshes the data and a stale one (eg a late 'rendering' after 'done') is ignored.
 */
export function isNewer(incoming: ExportJob, current: ExportJob): boolean {
  return position(incoming) >= position(current);
}

/** Every field of two jobs is equal (a replayed event carries the same data). */
export function sameJob(a: ExportJob, b: ExportJob): boolean {
  if (a === b) return true;
  for (const key of Object.keys(a) as (keyof ExportJob)[]) if (a[key] !== b[key]) return false;
  return Object.keys(b).length === Object.keys(a).length;
}

/** Newest first: by createdAt, then id, so the order is stable. A negative result puts `a` before `b`. */
function byNewest(a: ExportJob, b: ExportJob): number {
  return a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1;
}

/** The jobs of each document, newest first. A document's array changes only when one of its jobs does. */
export type JobsByDoc = Record<string, readonly ExportJob[]>;

export const NO_JOBS: readonly ExportJob[] = Object.freeze([]);

export interface ExportsState {
  jobs: Record<string, ExportJob>;
  /** `jobs` grouped by document and sorted, kept up to date by every merge (see `jobsForDoc`). */
  byDoc: JobsByDoc;
  /** Whether the tray panel is expanded. */
  open: boolean;
  upsert(job: ExportJob): void;
  upsertMany(jobs: readonly ExportJob[]): void;
  /** A job this tab just asked for was accepted: record it and open the tray, in one update. */
  accept(job: ExportJob): void;
  setOpen(open: boolean): void;
}

interface Merge {
  jobs: Record<string, ExportJob>;
  byDoc: JobsByDoc;
}

/**
 * Apply `incoming` under the newest-wins rule. A job that is not newer, or is identical to what is
 * held, changes nothing (so a replay after a reconnect leaves the store, and every subscriber, alone).
 * Only the documents whose jobs changed get a new array; the others keep theirs. Returns `null`
 * when nothing changed.
 */
function merge(state: Merge, incoming: readonly ExportJob[]): Merge | null {
  let jobs = state.jobs;
  let byDoc = state.byDoc;
  for (const job of incoming) {
    const current = jobs[job.id];
    if (current && (!isNewer(job, current) || sameJob(job, current))) continue;
    if (jobs === state.jobs) jobs = { ...state.jobs };
    jobs[job.id] = job;
    if (byDoc === state.byDoc) byDoc = { ...state.byDoc };
    // A job never changes document; if one did, take it out of the old document's list first.
    if (current && current.docId !== job.docId) byDoc[current.docId] = (byDoc[current.docId] ?? NO_JOBS).filter((j) => j.id !== job.id);
    const list = byDoc[job.docId] ?? NO_JOBS;
    if (current && current.docId === job.docId) {
      // Same slot: createdAt and id never change for a job.
      byDoc[job.docId] = list.map((j) => (j.id === job.id ? job : j));
    } else {
      const at = list.findIndex((j) => byNewest(job, j) < 0);
      byDoc[job.docId] = at < 0 ? [...list, job] : [...list.slice(0, at), job, ...list.slice(at)];
    }
  }
  return jobs === state.jobs ? null : { jobs, byDoc };
}

export type ExportStore = StoreApi<ExportsState>;

export function createExportStore(): ExportStore {
  return createStore<ExportsState>((set) => ({
    jobs: {},
    byDoc: {},
    open: false,
    upsert: (job) => set((s) => merge(s, [job]) ?? s),
    upsertMany: (list) => set((s) => merge(s, list) ?? s),
    accept: (job) =>
      set((s) => {
        const next = merge(s, [job]);
        return next ? { ...next, open: true } : s.open ? s : { open: true };
      }),
    setOpen: (open) => set({ open }),
  }));
}

/** Jobs of one document, newest first. The same array while none of them changed. */
export function jobsForDoc(byDoc: JobsByDoc, docId: DocId | null): readonly ExportJob[] {
  return (docId && byDoc[docId]) || NO_JOBS;
}

/** Jobs of one document, newest first (by createdAt, then id for a stable order). */
export function jobsOfDoc(jobs: Record<string, ExportJob>, docId: DocId | null): ExportJob[] {
  if (!docId) return [];
  return Object.values(jobs)
    .filter((j) => j.docId === docId)
    .sort(byNewest);
}

/** The tab's store. */
export const exportStore = createExportStore();

export function useExportStore<T>(selector: (s: ExportsState) => T): T {
  return useStore(exportStore, selector);
}
