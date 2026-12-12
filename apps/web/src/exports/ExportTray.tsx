import { useEffect, useMemo, useRef, useState, memo } from 'react';
import type { DocId, ExportJob, ExportJobState } from '@snapdoc/contracts';
import { exportPdfUrl } from '../api';
import { Icon, type IconName } from '../shell/Icon';
import { announcement, detailParts, revisionLabel, STATE_LABEL } from './describe';
import { isTerminal, jobsOfDoc, useExportStore, exportStore } from './store';
import type { Exporter } from './useExporter';
import './exports.css';
import { perfRender } from '../perf';

/** Chip look per state: an icon and a verb always accompany the colour. */
const CHIP: Record<ExportJobState, { icon: IconName; tone: string; spin?: boolean }> = {
  queued: { icon: 'clock', tone: 'export-chip--idle' },
  rendering: { icon: 'spinner', tone: 't-chip--action', spin: true },
  done: { icon: 'check', tone: 't-chip--action' },
  failed: { icon: 'alert', tone: 't-chip--danger' },
  canceled: { icon: 'close', tone: 'export-chip--idle' },
};

function StateChip({ state }: { state: ExportJobState }) {
  const { icon, tone, spin } = CHIP[state];
  return (
    <span className={`t-chip export-chip ${tone}`}>
      <Icon name={icon} size={13} className={spin ? 'export-spin' : undefined} />
      {STATE_LABEL[state]}
    </span>
  );
}

/** Queued waits (empty bar), rendering is indeterminate (no fake percentages), done is full. */
function JobProgress({ state }: { state: ExportJobState }) {
  if (state === 'queued') {
    return (
      <div className="export-bar">
        <progress className="export-progress" max={100} value={0} aria-label="Waiting in the queue" />
      </div>
    );
  }
  if (state === 'rendering') {
    return (
      <div className="export-bar export-bar--run">
        <progress className="export-progress" max={100} aria-label="Rendering the PDF" />
      </div>
    );
  }
  if (state === 'done') {
    return (
      <div className="export-bar">
        <progress className="export-progress" max={100} value={100} aria-label="PDF ready" />
      </div>
    );
  }
  return null;
}

function JobRow({ job, title, onRetry }: { job: ExportJob; title: string; onRetry: () => void }) {
  const revision = revisionLabel(job.versionId);
  const meta = [...(revision ? [`Frozen ${revision}`] : []), ...detailParts(job)];
  return (
    <li data-testid="export-job" data-state={job.state} data-job-id={job.id} className="export-job">
      <span className="t-control export-job-title" title={title}>
        {title}
      </span>
      <div className="export-job-status">
        <StateChip state={job.state} />
        {job.state === 'done' && (
          <a data-testid="export-download" href={exportPdfUrl(job.id)} download className="t-btn t-soft">
            Download
          </a>
        )}
        {job.state === 'failed' && (
          <button type="button" data-testid="export-retry" onClick={onRetry} className="t-btn t-line">
            <Icon name="redo" size={15} />
            Retry
          </button>
        )}
      </div>
      <JobProgress state={job.state} />
      {meta.length > 0 && <p className="t-meta export-meta">{meta.join(' · ')}</p>}
      {job.state === 'failed' && job.error && <p className="t-meta export-meta export-meta--error">{job.error}</p>}
    </li>
  );
}

/** The document title as the tab shows it ("<title> - snapdoc"), for callers that pass none. */
function titleFromTab(docId: DocId): string {
  const t = document.title.replace(/\s+-\s+snapdoc$/, '').trim();
  return t && t !== 'snapdoc' ? t : docId;
}

const JUST_CREATED_MS = 20_000;
function isJustCreated(job: ExportJob): boolean {
  const age = Date.now() - Date.parse(job.createdAt);
  return Number.isFinite(age) && age >= -2_000 && age < JUST_CREATED_MS;
}

/**
 * One polite live region for the whole queue. Its text changes only when a job changes state
 * (queued, rendering, ready, failed), never on a refresh of the same state.
 */
function useQueueAnnouncement(jobs: readonly ExportJob[], title: string): string {
  const seen = useRef(new Map<string, ExportJob>());
  const [message, setMessage] = useState('');
  useEffect(() => {
    let latest: string | null = null;
    for (const job of [...jobs].reverse()) {
      // A job first seen already finished is normally old history (silent). One created moments ago
      // is this tab's own export answered from the cache, so it counts as having been queued.
      const known = seen.current.get(job.id);
      const prev = known ?? (isTerminal(job.state) && isJustCreated(job) ? { ...job, state: 'queued' as const } : undefined);
      const text = announcement(prev, job, title);
      seen.current.set(job.id, job);
      if (text) latest = text;
    }
    if (latest) setMessage(latest);
  }, [jobs, title]);
  return message;
}

/**
 * Bottom-right tray listing the open document's export jobs, newest first. Always rendered while a
 * document is open (so tests and screen readers can find it); the panel is collapsed until the user
 * opens it or requests an export. The editor behind it stays fully usable: nothing here is modal.
 */
function ExportTrayView({ docId, exporter, title }: { docId: DocId | null; exporter: Exporter; title?: string }) {
  perfRender('ExportTray');
  const jobsById = useExportStore((s) => s.jobs);
  const open = useExportStore((s) => s.open);
  const jobs = useMemo(() => jobsOfDoc(jobsById, docId), [jobsById, docId]);
  const docTitle = title ?? (docId ? titleFromTab(docId) : '');
  const announced = useQueueAnnouncement(jobs, docTitle);
  const trayRef = useRef<HTMLElement>(null);

  // Publish the tray's height so a docked (narrow) tray can keep the caret line clear of it.
  useEffect(() => {
    const el = trayRef.current;
    const root = document.documentElement;
    if (!el || !open || typeof ResizeObserver === 'undefined') return;
    const publish = () => root.style.setProperty('--export-tray-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--export-tray-h');
    };
  }, [open, docId]);

  if (!docId) return null;

  const active = jobs.filter((j) => !isTerminal(j.state)).length;
  const toggleLabel = active > 0 ? `Exports (${active} running)` : jobs.length > 0 ? `Exports (${jobs.length})` : 'Exports';

  return (
    <aside ref={trayRef} data-testid="export-tray" data-open={open} aria-label="PDF exports" className="export-tray">
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="export-live">
        {announced}
      </div>
      <div hidden={!open} className="t-card t-rise export-panel">
        {jobs.length === 0 && (
          <p className="t-meta export-empty">No exports yet. Use Export PDF to make one.</p>
        )}
        <ul className="export-list">
          {jobs.map((job) => (
            <JobRow key={job.id} job={job} title={docTitle} onRetry={() => void exporter.run({ force: true })} />
          ))}
        </ul>
      </div>
      <button
        type="button"
        data-testid="export-tray-toggle"
        aria-expanded={open}
        onClick={() => exportStore.getState().setOpen(!open)}
        className="t-btn t-line export-toggle"
      >
        <Icon name="file" size={15} />
        {toggleLabel}
      </button>
    </aside>
  );
}

/** Memoised: the shell re-renders for its own state; the tray only for its props and the job store. */
export const ExportTray = memo(ExportTrayView);
