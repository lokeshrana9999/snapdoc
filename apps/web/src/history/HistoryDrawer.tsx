/**
 * Version history: the timeline on the left, the selected version on the right (what restoring
 * it would change, and a read-only preview with composited images), and Restore.
 * Modal while open, so nothing is typed into the document between "settle" and a restore.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DocId, RestoreResponse, VersionDetail, VersionSummary } from '@snapdoc/contracts';
import { createVersion, getVersion, listVersions } from '../api';
import { useToast } from '../shell/Toast';
import { foldDiff, imageChangeText, relativeTime, statsLine, versionTitle } from './describe';
import { previewHtml } from './preview';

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
}

const KIND_COLOR: Record<VersionSummary['kind'], string> = {
  auto: '#8a857e',
  manual: '#4c5d44',
  export: '#2b8a3e',
  restore: '#e8590c',
  import: '#5f3dc4',
  conflict: '#c92a2a',
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const button =
  'rounded-md border px-3 py-1 text-xs font-medium disabled:opacity-50';

function Timeline({ versions, selected, onSelect }: { versions: VersionSummary[]; selected: string | null; onSelect(id: string): void }) {
  return (
    <ol aria-label="Versions" className="flex flex-col">
      {versions.map((v) => (
        <li key={v.id}>
          <button
            type="button"
            data-version-id={v.id}
            data-kind={v.kind}
            aria-current={v.id === selected ? 'true' : undefined}
            onClick={() => onSelect(v.id)}
            className="flex w-full gap-3 border-b px-4 py-2.5 text-left text-sm"
            style={{ borderColor: 'var(--line)', background: v.id === selected ? 'var(--accent-soft)' : undefined }}
          >
            <span aria-hidden className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: KIND_COLOR[v.kind] }} />
            <span className="min-w-0">
              <span className="block truncate font-medium">{versionTitle(v)}</span>
              <span className="block text-xs" style={{ color: 'var(--ink-faint)' }} title={new Date(v.createdAt).toLocaleString()}>
                {relativeTime(v.createdAt)}
                {statsLine(v) ? ` · ${statsLine(v)}` : ''}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function Changes({ detail }: { detail: VersionDetail }) {
  const { diff, imageChanges } = detail;
  const rows = foldDiff(diff.lines);
  const nothing = diff.added === 0 && diff.removed === 0 && imageChanges.length === 0;
  return (
    <div className="flex flex-col gap-4">
      {nothing && !diff.truncated && detail.version.manifestSha !== null && <p className="text-sm" style={{ color: 'var(--ink-soft)' }}>This version matches the current document.</p>}
      {imageChanges.length > 0 && (
        <section aria-label="Image changes">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-faint)' }}>Images</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {imageChanges.map((c) => (
              <li key={c.name} data-image-change={c.name}>
                <span className="font-mono text-xs">{c.name}</span>: {imageChangeText(c)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!detail.images && <p className="text-xs" style={{ color: 'var(--ink-faint)' }}>Text only: restoring keeps the current image edits.</p>}
      {(diff.added > 0 || diff.removed > 0 || diff.truncated) && (
        <section aria-label="Text changes">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-faint)' }}>
            Text: restoring adds {diff.added} and removes {diff.removed} line{diff.removed === 1 ? '' : 's'}
          </h3>
          {diff.truncated ? (
            <p className="text-sm">Too many changes to show line by line; the preview shows this version.</p>
          ) : (
            <pre className="overflow-x-auto rounded-md border text-xs leading-5" style={{ borderColor: 'var(--line)', fontFamily: 'var(--font-mono)' }}>
              {rows.map((row, i) =>
                row.op === 'skip' ? (
                  <div key={i} className="px-3 italic" style={{ color: 'var(--ink-faint)', background: 'var(--wash)' }}>
                    {row.count} unchanged line{row.count === 1 ? '' : 's'}
                  </div>
                ) : (
                  <div
                    key={i}
                    data-op={row.op}
                    className="whitespace-pre-wrap px-3"
                    style={{
                      background: row.op === 'add' ? '#e6f4ea' : row.op === 'del' ? '#fdecea' : undefined,
                      color: row.op === 'del' ? '#8a1c1c' : undefined,
                    }}
                  >
                    {row.op === 'add' ? '+ ' : row.op === 'del' ? '- ' : '  '}
                    {row.text || ' '}
                  </div>
                ),
              )}
            </pre>
          )}
        </section>
      )}
    </div>
  );
}

function Preview({ docId, detail, title }: { docId: DocId; detail: VersionDetail; title: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setHtml(null);
    setError(null);
    previewHtml(docId, detail, title).then((h) => live && setHtml(h), (e: unknown) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [docId, detail, title]);
  if (error) return <p className="text-sm" style={{ color: 'var(--danger)' }}>Could not draw the preview: {error}</p>;
  if (html === null) return <p className="text-sm" style={{ color: 'var(--ink-faint)' }}>Drawing the preview...</p>;
  // No allow-scripts, no same-origin: the version's HTML can do nothing but render.
  return <iframe title="Version preview" sandbox="" srcDoc={html} className="h-[70vh] w-full rounded-md border bg-white" style={{ borderColor: 'var(--line)' }} />;
}

function Tab({ active, onClick, children }: { active: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className="border-b-2 px-1 pb-1.5 text-sm font-medium"
      style={{ borderColor: active ? 'var(--accent)' : 'transparent', color: active ? 'var(--ink)' : 'var(--ink-faint)' }}
    >
      {children}
    </button>
  );
}

export function HistoryDrawer({ docId, title, onClose: close, settle, restore: runRestore, onRestored }: HistoryDrawerProps) {
  const toast = useToast();
  const [versions, setVersions] = useState<VersionSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<VersionDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [tab, setTab] = useState<'changes' | 'preview'>('changes');
  const [busy, setBusy] = useState<'save' | 'restore' | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  // The parent's settle changes identity with its session; the drawer wants the latest, once.
  const settleRef = useRef(settle);
  settleRef.current = settle;
  // A restore in flight must finish where it started: no Escape, backdrop or Close meanwhile.
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const onClose = useCallback(() => {
    if (busyRef.current !== 'restore') close();
  }, [close]);

  const refresh = useCallback(async (select?: string) => {
    try {
      const list = await listVersions(docId);
      setVersions(list);
      setListError(null);
      setSelected((current) => select ?? current ?? list[0]?.id ?? null);
    } catch (e) {
      setListError(message(e));
    }
  }, [docId]);

  // Send what was typed first, so the newest saved state is in the comparison.
  useEffect(() => {
    void settleRef.current().finally(() => void refresh());
  }, [refresh]);

  useEffect(() => {
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    setDetail(null);
    setDetailError(null);
    getVersion(docId, selected).then((d) => live && setDetail(d), (e: unknown) => live && setDetailError(message(e)));
    return () => {
      live = false;
    };
  }, [docId, selected]);

  const saveVersion = async () => {
    setBusy('save');
    try {
      if (!(await settleRef.current())) throw new Error('your latest changes are not saved yet');
      const { version, created } = await createVersion(docId, { kind: 'manual' });
      toast.show(created ? 'Version saved' : 'No changes since the last version');
      await refresh(version.id);
    } catch (e) {
      toast.show(`Could not save a version: ${message(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    if (!detail) return;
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

  return (
    <div className="fixed inset-0 z-40 flex justify-end" style={{ background: 'rgb(0 0 0 / 25%)' }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Version history"
        tabIndex={-1}
        className="flex h-full w-[min(1100px,94vw)] flex-col shadow-xl outline-none"
        style={{ background: 'var(--paper)' }}
      >
        <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4" style={{ borderColor: 'var(--line)' }}>
          <h2 className="flex-1 text-sm font-semibold">Version history</h2>
          <button type="button" onClick={() => void saveVersion()} disabled={busy !== null} className={button} style={{ borderColor: 'var(--line-strong)' }}>
            {busy === 'save' ? 'Saving…' : 'Save version'}
          </button>
          <button type="button" onClick={onClose} className={button} style={{ borderColor: 'var(--line-strong)' }}>Close</button>
        </header>
        <div className="flex min-h-0 flex-1">
          <nav className="w-80 shrink-0 overflow-y-auto border-r" style={{ borderColor: 'var(--line)' }}>
            {listError && <p className="p-4 text-sm" style={{ color: 'var(--danger)' }}>Could not load versions: {listError}</p>}
            {!versions && !listError && <p className="p-4 text-sm" style={{ color: 'var(--ink-faint)' }}>Loading...</p>}
            {versions?.length === 0 && <p className="p-4 text-sm">No versions yet.</p>}
            {versions && <Timeline versions={versions} selected={selected} onSelect={setSelected} />}
          </nav>
          <section className="flex min-w-0 flex-1 flex-col overflow-y-auto p-5" aria-label="Selected version">
            {detailError && <p className="text-sm" style={{ color: 'var(--danger)' }}>Could not load this version: {detailError}</p>}
            {!detail && !detailError && selected && <p className="text-sm" style={{ color: 'var(--ink-faint)' }}>Loading...</p>}
            {detail && (
              <>
                <div className="mb-4 flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-base font-semibold">{versionTitle(detail.version)}</h3>
                    <p className="text-xs" style={{ color: 'var(--ink-faint)' }}>
                      {new Date(detail.version.createdAt).toLocaleString()}
                      {statsLine(detail.version) ? ` · ${statsLine(detail.version)}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void restore()}
                    disabled={busy !== null}
                    className="rounded-md px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                    style={{ background: 'var(--accent)' }}
                  >
                    {busy === 'restore' ? 'Restoring…' : 'Restore this version'}
                  </button>
                </div>
                <div role="tablist" className="mb-4 flex gap-4 border-b" style={{ borderColor: 'var(--line)' }}>
                  <Tab active={tab === 'changes'} onClick={() => setTab('changes')}>Changes</Tab>
                  <Tab active={tab === 'preview'} onClick={() => setTab('preview')}>Preview</Tab>
                </div>
                {tab === 'changes' ? <Changes detail={detail} /> : <Preview docId={docId} detail={detail} title={title} />}
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
