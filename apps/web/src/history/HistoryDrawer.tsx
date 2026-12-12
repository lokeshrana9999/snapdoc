/**
 * Version history, Trace style: a right-hand drawer with the timeline on the left and the
 * selected version on the right (what restoring it would change at word level, image thumbnails
 * with mark counts, a read-only preview with composited images), and Restore.
 * Modal while open, so nothing is typed into the document between "settle" and a restore.
 *
 * Restoring always leaves a way back: the server records the current state as a version in the
 * same transaction (`RestoreResponse.undoVersionId`), and the shell offers Undo in a banner.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { DocId, RestoreResponse, VersionDetail, VersionSummary } from '@snapdoc/contracts';
import { createVersion, getVersion, listVersions } from '../api';
import { Icon } from '../shell/Icon';
import { useToast } from '../shell/Toast';
import { analyzeDiff, type DiffAnalysis } from './analysis';
import {
  formatWhen,
  imageChangeText,
  markCounts,
  statsLine,
  VERSION_SOURCE,
  versionTitle,
  type WordSeg,
} from './describe';
import { peekPreviewHtml, peekThumbnail, previewHtml, thumbnailSource } from './preview';
import './history.css';
import { perfRender } from '../perf';

export interface HistoryDrawerProps {
  docId: DocId;
  title: string;
  onClose(): void;
  /** Send pending edits; false when the server could not take them. */
  settle(): Promise<boolean>;
  /**
   * Restore a version: the parent locks the editor, sends pending edits, restores and loads the
   * result. Null when the result was not applied (the user switched documents).
   */
  restore(versionId: string): Promise<RestoreResponse | null>;
  /** A restore succeeded and was loaded: the parent closes the drawer and offers Undo. */
  onRestored(result: RestoreResponse, from: VersionSummary): void;
  /**
   * The document has edits the server does not have yet (the save state is anything but
   * 'saved'). Restore then asks first; the restore still sends them and records them as a
   * version before it replaces the text. Read when Restore is clicked.
   */
  hasUnsavedChanges?: boolean;
}

/** The panel's slide and fade last `--t-rise` (270 ms); the parent is told once it is over. */
const CLOSE_MS = 280;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The drawer mounts in its open state and history.css starts its transition from `@starting-style`:
 * one render, no forced layout. A browser without it (no `transition-behavior`, which shipped with it)
 * keeps the older path: mount closed, force a style flush, then open.
 */
const NATIVE_ENTER =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('transition-behavior', 'allow-discrete');

/** `Date#toLocaleString()` builds a formatter on every call; one formatter with the same defaults serves every row. */
const FULL_DATE = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
const fullDate = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'Invalid Date' : FULL_DATE.format(d);
};

const FOCUSABLE = 'a[href], button:not(:disabled), iframe, [tabindex]:not([tabindex="-1"])';

/** Words of a diff line or summary, with the changed ones as <del> and <ins>. */
function Words({ segs }: { segs: readonly WordSeg[] }) {
  return (
    <>
      {segs.map((s, i) =>
        s.op === 'del' ? <del key={i}>{s.text}</del> : s.op === 'ins' ? <ins key={i}>{s.text}</ins> : <span key={i}>{s.text}</span>,
      )}
    </>
  );
}

/** One row of the timeline. Memoised: choosing a version redraws the row it leaves and the row it enters, not all of them. */
const VersionRow = memo(function VersionRow({
  version: v,
  current,
  summary,
  onSelect,
}: {
  version: VersionSummary;
  current: boolean;
  summary: ReactNode;
  onSelect(id: string): void;
}) {
  const stats = statsLine(v);
  return (
    <li>
      <button
        type="button"
        data-version-id={v.id}
        data-kind={v.kind}
        aria-current={current ? 'true' : undefined}
        onClick={() => onSelect(v.id)}
        className="hist-row"
      >
        <span className="hist-row-top">
          <time dateTime={v.createdAt} title={fullDate(v.createdAt)}>{formatWhen(v.createdAt)}</time>
          <span className="hist-chip" data-kind={v.kind}>{VERSION_SOURCE[v.kind]}</span>
        </span>
        <span className="hist-row-title">{versionTitle(v)}</span>
        {stats && <span className="hist-row-meta">{stats}</span>}
        {current && summary && <span className="hist-row-sum">{summary}</span>}
      </button>
    </li>
  );
});

