import { useMemo } from 'react';
import type { DocId, ExportJob, ExportJobState } from '@snapdoc/contracts';
import { exportPdfUrl } from '../api';
import { detailParts, STATE_LABEL } from './describe';
import { isTerminal, jobsOfDoc, useExportStore, exportStore } from './store';
import type { Exporter } from './useExporter';

const BADGE: Record<ExportJobState, { bg: string; fg: string }> = {
  queued: { bg: 'var(--wash)', fg: 'var(--ink-soft)' },
  rendering: { bg: 'var(--accent-soft)', fg: 'var(--accent)' },
  done: { bg: '#e6f6ec', fg: '#1f7a3d' },
  failed: { bg: '#fff5f5', fg: 'var(--danger)' },
  canceled: { bg: 'var(--wash)', fg: 'var(--ink-faint)' },
};

function StateBadge({ state }: { state: ExportJobState }) {
  const { bg, fg } = BADGE[state];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium" style={{ background: bg, color: fg }}>
      {(state === 'queued' || state === 'rendering') && (
        <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: fg }} />
      )}
      {STATE_LABEL[state]}
    </span>
  );
}

function JobRow({ job, onRetry }: { job: ExportJob; onRetry: () => void }) {
  const parts = detailParts(job);
  return (
    <li
      data-testid="export-job"
      data-state={job.state}
      data-job-id={job.id}
      className="flex flex-col gap-1.5 border-b px-3 py-2.5 last:border-b-0"
      style={{ borderColor: 'var(--line)' }}
    >
      <div className="flex items-center gap-2">
        <StateBadge state={job.state} />
        <span className="min-w-0 flex-1 truncate text-xs" style={{ color: 'var(--ink-faint)' }}>
          {new Date(job.createdAt).toLocaleTimeString()}
        </span>
        {job.state === 'done' && (
          <a
            data-testid="export-download"
            href={exportPdfUrl(job.id)}
            download
            className="rounded px-2 py-1 text-xs font-medium text-white"
            style={{ background: 'var(--accent)' }}
          >
            Download
          </a>
        )}
        {job.state === 'failed' && (
          <button
            type="button"
            data-testid="export-retry"
            onClick={onRetry}
            className="rounded border px-2 py-1 text-xs font-medium"
            style={{ borderColor: 'var(--line-strong)', color: 'var(--ink)' }}
          >
            Retry
          </button>
        )}
      </div>
      {parts.length > 0 && (
        <p className="text-xs" style={{ color: 'var(--ink-soft)' }}>
          {parts.join(' · ')}
        </p>
      )}
      {job.state === 'failed' && job.error && (
        <p className="text-xs leading-snug" style={{ color: 'var(--danger)' }}>
          {job.error}
        </p>
      )}
    </li>
  );
}

/**
 * Bottom-right tray listing the open document's export jobs, newest first. Always rendered while a
 * document is open (so tests and screen readers can find it); the panel is collapsed until the user
 * opens it or requests an export. The editor behind it stays fully usable: nothing here is modal.
 */
export function ExportTray({ docId, exporter }: { docId: DocId | null; exporter: Exporter }) {
  const jobsById = useExportStore((s) => s.jobs);
  const open = useExportStore((s) => s.open);
  const jobs = useMemo(() => jobsOfDoc(jobsById, docId), [jobsById, docId]);
  if (!docId) return null;

  const active = jobs.filter((j) => !isTerminal(j.state)).length;
  const toggleLabel = active > 0 ? `Exports (${active} running)` : jobs.length > 0 ? `Exports (${jobs.length})` : 'Exports';

  return (
    <aside data-testid="export-tray" data-open={open} aria-label="PDF exports" className="pointer-events-none fixed bottom-5 right-5 z-40 flex w-80 flex-col items-end gap-2">
      <div
        hidden={!open}
        className="pointer-events-auto max-h-96 w-full overflow-y-auto rounded-lg border shadow-lg"
        style={{ background: 'var(--paper)', borderColor: 'var(--line-strong)' }}
      >
        {jobs.length === 0 && (
          <p className="px-3 py-4 text-xs" style={{ color: 'var(--ink-faint)' }}>
            No exports yet. Use Export PDF to make one.
          </p>
        )}
        <ul aria-live="polite">
          {jobs.map((job) => (
            <JobRow key={job.id} job={job} onRetry={() => void exporter.run({ force: true })} />
          ))}
        </ul>
      </div>
      <button
        type="button"
        data-testid="export-tray-toggle"
        aria-expanded={open}
        onClick={() => exportStore.getState().setOpen(!open)}
        className="pointer-events-auto rounded-full border px-3 py-1.5 text-xs font-medium shadow"
        style={{ background: 'var(--paper)', borderColor: 'var(--line-strong)', color: 'var(--ink-soft)' }}
      >
        {toggleLabel}
      </button>
    </aside>
  );
}
