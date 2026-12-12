import type { ReactNode } from 'react';
import { AiChip } from '../ai';
import { SaveIndicator, type DocSync } from '../sync';
import { Logo } from './Icon';

export interface TopBarProps {
  title: string;
  sync: DocSync | null;
  /** The documents popover. */
  documents: ReactNode;
  /** Receives the (empty) header slot the editor portals its Outline button into under 1000 px. */
  outlineSlotRef: (el: HTMLSpanElement | null) => void;
  /** History and Export, right-aligned after the AI chip. */
  children?: ReactNode;
}

/**
 * The 66 px header: brand, breadcrumb (hidden under 850 px), then documents, outline (narrow only),
 * save status, AI chip, History and Export.
 */
export function TopBar({ title, sync, documents, outlineSlotRef, children }: TopBarProps) {
  return (
    <header className="snap-header">
      <div className="snap-brand">
        <Logo />
        <span className="snap-brand-word">snapdoc</span>
      </div>
      <div className="snap-crumb">
        <span>Documents</span>
        <span aria-hidden="true">/</span>
        <h1 title={title}>{title}</h1>
      </div>
      <div className="snap-actions">
        {documents}
        <span ref={outlineSlotRef} className="contents" />
        <SaveIndicator sync={sync} />
        <AiChip />
        {children}
      </div>
    </header>
  );
}