const Timeline = memo(function Timeline({
  versions,
  selected,
  summary,
  onSelect,
}: {
  versions: VersionSummary[];
  selected: string | null;
  /** What the selected version changes, in words (known once its detail has loaded). */
  summary: ReactNode;
  onSelect(id: string): void;
}) {
  return (
    <ol aria-label="Versions">
      {versions.map((v) => {
        const current = v.id === selected;
        return <VersionRow key={v.id} version={v} current={current} summary={current ? summary : null} onSelect={onSelect} />;
      })}
    </ol>
  );
});

/**
 * One image of the version, as it was: composited with its own edits, or nothing at all. The frame
 * is there from the first render while a picture is on its way (fixed size, so nothing moves when
 * it fills), and is not there at all for an image that can never be shown.
 */
function Thumb({ docId, detail, name }: { docId: DocId; detail: VersionDetail; name: string }) {
  const start = useMemo(() => peekThumbnail(docId, detail, name), [docId, detail, name]);
  const [late, setLate] = useState<{ detail: VersionDetail; name: string; src: string | null } | null>(null);
  useEffect(() => {
    if (start.state !== 'pending') return;
    const abort = new AbortController();
    void thumbnailSource(docId, detail, name, abort.signal).then((s) => {
      if (!abort.signal.aborted) setLate({ detail, name, src: s ?? null });
    });
    return () => abort.abort();
  }, [docId, detail, name, start]);
  const src = start.state === 'ready' ? start.src : start.state === 'pending' && late?.detail === detail && late.name === name ? late.src : undefined;
  if (start.state === 'none' || src === null) return null;
  return (
    <span className="hist-thumb">
      {src && <img src={src} alt={`${name} in this version`} />}
    </span>
  );
}

function MarkChips({ change }: { change: VersionDetail['imageChanges'][number] }) {
  const counts = markCounts(change);
  const chips = [
    counts.restored > 0 && { key: 'restored', text: `${counts.restored} restored` },
    counts.moved > 0 && { key: 'moved', text: `${counts.moved} moved` },
    counts.retained > 0 && { key: 'retained', text: `${counts.retained} retained` },
    counts.removed > 0 && { key: 'removed', text: `${counts.removed} removed` },
  ].filter((c) => c !== false);
  if (chips.length === 0 && !change.cropChanged) return null;
  return (
    <span className="hist-marks" role="group" aria-label={`Marks on ${change.name}`}>
      {chips.map((c) => (
        <span key={c.key} className="hist-mark" data-mark={c.key}>{c.text}</span>
      ))}
      {change.cropChanged && <span className="hist-mark" data-mark="crop">crop changes</span>}
    </span>
  );
}

