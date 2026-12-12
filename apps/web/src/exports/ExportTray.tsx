import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react';
import type { DocId, ExportJob, ExportJobState } from '@snapdoc/contracts';
import { exportPdfUrl } from '../api';
import { Icon, type IconName } from '../shell/Icon';
import { announcement, detailParts, revisionLabel, STATE_LABEL } from './describe';
import { isTerminal, jobsForDoc, useExportStore, exportStore } from './store';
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

/** One job. Memoised: a job's object changes only when its data does, so a state change redraws one row. */
const JobRow = memo(function JobRow({ job, title, onRetry }: { job: ExportJob; title: string; onRetry: () => void }) {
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
});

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
 * (queued, rendering, ready, failed), never on a refresh of the same state. It is a component of
 * its own, so announcing re-renders this one element and not the tray around it.
 */
const ExportLiveRegion = memo(function ExportLiveRegion({ jobs, title }: { jobs: readonly ExportJob[]; title: string }) {
  const seen = useRef(new Map<string, ExportJob>());
  const [message, setMessage] = useState('');
  useEffect(() => {
    let latest: string | null = null;
    // Oldest first, so the newest change is the one announced. A job object this effect has already
    // looked at (same reference) cannot have changed state, so only changed jobs are examined.
    for (let i = jobs.length - 1; i >= 0; i--) {
      const job = jobs[i] as ExportJob;
      const known = seen.current.get(job.id);
      if (known === job) continue;
      // A job first seen already finished is normally old history (silent). One created moments ago
      // is this tab's own export answered from the cache, so it counts as having been queued.
      const prev = known ?? (isTerminal(job.state) && isJustCreated(job) ? { ...job, state: 'queued' as const } : undefined);
      const text = announcement(prev, job, title);
      seen.current.set(job.id, job);
      if (text) latest = text;
    }
    if (latest) setMessage(latest);
  }, [jobs, title]);
  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="export-live">
      {message}
    </div>
  );
});

/** The jobs, newest first. Mounted only while the tray is open. */
const ExportJobList = memo(function ExportJobList({ jobs, title, onRetry }: { jobs: readonly ExportJob[]; title: string; onRetry: () => void }) {
  return (
    <>
      {jobs.length === 0 && <p className="t-meta export-empty">No exports yet. Use Export PDF to make one.</p>}
      <ul className="export-list">
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} title={title} onRetry={onRetry} />
        ))}
      </ul>
    </>
  );
});

/**
 * The tray's panel. The element stays (hidden while collapsed, so a test or a screen reader can find
 * it and the open animation restarts when `hidden` lifts); its contents are built only while open, so
 * a collapsed tray renders no job rows however many jobs there are.
 */
export function ExportPanel({ open, jobs, title, onRetry }: { open: boolean; jobs: readonly ExportJob[]; title: string; onRetry: () => void }) {
  return (
    <div hidden={!open} className="t-card t-rise export-panel">
      {open && <ExportJobList jobs={jobs} title={title} onRetry={onRetry} />}
    </div>
  );
}

/** At and below this width the tray docks along the bottom (see exports.css). */
const NARROW = '(max-width: 767px)';

/**
 * Publish the open, docked tray's height so it can keep the caret line clear of it. Only the narrow
 * stylesheet reads it, so nothing is measured or written while the tray is closed or the window is wide.
 */
function useTrayHeight(trayRef: { current: HTMLElement | null }, open: boolean, docId: DocId | null): void {
  useEffect(() => {
    const el = trayRef.current;
    if (!el || !open || typeof ResizeObserver === 'undefined' || typeof matchMedia !== 'function') return;
    const root = document.documentElement;
    const narrow = matchMedia(NARROW);
    let observer: ResizeObserver | null = null;
    let last = -1;
    const write = (height: number) => {
      const px = Math.ceil(height);
      if (px === last) return;
      last = px;
      root.style.setProperty('--export-tray-h', `${px}px`);
    };
    const stop = () => {
      if (!observer) return; // nothing was published (wide window)
      observer.disconnect();
      observer = null;
      last = -1;
      root.style.removeProperty('--export-tray-h');
    };
    const sync = () => {
      if (!narrow.matches) return stop();
      if (observer) return;
      write(el.getBoundingClientRect().height);
      observer = new ResizeObserver(([entry]) => write(entry?.borderBoxSize?.[0]?.blockSize ?? el.getBoundingClientRect().height));
      observer.observe(el);
    };
    sync();
    narrow.addEventListener('change', sync);
    return () => {
      narrow.removeEventListener('change', sync);
      stop();
    };
  }, [trayRef, open, docId]);
}

/**
 * Bottom-right tray listing the open document's export jobs, newest first. Always rendered while a
 * document is open (so tests and screen readers can find it); the panel is collapsed until the user
 * opens it or requests an export. The editor behind it stays fully usable: nothing here is modal.
 */
function ExportTrayView({ docId, exporter, title }: { docId: DocId | null; exporter: Exporter; title?: string }) {
  perfRender('ExportTray');
  // This document's jobs: the same array until one of them changes (another document's events pass by).
  const jobs = useExportStore((s) => jobsForDoc(s.byDoc, docId));
  const open = useExportStore((s) => s.open);
  const docTitle = title ?? (docId ? titleFromTab(docId) : '');
  const trayRef = useRef<HTMLElement>(null);
  useTrayHeight(trayRef, open, docId);

  // The latest exporter, read when Retry is clicked: the rows keep one callback for good.
  const exporterRef = useRef(exporter);
  exporterRef.current = exporter;
  const retry = useCallback(() => void exporterRef.current.run({ force: true }), []);

  const active = useMemo(() => jobs.filter((j) => !isTerminal(j.state)).length, [jobs]);

  if (!docId) return null;

  const toggleLabel = active > 0 ? `Exports (${active} running)` : jobs.length > 0 ? `Exports (${jobs.length})` : 'Exports';

  return (
    <aside ref={trayRef} data-testid="export-tray" data-open={open} aria-label="PDF exports" className="export-tray">
      <ExportLiveRegion jobs={jobs} title={docTitle} />
      <ExportPanel open={open} jobs={jobs} title={docTitle} onRetry={retry} />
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
