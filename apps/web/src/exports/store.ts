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

export interface ExportsState {
  jobs: Record<string, ExportJob>;
  /** Whether the tray panel is expanded. */
  open: boolean;
  upsert(job: ExportJob): void;
  upsertMany(jobs: readonly ExportJob[]): void;
  setOpen(open: boolean): void;
}

function merged(jobs: Record<string, ExportJob>, incoming: readonly ExportJob[]): Record<string, ExportJob> {
  let next = jobs;
  for (const job of incoming) {
    const current = next[job.id];
    if (current && !isNewer(job, current)) continue;
    if (next === jobs) next = { ...jobs };
    next[job.id] = job;
  }
  return next;
}

export type ExportStore = StoreApi<ExportsState>;

export function createExportStore(): ExportStore {
  return createStore<ExportsState>((set) => ({
    jobs: {},
    open: false,
    upsert: (job) => set((s) => {
      const jobs = merged(s.jobs, [job]);
      return jobs === s.jobs ? s : { jobs };
    }),
    upsertMany: (list) => set((s) => {
      const jobs = merged(s.jobs, list);
      return jobs === s.jobs ? s : { jobs };
    }),
    setOpen: (open) => set({ open }),
  }));
}

/** Jobs of one document, newest first (by createdAt, then id for a stable order). */
export function jobsOfDoc(jobs: Record<string, ExportJob>, docId: DocId | null): ExportJob[] {
  if (!docId) return [];
  return Object.values(jobs)
    .filter((j) => j.docId === docId)
    .sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
}

/** The tab's store. */
export const exportStore = createExportStore();

export function useExportStore<T>(selector: (s: ExportsState) => T): T {
  return useStore(exportStore, selector);
}