function Changes({ docId, detail, analysis }: { docId: DocId; detail: VersionDetail; analysis: DiffAnalysis }) {
  const { diff, imageChanges } = detail;
  const { rows, words } = analysis;
  const nothing = diff.added === 0 && diff.removed === 0 && imageChanges.length === 0;
  return (
    <div className="hist-changes">
      {nothing && !diff.truncated && detail.version.manifestSha !== null && <p className="t-body" style={{ margin: 0 }}>This version matches the current document.</p>}
      {imageChanges.length > 0 && (
        <section aria-label="Image changes">
          <h4>Images</h4>
          <ul className="hist-images">
            {imageChanges.map((c) => (
              <li key={c.name} data-image-change={c.name} className="hist-image">
                <Thumb docId={docId} detail={detail} name={c.name} />
                <div className="hist-image-body">
                  <p>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{c.name}</span>: {imageChangeText(c)}
                  </p>
                  <MarkChips change={c} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!detail.images && <p className="t-meta" style={{ margin: 0 }}>Text only: restoring keeps the current image edits.</p>}
      {(diff.added > 0 || diff.removed > 0 || diff.truncated) && (
        <section aria-label="Text changes">
          <h4>Text: restoring adds {diff.added} and removes {diff.removed} line{diff.removed === 1 ? '' : 's'}</h4>
          {diff.truncated ? (
            <p className="t-body" style={{ margin: 0 }}>Too many changes to show line by line; the preview shows this version.</p>
          ) : (
            <div className="hist-diff">
              {rows.map((row, i) =>
                row.op === 'skip' ? (
                  <div key={i} className="hist-skip">
                    {row.count} unchanged line{row.count === 1 ? '' : 's'}
                  </div>
                ) : (
                  <div key={i} data-op={row.op} className="hist-line">
                    <span className="hist-sign" aria-hidden="true">{row.op === 'add' ? '+' : row.op === 'del' ? '−' : ''}</span>
                    <span className="hist-text">
                      {row.op !== 'eq' && <span className="sr-only">{row.op === 'add' ? 'Restored: ' : 'Removed: '}</span>}
                      {row.op === 'eq' ? (
                        row.text || ' '
                      ) : (
                        <Words segs={words[i] ?? [{ op: row.op === 'add' ? 'ins' : 'del', text: row.text || ' ' }]} />
                      )}
                    </span>
                  </div>
                ),
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function Preview({ docId, detail, title }: { docId: DocId; detail: VersionDetail; title: string }) {
  // A page built before for this version (coming back from the Changes tab) needs no drawing.
  const built = useMemo(() => peekPreviewHtml(docId, detail, title), [docId, detail, title]);
  const [late, setLate] = useState<{ detail: VersionDetail; title: string; html: string | null; error: string | null } | null>(null);
  useEffect(() => {
    if (built !== undefined) return;
    const abort = new AbortController();
    previewHtml(docId, detail, title, abort.signal).then(
      (html) => !abort.signal.aborted && setLate({ detail, title, html, error: null }),
      (e: unknown) => !abort.signal.aborted && setLate({ detail, title, html: null, error: message(e) }),
    );
    return () => abort.abort();
  }, [docId, detail, title, built]);
  const mine = late?.detail === detail && late.title === title ? late : null;
  const html = built ?? mine?.html ?? null;
  const error = built === undefined ? (mine?.error ?? null) : null;
  if (error) return <p className="t-body" style={{ margin: 0, color: 'var(--t-danger)' }}>Could not draw the preview: {error}</p>;
  if (html === null) return <p className="t-meta" role="status" style={{ margin: 0 }}>Drawing the preview...</p>;
  // No allow-scripts, no same-origin: the version's HTML can do nothing but render.
  return <iframe title="Version preview" sandbox="" srcDoc={html} className="hist-preview" />;
}

function Tab({ active, onClick, children }: { active: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onClick} className="hist-tab">
      {children}
    </button>
  );
}

/** Where focus goes back to on close: the History button that opened the drawer. */
function findOpener(): HTMLElement | null {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) return active;
  return Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === 'History') ?? null;
}

export function HistoryDrawer({ docId, title, onClose: close, settle, restore: runRestore, onRestored, hasUnsavedChanges }: HistoryDrawerProps) {
  perfRender('HistoryDrawer');
  const toast = useToast();
  const [versions, setVersions] = useState<VersionSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // The loaded detail (or its error) is stored with the version it belongs to, and read back only while
  // that version is the selected one: choosing another shows "Loading" at once, with no render in
  // between that still holds the old version and no effect that has to clear it.
  const [loaded, setLoaded] = useState<{ id: string; detail: VersionDetail | null; error: string | null } | null>(null);
  const detail = loaded?.id === selected ? loaded.detail : null;
  const detailError = loaded?.id === selected ? loaded.error : null;
  const [tab, setTab] = useState<'changes' | 'preview'>('changes');
  const [busy, setBusy] = useState<'save' | 'restore' | null>(null);
  const [open, setOpen] = useState(NATIVE_ENTER);
  // The version whose "unsaved changes" question is showing; any other selection leaves it behind.
  const [confirmingFor, setConfirmingFor] = useState<string | null>(null);
  const confirming = confirmingFor !== null && confirmingFor === detail?.version.id;
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const closing = useRef(false);
  const closeTimer = useRef<number | undefined>(undefined);
  // The parent's settle changes identity with its session; the drawer wants the latest, once.
  const settleRef = useRef(settle);
  settleRef.current = settle;
  const unsavedRef = useRef(hasUnsavedChanges);
  unsavedRef.current = hasUnsavedChanges;
  // A restore in flight must finish where it started: no Escape, backdrop or Close meanwhile.
  const busyRef = useRef(busy);
  busyRef.current = busy;

  // The parent's close changes identity with every shell render; the drawer calls the latest, and its
  // own onClose never changes (so its key listener and initial focus are set up once).
  const closeRef = useRef(close);
  closeRef.current = close;

  // Slide in. Where @starting-style is supported (NATIVE_ENTER) the drawer is already open on its
  // first render and the CSS runs the transition; otherwise the first paint is the closed state, the
  // styles are flushed, and `open` flips so the transition runs.
  useLayoutEffect(() => {
    opener.current = findOpener();
    if (NATIVE_ENTER) return;
    void root.current?.getBoundingClientRect();
    setOpen(true);
  }, []);

  // Slide out (a transition, so closing part-way through opening reverses it), then tell the parent.
  // Nothing waits on the animation but this call: reduced motion closes at once.
  const onClose = useCallback(() => {
    if (busyRef.current === 'restore' || closing.current) return;
    closing.current = true;
    if (prefersReducedMotion()) {
      closeRef.current();
      return;
    }
    setOpen(false);
    closeTimer.current = window.setTimeout(() => closeRef.current(), CLOSE_MS);
  }, []);

  // Focus goes back to the History button however the drawer goes away (Escape, Close, backdrop, restore).
  useEffect(
    () => () => {
      window.clearTimeout(closeTimer.current);
      const back = opener.current;
      if (back?.isConnected && !back.hasAttribute('disabled')) back.focus({ preventScroll: true });
    },
    [],
  );

  /** Choosing a version drops a restore question that was open for another one. */
  const selectVersion = useCallback((id: string) => {
    setConfirmingFor(null);
    setSelected(id);
  }, []);

  const refresh = useCallback(async (select?: string) => {
    try {
      const list = await listVersions(docId);
      setVersions(list);
      setListError(null);
      if (select) setConfirmingFor(null);
      setSelected((current) => select ?? current ?? list[0]?.id ?? null);
    } catch (e) {
      setListError(message(e));
    }
  }, [docId]);

  // Send what was typed first, so the newest saved state is in the comparison.
  useEffect(() => {
    void settleRef.current().finally(() => void refresh());
  }, [refresh]);

  // Focus the panel and listen for Escape: once per mount (onClose and the parent's close can change
  // identity without moving focus back or re-registering the listener).
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    getVersion(docId, selected).then(
      (d) => live && setLoaded({ id: selected, detail: d, error: null }),
      (e: unknown) => live && setLoaded({ id: selected, detail: null, error: message(e) }),
    );
    return () => {
      live = false;
    };
  }, [docId, selected]);

  useEffect(() => {
    if (confirming) keepEditing.current?.focus();
  }, [confirming]);

  // Tab stays inside the drawer: the document behind it is not reachable while it is open.
  const trapTab = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Tab' || !panel.current) return;
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panel.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const saveVersion = async () => {
    setBusy('save');
    try {
      if (!(await settleRef.current())) throw new Error('your latest changes are not saved yet');
      const { version, created } = await createVersion(docId, { kind: 'manual' });
      toast.show(created ? 'Version saved' : 'No changes since the last version');
      // Nothing was added: the list on screen is already right, so there is nothing to fetch again.
      if (!created && versions?.some((v) => v.id === version.id)) selectVersion(version.id);
      else await refresh(version.id);
    } catch (e) {
      toast.show(`Could not save a version: ${message(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    if (!detail) return;
    setConfirmingFor(null);
    setBusy('restore');
    busyRef.current = 'restore';
    try {
      const result = await runRestore(detail.version.id);
      if (result) onRestored(result, detail.version);
      else setBusy(null);
    } catch (e) {
      toast.show(`Could not restore: ${message(e)}`, 'error');
      setBusy(null);
    }
  };

  // Unsaved edits get an inline question first; the restore itself saves them as a version.
  const askOrRestore = () => {
    if (unsavedRef.current) setConfirmingFor(detail?.version.id ?? null);
    else void restore();
  };

  // The diff of the selected version, worked out once and shared by the timeline row and the Changes
  // panel (and kept while the Preview tab is showing).
  const analysis = useMemo(() => (detail ? analyzeDiff(detail.diff) : null), [detail]);

  // What the selected row says about its change: words, else images, else "same as now".
  const summary = useMemo<ReactNode>(() => {
    if (!detail || !analysis) return null;
    if (detail.diff.truncated) return 'Too many changes to summarise.';
    if (analysis.summary) return <Words segs={analysis.summary} />;
    const images = detail.imageChanges.length;
    if (images > 0) return `Restoring changes the edits on ${images} image${images === 1 ? '' : 's'}.`;
    return detail.version.manifestSha !== null ? 'Matches the current document.' : null;
  }, [detail, analysis]);

  const stats = detail ? statsLine(detail.version) : '';

  return (
    <div ref={root} className="hist-root" data-open={open ? 'true' : 'false'}>
      <div className="hist-veil" aria-hidden="true" onMouseDown={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Version history"
        tabIndex={-1}
        className="hist-panel"
        onKeyDown={trapTab}
      >
        <header className="hist-head">
          <Icon name="clock" />
          <h2>Version history</h2>
          <button type="button" onClick={() => void saveVersion()} disabled={busy !== null} className="t-btn t-line">
            <Icon name="plus" />
            {busy === 'save' ? 'Saving…' : 'Save version'}
          </button>
          <button type="button" onClick={onClose} className="t-btn t-icon" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="hist-body">
          <nav className="hist-list">
            {listError && <p className="hist-note t-body" style={{ color: 'var(--t-danger)' }}>Could not load versions: {listError}</p>}
            {!versions && !listError && <p className="hist-note t-meta" role="status">Loading...</p>}
            {versions?.length === 0 && <p className="hist-note t-body">No versions yet.</p>}
            {versions && <Timeline versions={versions} selected={selected} summary={summary} onSelect={selectVersion} />}
          </nav>
          <section className="hist-detail" aria-label="Selected version">
            {detailError && <p className="t-body" style={{ margin: 0, color: 'var(--t-danger)' }}>Could not load this version: {detailError}</p>}
            {!detail && !detailError && selected && <p className="t-meta" role="status" style={{ margin: 0 }}>Loading...</p>}
            {detail && (
              <>
                <div className="hist-detail-head">
                  <div>
                    <h3>{versionTitle(detail.version)}</h3>
                    <p className="hist-detail-meta">
                      <time dateTime={detail.version.createdAt} title={fullDate(detail.version.createdAt)}>
                        {formatWhen(detail.version.createdAt)}
                      </time>
                      <span className="hist-chip" data-kind={detail.version.kind}>{VERSION_SOURCE[detail.version.kind]}</span>
                      {stats && <span>{stats}</span>}
                    </p>
                  </div>
                  <button type="button" onClick={askOrRestore} disabled={busy !== null} className="t-btn t-soft">
                    <Icon name="undo" />
                    {busy === 'restore' ? 'Restoring…' : 'Restore this version'}
                  </button>
                </div>
                {confirming && (
                  <div className="hist-caution t-rise" role="alert" data-restore-confirm>
                    <Icon name="alert" />
                    <div className="hist-caution-body">
                      <p>You have unsaved changes. They will be saved as a version before restoring.</p>
                      <div className="hist-caution-actions">
                        <button type="button" onClick={() => void restore()} className="t-btn t-primary">Restore anyway</button>
                        <button type="button" ref={keepEditing} onClick={onClose} className="t-btn t-line">Keep editing</button>
                      </div>
                    </div>
                  </div>
                )}
                <div role="tablist" className="hist-tabs">
                  <Tab active={tab === 'changes'} onClick={() => setTab('changes')}>Changes</Tab>
                  <Tab active={tab === 'preview'} onClick={() => setTab('preview')}>Preview</Tab>
                </div>
                {analysis && (tab === 'changes' ? <Changes docId={docId} detail={detail} analysis={analysis} /> : <Preview docId={docId} detail={detail} title={title} />)}
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
