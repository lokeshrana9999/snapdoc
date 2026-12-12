import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Icon, type IconName } from './Icon';

/** Where a fixed popover starts: just under the element that opens it (the header can wrap on a phone). */
export function usePanelTop(open: boolean, anchor: RefObject<HTMLElement | null>): number | null {
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const rect = anchor.current?.getBoundingClientRect();
    if (rect) setTop(rect.bottom + 8);
  }, [open, anchor]);
  // A resize moves the anchor: close rather than leave a popover hanging in the old place.
  return open ? top : null;
}

export interface HeaderMenuProps {
  label: string;
  icon: IconName;
  /** The visible label is dropped under 850 px; the accessible name (aria-label) stays. */
  children: (close: () => void) => ReactNode;
  buttonTestId?: string;
  panelTestId?: string;
  disabled?: boolean;
}

/**
 * A quiet `.t-btn` with `aria-expanded` that opens a `.snap-pop` below the header. Closes on Escape
 * (focus returns to the button), on a press outside, and when the window is resized.
 */
export function HeaderMenu({ label, icon, children, buttonTestId, panelTestId, disabled }: HeaderMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const top = usePanelTop(open, wrapper);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (e.target instanceof Node && wrapper.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key !== 'Escape' || !open) return;
    e.stopPropagation();
    setOpen(false);
    button.current?.focus();
  };

  return (
    <span ref={wrapper} onKeyDown={onKeyDown} className="snap-menu-wrap">
      <button
        ref={button}
        type="button"
        className="t-btn snap-collapse"
        data-testid={buttonTestId}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={icon} />
        <span className="snap-lbl">{label}</span>
      </button>
      {open && (
        <div id={panelId} data-testid={panelTestId} className="snap-pop snap-menu" style={top === null ? { visibility: 'hidden' } : { top }}>
          {children(() => setOpen(false))}
        </div>
      )}
    </span>
  );
}
