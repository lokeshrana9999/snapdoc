/**
 * Left tool rail, undo/redo and zoom controls. Drawing tools come from the registry
 * (label and hotkey), so a new tool shows up here without touching this file; only its
 * icon is optional.
 */
import type { ReactNode } from 'react';
import { tools } from '@snapdoc/annotate';
import { canRedo, canUndo } from './history';
import { CROP, resolveStateView, SELECT } from './store';
import { useEditor, useEditorStore } from './useEditor';

const ICONS: Record<string, ReactNode> = {
  [SELECT]: <path d="M5 3l14 8-6.5 1.8L10 19.5z" />,
  rect: <rect x="4" y="6" width="16" height="12" rx="1" />,
  ellipse: <ellipse cx="12" cy="12" rx="8" ry="6" />,
  arrow: <path d="M5 19L19 5M9 5h10v10" />,
  text: <path d="M5 6h14M12 6v13M9 19h6" />,
  blur: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="1" />
      <path d="M4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16" />
    </>
  ),
  [CROP]: <path d="M7 3v14h14M3 7h14v14" />,
};

const btnBase =
  'group relative flex h-10 w-10 items-center justify-center rounded-lg text-neutral-300 transition-colors hover:bg-neutral-700 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent';

function Icon({ id, label }: { id: string; label: string }) {
  const body = ICONS[id];
  if (!body) return <span className="text-sm font-semibold">{label.slice(0, 1)}</span>;
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {body}
    </svg>
  );
}

function Tip({ label, hotkey, side = 'right' }: { label: string; hotkey?: string; side?: 'right' | 'bottom' }) {
  const pos = side === 'right' ? 'left-full top-1/2 ml-2 -translate-y-1/2' : 'left-1/2 top-full mt-2 -translate-x-1/2';
  return (
    <span
      role="tooltip"
      className={`pointer-events-none absolute z-30 flex items-center gap-1.5 whitespace-nowrap rounded-md bg-black px-2 py-1 text-xs text-white opacity-0 shadow-lg transition-opacity delay-300 group-hover:opacity-100 group-focus-visible:opacity-100 ${pos}`}
    >
      {label}
      {hotkey && <kbd className="rounded bg-neutral-700 px-1 font-mono text-[10px] text-neutral-200">{hotkey}</kbd>}
    </span>
  );
}

export function ToolRail() {
  const store = useEditorStore();
  const active = useEditor((s) => s.tool);
  const entries = [
    { id: SELECT, label: 'Select', hotkey: 'V' },
    ...tools.map((t) => ({ id: t.type, label: t.label, hotkey: t.hotkey })),
    { id: CROP, label: 'Crop', hotkey: 'C' },
  ];
  return (
    <nav aria-label="Tools" className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-neutral-700 bg-neutral-900 py-3">
      {entries.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-label={t.hotkey ? `${t.label} (${t.hotkey})` : t.label}
          aria-pressed={active === t.id}
          onClick={() => store.getState().setTool(t.id)}
          className={`${btnBase} ${active === t.id ? 'bg-blue-600 text-white hover:bg-blue-600' : ''}`}
        >
          <Icon id={t.id} label={t.label} />
          <Tip label={t.label} hotkey={t.hotkey} />
        </button>
      ))}
    </nav>
  );
}

const undoIcon = <path d="M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3" />;
const redoIcon = <path d="M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3" />;

export function HistoryButtons() {
  const store = useEditorStore();
  const history = useEditor((s) => s.history);
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? 'Cmd' : 'Ctrl';
  return (
    <div className="flex items-center gap-1">
      <button type="button" aria-label="Undo" disabled={!canUndo(history)} onClick={() => store.getState().undo()} className={btnBase}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{undoIcon}</svg>
        <Tip label="Undo" hotkey={`${mod}+Z`} side="bottom" />
      </button>
      <button type="button" aria-label="Redo" disabled={!canRedo(history)} onClick={() => store.getState().redo()} className={btnBase}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{redoIcon}</svg>
        <Tip label="Redo" hotkey={`${mod}+Shift+Z`} side="bottom" />
      </button>
    </div>
  );
}

const small =
  'flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-sm text-neutral-200 hover:bg-neutral-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400';

export function ZoomControls() {
  const store = useEditorStore();
  const percent = useEditor((s) => Math.round(resolveStateView(s).scale * 100));
  const fit = useEditor((s) => s.view.zoom === null);
  return (
    <div className="flex items-center gap-0.5" role="group" aria-label="Zoom">
      <button type="button" aria-label="Zoom out" onClick={() => store.getState().zoomBy(1 / 1.25)} className={small}>
        -
      </button>
      <span className="w-12 text-center text-sm tabular-nums text-neutral-300" aria-live="polite">
        {percent}%
      </span>
      <button type="button" aria-label="Zoom in" onClick={() => store.getState().zoomBy(1.25)} className={small}>
        +
      </button>
      <button
        type="button"
        aria-pressed={fit}
        onClick={() => store.getState().zoomFit()}
        className={`${small} ${fit ? 'text-white' : ''}`}
        title="Fit to window"
      >
        Fit
      </button>
    </div>
  );
}
