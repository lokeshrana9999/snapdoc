import type { ReactNode } from 'react';
import { AiChip } from '../ai';
import { SaveIndicator, type DocSync } from '../sync';

/** Document title on the left, save state on the right. */
export function TopBar({ title, sync, children }: { title: string; sync: DocSync | null; children?: ReactNode }) {
  return (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5 md:h-12 md:flex-nowrap md:gap-4 md:px-6 md:py-0" style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}>
      <h1 className="min-w-0 flex-1 truncate text-sm font-semibold" title={title}>
        {title}
      </h1>
      {children}
      <AiChip />
      <SaveIndicator sync={sync} />
    </header>
  );
}
