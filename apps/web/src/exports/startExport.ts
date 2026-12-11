/**
 * Start an export of what the user sees. The server renders the document as stored, so unsaved
 * local changes are saved first: the editor hands its pending text to the sync (`flushPending`),
 * then `sync.flush()` waits for the save to settle. If the doc is still not saved afterwards
 * (offline, conflict, permanent error) the export is not started, because it would silently omit
 * the user's latest changes.
 */
import type { DocId, ExportAccepted } from '@snapdoc/contracts';
import { ApiError, requestExport } from '../api';
import type { DocSync } from '../sync';

export interface StartExportDeps {
  docId: DocId;
  sync: DocSync | null;
  /** Serialise edits the editor has typed but not yet given to the sync. */
  flushPending?: () => void;
  force?: boolean;
  request?: (docId: DocId, opts: { force?: boolean }) => Promise<ExportAccepted>;
}

export type StartExportResult =
  | { ok: true; accepted: ExportAccepted }
  | { ok: false; message: string };

export const QUEUE_FULL_MESSAGE = 'Export queue is full, try again in a moment';

export function exportErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return QUEUE_FULL_MESSAGE;
    if (error.status === 422) return error.message;
    return `Export failed: ${error.message}`;
  }
  return `Export failed: ${error instanceof Error ? error.message : String(error)}`;
}

export async function startExport(deps: StartExportDeps): Promise<StartExportResult> {
  const { docId, sync, flushPending, force } = deps;
  const request = deps.request ?? requestExport;
  if (sync) {
    try {
      flushPending?.();
      await sync.flush();
    } catch {
      /* fall through: the state check below decides */
    }
    if (sync.getState().status !== 'saved') {
      return { ok: false, message: 'Your latest changes are not saved yet, so the export was not started. Try again once the document shows Saved.' };
    }
  }
  try {
    return { ok: true, accepted: await request(docId, force ? { force: true } : {}) };
  } catch (error) {
    return { ok: false, message: exportErrorMessage(error) };
  }
}
