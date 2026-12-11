/**
 * The toolbar's AI button and its action menu (Rewrite, Shorten, Fix grammar, Turn into steps).
 *
 * The caller only mounts this when AI is available, so Ctrl+J (registered here) does nothing,
 * and is not swallowed, when AI is off. Items whose action cannot run on the current selection are
 * disabled with the reason as their tooltip and accessible description.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import type { Editor } from '@tiptap/core';
import type { AiFeature } from '@snapdoc/contracts';
import { useEditorState } from '@tiptap/react';
import type { BtnProps } from '../Toolbar';
import { ineligibleReason } from './selection';
import { registerAiMenuOpener } from './suggestion';

const ITEMS: ReadonlyArray<{ feature: AiFeature; label: string }> = [
  { feature: 'rewrite', label: 'Rewrite' },
  { feature: 'shorten', label: 'Shorten' },
  { feature: 'fix_grammar', label: 'Fix grammar' },
  { feature: 'steps', label: 'Turn into steps' },
];

type Reasons = Record<AiFeature, string | null>;

export interface AiMenuProps {
  editor: Editor;
  onRun(feature: AiFeature): void;
  /** The toolbar's own button, so the AI entry keeps the editor selection the same way. */
  Button: ComponentType<BtnProps>;
}

export function AiMenu({ editor, onRun, Button }: AiMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const root = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);

  const reasons = useEditorState({
    editor,
    selector: ({ editor: e }): Reasons => ({
      rewrite: ineligibleReason(e.state, 'rewrite'),
      shorten: ineligibleReason(e.state, 'shorten'),
      fix_grammar: ineligibleReason(e.state, 'fix_grammar'),
      steps: ineligibleReason(e.state, 'steps'),
    }),
  });

  const close = useCallback((refocus: boolean) => {
    focusFirst.current = false;
    setOpen(false);
    if (refocus && !editor.isDestroyed) editor.view.focus();
  }, [editor]);

  // Ctrl+J: open from the keyboard and move focus into the menu.
  useEffect(
    () =>
      registerAiMenuOpener(editor, () => {
        // Already open (by mouse): move focus in now instead of leaving a flag for the next open.
        if (menu.current) menu.current.querySelector<HTMLButtonElement>('button:not([aria-disabled])')?.focus();
        else focusFirst.current = true;
        setOpen(true);
        return true;
      }),
    [editor],
  );

  // The menu is fixed-positioned under the button: the toolbar scrolls horizontally and would clip it.
  useLayoutEffect(() => {
    if (!open) return;
    const rect = root.current?.getBoundingClientRect();
    if (rect) setPos({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 232)), top: rect.bottom + 4 });
  }, [open]);

  useEffect(() => {
    if (!open || !pos) return;
    if (focusFirst.current) {
      focusFirst.current = false;
      menu.current?.querySelector<HTMLButtonElement>('button:not([aria-disabled])')?.focus();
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

  const run = (feature: AiFeature) => {
    if (reasons[feature]) return;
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
      <Button
        label="AI actions (Ctrl+J)"
        active={open}
        testId="ai-button"
        popup="menu"
        expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="flex items-center gap-1">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
            <path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9L12 2zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9L19 14z" />
          </svg>
          AI
        </span>
      </Button>
      {open && pos && (
        <div
          ref={menu}
          role="menu"
          aria-label="AI actions"
          onKeyDown={onMenuKeyDown}
          className="fixed z-50 w-56 rounded-lg border p-1 shadow-lg"
          style={{ left: pos.left, top: pos.top, background: 'var(--paper)', borderColor: 'var(--line-strong)' }}
        >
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
                onClick={() => run(feature)}
                className="flex w-full flex-col rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-black/5 focus:bg-black/5 focus:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                style={{ color: 'var(--ink)' }}
              >
                <span className="font-medium">{label}</span>
                {reason && (
                  <span className="text-[11.5px] leading-snug" style={{ color: 'var(--ink-faint)' }}>
                    {reason}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </span>
  );
}
