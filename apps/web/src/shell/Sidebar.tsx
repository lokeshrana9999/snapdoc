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
    <nav aria-label="Documents" className="flex max-h-[28vh] w-full shrink-0 flex-col overflow-y-auto border-b md:h-full md:max-h-none md:w-64 md:border-b-0 md:border-r" style={{ borderColor: 'var(--line)', background: 'var(--canvas)' }}>
      <div className="flex h-12 items-center gap-2 px-5">
        <span className="grid h-6 w-6 place-content-center rounded-md text-[13px] font-bold" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }} aria-hidden>
          s
        </span>
        <span className="text-[18px] tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>snapdoc</span>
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
                className="block rounded-md border px-3 py-2 text-sm leading-snug transition-colors hover:bg-black/5"
                style={active
                  ? { background: 'var(--paper)', borderColor: 'var(--line)', fontWeight: 600, boxShadow: '0 1px 2px rgb(28 26 22 / 0.05)' }
                  : { color: 'var(--ink-soft)', borderColor: 'transparent' }}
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
