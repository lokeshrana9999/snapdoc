import { memo } from 'react';
import type { DocId, DocSummary } from '@snapdoc/contracts';
import { HeaderMenu } from './HeaderMenu';

export interface SidebarProps {
  docs: DocSummary[] | null;
  error: string | null;
  activeId: DocId | null;
  onRetry(): void;
}

/**
 * Document list, as a header popover: a "Documents" button opens a quiet list of plain links (the
 * hash route does the navigation). The `nav` is rendered while the popover is open.
 */
export const Sidebar = memo(function Sidebar({ docs, error, activeId, onRetry }: SidebarProps) {
  return (
    <HeaderMenu label="Documents" icon="file" buttonTestId="documents-button" panelTestId="documents-popover">
      {(close) => (
        <nav aria-label="Documents" className="snap-doclist">
          <ul>
            {docs === null && !error && <li className="t-meta">Loading...</li>}
            {error && (
              <li className="t-meta" style={{ color: 'var(--t-danger)' }}>
                {error}{' '}
                <button type="button" className="underline" onClick={onRetry}>
                  Retry
                </button>
              </li>
            )}
            {docs?.map((doc) => (
              <li key={doc.id}>
                <a href={`#/doc/${doc.id}`} aria-current={doc.id === activeId ? 'page' : undefined} onClick={close}>
                  {doc.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </HeaderMenu>
  );
});
