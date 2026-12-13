import { createGuide, setGuideTrash, trashedGuides } from '../api';
import { navigateToDoc } from './useDocRoute';
import { memo, useEffect, useState } from 'react';
import type { DocId, DocSummary } from '@snapdoc/contracts';
import { HeaderMenu } from './HeaderMenu';

export interface SidebarProps {
  docs: DocSummary[] | null;
  error: string | null;
  activeId: DocId | null;
  onRetry(): void;
  deletedId: React.MutableRefObject<string | null>;
  settle(): Promise<boolean>;
  renameRef: React.RefObject<((title: string) => void) | null>;
}

/**
 * Document list, as a header popover: a "Documents" button opens a quiet list of plain links (the
 * hash route does the navigation). The `nav` is rendered while the popover is open.
 */
export const Sidebar = memo(function Sidebar(props: SidebarProps) {
  const { docs, error, activeId, onRetry } = props;
  return (
    <HeaderMenu label="Documents" icon="file" buttonTestId="documents-button" panelTestId="documents-popover">
      {(close) => (
        <nav aria-label="Documents" className="snap-doclist">
          <GuideActions {...props} close={close} />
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

function GuideActions({ docs, activeId, settle, renameRef, deletedId, close, onRetry }: SidebarProps & { close(): void }) {
  const current = docs?.find(doc => doc.id === activeId);
  const [mode, setMode] = useState<'rename' | 'delete' | null>(null);
  const [title, setTitle] = useState(current?.title ?? '');
  const [trash, setTrash] = useState<DocSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  useEffect(() => {
    void trashedGuides().then(setTrash, () => setFailure('Could not load trash.'));
  }, []);

  async function act(action: 'new' | 'delete' | 'restore' | 'rename', id = activeId) {
    setBusy(true);
    try {
      if (action === 'rename') {
        if (!renameRef.current) throw new Error('Wait for the editor to open.');
        renameRef.current(title.trim());
      } else {
        if (activeId && !(await settle())) throw new Error('Save your changes first.');
        let next: string | undefined;
        if (action === 'new') next = (await createGuide()).id;
        else if (id) {
          await setGuideTrash(id, action === 'delete');
          if (action === 'delete') deletedId.current = id;
          else next = id;
        }
        onRetry();
        if (next) navigateToDoc(next);
      }
      close();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Could not update guides.');
    } finally {
      setBusy(false);
    }
  }

  return <fieldset className="guide-actions" disabled={busy}>
    {failure && <p role="alert">{failure}</p>}
    {mode === 'rename' ? <form onSubmit={e => { e.preventDefault(); void act('rename'); }}>
      <input autoFocus aria-label="Guide title" value={title} maxLength={160} onChange={e => setTitle(e.target.value)} />
      <button className="t-btn t-soft" disabled={!title.trim()}>Save title</button>
      <button type="button" className="t-btn" onClick={() => setMode(null)}>Cancel</button>
    </form> : mode === 'delete' ? <>
      <p>Delete “{current?.title}”? You can restore it from Documents.</p>
      <button className="t-btn t-soft" onClick={() => void act('delete')}>Move to trash</button>
      <button className="t-btn" onClick={() => setMode(null)}>Cancel</button>
    </> : <>
      <button className="t-btn t-soft" onClick={() => void act('new')}>New guide</button>
      {current && <>
        <button className="t-btn" onClick={() => setMode('rename')}>Rename</button>
        <button className="t-btn" onClick={() => setMode('delete')}>Delete</button>
      </>}
      {trash.length > 0 && <div className="guide-trash">
        <p className="t-meta">Trash</p>
        {trash.map(d => <button className="t-btn" key={d.id} onClick={() => void act('restore', d.id)}>Restore {d.title}</button>)}
      </div>}
    </>}
  </fieldset>;
}
