import type { DocSync, SaveStatus } from './docSync';
import { useSaveState } from './useSaveState';

const LABEL: Record<SaveStatus, string> = {
  saved: 'Saved',
  saving: 'Saving…',
  unsaved: 'Unsaved',
  offline: 'Offline – retrying',
  conflict: 'Conflict',
};

const DOT: Record<SaveStatus, string> = {
  saved: 'bg-emerald-500',
  saving: 'bg-sky-500 animate-pulse',
  unsaved: 'bg-amber-500',
  offline: 'bg-red-500 animate-pulse',
  conflict: 'bg-red-600',
};

export function SaveBadge({ status, title, className = '' }: { status: SaveStatus; title?: string; className?: string }) {
  return (
    <span
      role="status"
      aria-live="polite"
      title={title}
      data-status={status}
      className={`inline-flex items-center gap-1.5 text-xs text-neutral-600 ${className}`}
    >
      <span aria-hidden className={`h-2 w-2 rounded-full ${DOT[status]}`} />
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
