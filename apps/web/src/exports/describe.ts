/** Plain-language facts about a job, for the tray. Pure, so it is tested without a DOM. */
import type { ExportJob, ExportJobState } from '@snapdoc/contracts';

export const STATE_LABEL: Record<ExportJobState, string> = {
  queued: 'Queued',
  rendering: 'Rendering',
  done: 'Ready',
  failed: 'Failed',
  canceled: 'Canceled',
};

export function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Time spent waiting in the queue: startedAt - createdAt, or null before the job started. */
export function queuedMs(job: ExportJob): number | null {
  if (!job.startedAt) return null;
  const ms = Date.parse(job.startedAt) - Date.parse(job.createdAt);
  return Number.isFinite(ms) ? Math.max(0, ms) : null;
}

/** "attempt 2 of 3" once a retry happened or the job failed, else null. */
export function attemptText(job: ExportJob): string | null {
  if (job.attempt <= 1 && job.state !== 'failed') return null;
  return `attempt ${Math.max(1, job.attempt)} of ${job.maxAttempts}`;
}

/** The revision a job froze, shortened for the tray ("revision 3fa9c21"), or null without an id. */
export function revisionLabel(versionId: string): string | null {
  const id = versionId.trim();
  if (!id) return null;
  return `revision ${id.length > 8 ? id.slice(0, 7) : id}`;
}

/**
 * The one sentence a screen reader hears when a job changes state, or null when nothing real
 * changed. `prev` is the last state this tab saw of the job (null the first time). A job seen
 * for the first time already finished (history loaded on open) is silent. Progress never calls
 * this, so ticks are never announced. `title` is the document title.
 */
export function announcement(prev: ExportJob | null | undefined, next: ExportJob, title = 'document'): string | null {
  if (prev && prev.state === next.state) return null;
  if (!prev && isFinished(next.state)) return null;
  switch (next.state) {
    case 'queued':
      return `PDF queued: ${title}`;
    case 'rendering':
      return `Rendering PDF: ${title}`;
    case 'done':
      // "Ready" is announced once by the export toast (useExporter), which also covers cache hits
      // that arrive already finished; announcing here too would say it twice.
      return null;
    case 'failed':
      return `PDF failed: ${title}`;
    case 'canceled':
      return `PDF canceled: ${title}`;
  }
}

function isFinished(state: ExportJobState): boolean {
  return state === 'done' || state === 'failed' || state === 'canceled';
}

/** Detail fragments in display order: attempt, timings, cache, pages, size. */
export function detailParts(job: ExportJob): string[] {
  const parts: string[] = [];
  const attempt = attemptText(job);
  if (attempt) parts.push(attempt);
  const waited = queuedMs(job);
  if (waited !== null) parts.push(`queued ${formatMs(waited)}`);
  if (job.state === 'done') {
    if (job.cached) parts.push('from cache');
    else if (job.renderMs !== null) parts.push(`rendered in ${formatMs(job.renderMs)}`);
    if (job.pages !== null) parts.push(`${job.pages} ${job.pages === 1 ? 'page' : 'pages'}`);
    if (job.bytes !== null) parts.push(formatBytes(job.bytes));
  }
  return parts;
}
