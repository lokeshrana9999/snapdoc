import { Icon, type IconName } from '../shell/Icon';
import type { DocSync, SaveStatus } from './docSync';
import { useSaveState } from './useSaveState';

const LABEL: Record<SaveStatus, string> = {
  saved: 'Saved',
  saving: 'Saving…',
  unsaved: 'Unsaved',
  offline: 'Offline – retrying',
  conflict: 'Conflict',
};

const ICON: Record<SaveStatus, IconName> = {
  saved: 'check',
  saving: 'spinner',
  unsaved: 'edit',
  offline: 'alert',
  conflict: 'alert',
};

const TONE: Record<SaveStatus, string> = {
  saved: 'var(--t-quiet)',
  saving: 'var(--t-quiet)',
  unsaved: 'var(--t-caution)',
  offline: 'var(--t-danger)',
  conflict: 'var(--t-danger)',
};

export function SaveBadge({ status, title, className = '' }: { status: SaveStatus; title?: string; className?: string }) {
  return (
    <span
      role="status"
      aria-live="polite"
      title={title}
      data-status={status}
      className={`inline-flex items-center gap-1.5 text-xs ${className}`}
      style={{ color: TONE[status] }}
    >
      <Icon name={ICON[status]} size={15} />
      {LABEL[status]}
    </span>
  );
}

/** Dot + label for the document's save state. */
export function SaveIndicator({ sync, className }: { sync: DocSync | null; className?: string }) {
  const { status, lastSavedAt, error } = useSaveState(sync);
  const title =
    status === 'offline' && error
      ? error
      : lastSavedAt
        ? `Last saved ${new Date(lastSavedAt).toLocaleTimeString()}`
        : undefined;
  return <SaveBadge status={status} title={title} className={className} />;
}
