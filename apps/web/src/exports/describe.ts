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
