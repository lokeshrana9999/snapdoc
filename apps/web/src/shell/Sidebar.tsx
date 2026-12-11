import type { DocId, DocSummary } from '@snapdoc/contracts';

export interface SidebarProps {
  docs: DocSummary[] | null;
  error: string | null;
  activeId: DocId | null;
  onRetry(): void;
}

/** Document list. Plain links: the hash route does the navigation. */
export function Sidebar({ docs, error, activeId, onRetry }: SidebarProps) {
  return (
    <nav aria-label="Documents" className="flex h-full w-64 shrink-0 flex-col border-r" style={{ borderColor: 'var(--line)', background: '#f6f6f4' }}>
      <div className="flex h-12 items-center gap-2 px-5">
        <span className="grid h-6 w-6 place-content-center rounded-md text-[13px] font-bold text-white" style={{ background: 'var(--ink)' }} aria-hidden>
          s
        </span>
        <span className="text-[15px] font-semibold tracking-tight">snapdoc</span>
      </div>
      <p className="px-5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-faint)' }}>
        Documents
      </p>
      <ul className="flex-1 overflow-y-auto px-2 pb-4">
        {docs === null && !error && <li className="px-3 py-2 text-sm" style={{ color: 'var(--ink-faint)' }}>Loading...</li>}
        {error && (
          <li className="px-3 py-2 text-sm" style={{ color: 'var(--danger)' }}>
            {error}{' '}
            <button type="button" className="underline" onClick={onRetry}>
              Retry
            </button>
          </li>
        )}
        {docs?.map((doc) => {
          const active = doc.id === activeId;
          return (
            <li key={doc.id}>
              <a
                href={`#/doc/${doc.id}`}
                aria-current={active ? 'page' : undefined}
                className="block rounded-md px-3 py-2 text-sm leading-snug transition-colors hover:bg-black/5"
                style={active ? { background: '#ecece8', fontWeight: 600 } : { color: 'var(--ink-soft)' }}
              >
                {doc.title}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
