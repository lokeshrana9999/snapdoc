/**
 * Tool bar, undo/redo and zoom controls (Trace). Drawing tools come from the registry (label,
 * hotkey, icon, order), so a new tool shows up here without touching this file. Select leads and
 * Crop (an editor mode, not a registry tool) sits after Blur, where the design puts it.
 */
import { memo, useMemo } from 'react';
import { tools } from '@snapdoc/annotate';
import { Icon, ICON_PATHS, type IconName } from '../shell/Icon';
import { CROP, resolveStateView, SELECT } from './store';
import { useEditor, useEditorStore } from './useEditor';

/** Same stroke as <Icon>, for a path that is not in the Trace set (Select, and a tool the set does not draw). */
function PathIcon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

const SELECT_PATH = 'M5 3l14 8-6.5 1.8L10 19.5z';

interface Entry {
  id: string;
  label: string;
  hotkey: string | undefined;
  /** Registry icon path, used only when the Trace set has no icon of that name. */
  path: string | undefined;
}

const isTraceIcon = (id: string): id is IconName => id in ICON_PATHS;

function ToolIcon({ entry }: { entry: Entry }) {
  if (isTraceIcon(entry.id)) return <Icon name={entry.id} size={18} />;
  if (entry.path) return <PathIcon d={entry.path} />;
  return <span aria-hidden="true">{entry.label.slice(0, 1)}</span>;
}

/**
 * Where Crop (an editor mode, not a registry tool) sits among the registry's `order` values: after
 * the tools that edit the picture's pixels, before the markers (Step, Spotlight). The registry
 * order itself is untouched; no tool type is named here (packages/annotate/test/extend.test.ts).
 */
const CROP_SLOT = 55;

function entries(): Entry[] {
  const toEntry = (t: (typeof tools)[number]): Entry => ({ id: t.type, label: t.label, hotkey: t.hotkey, path: t.icon });
  const before = tools.filter((t) => (t.order ?? Infinity) < CROP_SLOT).map(toEntry);
  const after = tools.filter((t) => (t.order ?? Infinity) >= CROP_SLOT).map(toEntry);
  const crop: Entry = { id: CROP, label: 'Crop', hotkey: 'C', path: undefined };
  return [{ id: SELECT, label: 'Select', hotkey: 'V', path: SELECT_PATH }, ...before, crop, ...after];
}

function Tip({ label, hotkey }: { label: string; hotkey?: string }) {
  return (
    <span role="tooltip" className="snap-an-tip">
      {label}
      {hotkey && <kbd>{hotkey}</kbd>}
    </span>
  );
}

export const ToolRail = memo(function ToolRail() {
  const store = useEditorStore();
  const active = useEditor((s) => s.tool);
  const rail = useMemo(entries, []); // the registry is fixed once the editor is open
  return (
    <nav aria-label="Tools" className="snap-an-tools">
      {rail.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-label={t.hotkey ? `${t.label} (${t.hotkey})` : t.label}
          aria-pressed={active === t.id}
          onClick={() => store.getState().setTool(t.id)}
          className="t-btn snap-an-tool"
        >
          <ToolIcon entry={t} />
          <span aria-hidden="true">{t.label}</span>
          {t.hotkey && (
            <kbd aria-hidden="true" className="snap-kbd">
              {t.hotkey}
            </kbd>
          )}
        </button>
      ))}
    </nav>
  );
});

export const HistoryButtons = memo(function HistoryButtons() {
  const store = useEditorStore();
  // Two booleans, not the history object: a style edit changes the history on every commit.
  const undoable = useEditor((s) => s.history.past.length > 0);
  const redoable = useEditor((s) => s.history.future.length > 0);
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? 'Cmd' : 'Ctrl';
  return (
    <div className="snap-an-group">
      <button type="button" aria-label="Undo" disabled={!undoable} onClick={() => store.getState().undo()} className="t-btn t-icon snap-an-tipped">
        <Icon name="undo" />
        <Tip label="Undo" hotkey={`${mod}+Z`} />
      </button>
      <button type="button" aria-label="Redo" disabled={!redoable} onClick={() => store.getState().redo()} className="t-btn t-icon snap-an-tipped">
        <Icon name="redo" />
        <Tip label="Redo" hotkey={`${mod}+Shift+Z`} />
      </button>
    </div>
  );
});

export const ZoomControls = memo(function ZoomControls() {
  const store = useEditorStore();
  const percent = useEditor((s) => Math.round(resolveStateView(s).scale * 100));
  const fit = useEditor((s) => s.view.zoom === null);
  return (
    <div className="snap-an-group" role="group" aria-label="Zoom">
      <button type="button" aria-label="Zoom out" onClick={() => store.getState().zoomBy(1 / 1.25)} className="t-btn t-icon">
        -
      </button>
      <span className="snap-an-percent" aria-live="polite">
        {percent}%
      </span>
      <button type="button" aria-label="Zoom in" onClick={() => store.getState().zoomBy(1.25)} className="t-btn t-icon">
        +
      </button>
      <button type="button" aria-pressed={fit} onClick={() => store.getState().zoomFit()} className="t-btn" title="Fit to window">
        Fit
      </button>
    </div>
  );
});
