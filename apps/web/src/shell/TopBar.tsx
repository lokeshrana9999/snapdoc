import type { ReactNode } from 'react';
import { AiChip } from '../ai';
import { SaveIndicator, type DocSync } from '../sync';

/** Document title on the left, save state on the right. */
export function TopBar({ title, sync, children }: { title: string; sync: DocSync | null; children?: ReactNode }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-4 border-b px-6" style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}>
      <h1 className="min-w-0 flex-1 truncate text-sm font-semibold" title={title}>
        {title}
      </h1>
      {children}
      <AiChip />
      <SaveIndicator sync={sync} />
    </header>
  );
}
