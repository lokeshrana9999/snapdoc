/**
 * The toolbar's AI button and its action menu (Rewrite, Shorten, Fix grammar, Turn into steps).
 *
 * The caller only mounts this when AI is available, so Ctrl+J (registered here) does nothing,
 * and is not swallowed, when AI is off. Items whose action cannot run on the current selection are
 * disabled with the reason as their tooltip and accessible description.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import type { EditorState } from '@tiptap/pm/state';
import type { AiTransformFeature } from '@snapdoc/contracts';
import { useEditorState } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { Icon } from '../../shell/Icon';
import { ineligibleReason } from './selection';
import { registerAiMenuOpener } from './suggestion';
import './ai.css';

const ITEMS: ReadonlyArray<{ feature: AiTransformFeature; label: string }> = [
  { feature: 'rewrite', label: 'Rewrite' },
  { feature: 'shorten', label: 'Shorten' },
  { feature: 'fix_grammar', label: 'Fix grammar' },
  { feature: 'steps', label: 'Turn into steps' },
];

type Reasons = Record<AiTransformFeature, string | null>;

export interface AiMenuProps {
  editor: Editor;
  onRun(feature: AiTransformFeature): void;
  onCompose(): void;
  focusCard(): boolean;
}

export function invocationMode(state: EditorState): 'write' | 'transform' {
  return state.selection instanceof TextSelection && !state.selection.empty ? 'transform' : 'write';
}

export function AiMenu({ editor, onRun, onCompose, focusCard }: AiMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const root = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  const activate = useCallback(() => {
    if (invocationMode(editor.state) === 'write') {
      setOpen(false);
      onCompose();
      return true;
    }
    return false;
  }, [editor, onCompose]);

  const close = useCallback((refocus: boolean) => {
    focusFirst.current = false;
    setOpen(false);
    if (refocus && !editor.isDestroyed) editor.view.focus();
  }, [editor]);

  // Ctrl+J: open from the keyboard and move focus into the menu.
  useEffect(
    () =>
      registerAiMenuOpener(editor, () => {
        if (editor.view.composing || !editor.isEditable) return false;
        if (focusCard() || activate()) return true;
        // Already open (by mouse): move focus in now instead of leaving a flag for the next open.
        if (menu.current) menu.current.querySelector<HTMLButtonElement>('button:not([aria-disabled])')?.focus();
        else focusFirst.current = true;
        setOpen(true);
        return true;
      }),
    [editor, activate, focusCard],
  );

  // The menu is fixed-positioned under the button: the toolbar scrolls horizontally and would clip it.
  useLayoutEffect(() => {
    if (!open) return;
    const rect = root.current?.getBoundingClientRect();
    if (rect) setPos({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 248)), top: rect.bottom + 4 });
  }, [open]);

  useEffect(() => {
    if (!open || !pos) return;
    if (focusFirst.current) {
      focusFirst.current = false;
      (menu.current?.querySelector<HTMLButtonElement>('button:not([aria-disabled])')
        ?? menu.current?.querySelector<HTMLButtonElement>('button'))?.focus();
    }
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !root.current?.contains(e.target) && !menu.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Closing the menu is all this Esc does: it must not also discard a staged suggestion.
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    const onViewport = () => setOpen(false);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onViewport);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onViewport);
    };
  }, [open, close]);

  // The items re-check eligibility before calling this, so it only closes the menu and hands over.
  const run = (feature: AiTransformFeature) => {
    setOpen(false);
    editor.view.focus();
    onRun(feature);
  };

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (!items.length || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <span ref={root} className="relative inline-flex">
      {/* The same attributes the toolbar's own button carries (name, popup, testid, selection kept),
          drawn as the Trace AI button: proposal tint with the ai icon. */}
      <button
        type="button"
        title="AI actions (Ctrl+J)"
        aria-label="AI actions (Ctrl+J)"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="ai-button"
        // Keep the editor selection: a toolbar click must not blur the document.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { if (!activate()) setOpen((o) => !o); }}
        className="t-btn t-ai shrink-0"
      >
        <Icon name="ai" />
        AI
      </button>
      {open && pos && (
        <div
          ref={menu}
          role="menu"
          aria-label="AI actions"
          onKeyDown={onMenuKeyDown}
          className="ai-menu snap-pop fixed z-50"
          style={{ left: pos.left, top: pos.top }}
        >
          <AiMenuItems editor={editor} onRun={run} />
        </div>
      )}
    </span>
  );
}

/** Why each action cannot run on the current selection (null: it can). */
export function eligibilityReasons(state: EditorState): Reasons {
  return {
    rewrite: ineligibleReason(state, 'rewrite'),
    shorten: ineligibleReason(state, 'shorten'),
    fix_grammar: ineligibleReason(state, 'fix_grammar'),
    steps: ineligibleReason(state, 'steps'),
  };
}

/**
 * The menu's rows. Mounted only while the menu is open, so the eligibility checks (and the
 * editor-state subscription that drives them) cost nothing the rest of the time.
 */
function AiMenuItems({ editor, onRun }: { editor: Editor; onRun(feature: AiTransformFeature): void }) {
  const reasons = useEditorState({ editor, selector: ({ editor: e }) => eligibilityReasons(e.state) });
  return (
    <>
      {ITEMS.map(({ feature, label }) => {
        const reason = reasons[feature];
        return (
          <button
            key={feature}
            type="button"
            role="menuitem"
            data-testid={`ai-action-${feature}`}
            // aria-disabled, not `disabled`: the item stays reachable by keyboard so its reason is too.
            aria-disabled={reason !== null ? true : undefined}
            title={reason ?? undefined}
            aria-description={reason ?? undefined}
            // Keep the editor selection while clicking, as the toolbar buttons do.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!reason) onRun(feature);
            }}
            className="ai-menu__item"
          >
            <Icon name="ai" />
            <span>
              {label}
              {reason && <span className="ai-menu__reason">{reason}</span>}
            </span>
          </button>
        );
      })}
    </>
  );
}
