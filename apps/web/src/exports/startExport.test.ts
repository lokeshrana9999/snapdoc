import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import type { DocSync, SaveState } from '../sync';
import { exportErrorMessage, QUEUE_FULL_MESSAGE, startExport } from './startExport';
import { job } from './testUtils';

function fakeSync(statusAfterFlush: SaveState['status'], order: string[]): DocSync {
  let status: SaveState['status'] = 'unsaved';
  return {
    change: () => undefined,
    flush: async () => {
      order.push('flush');
      status = statusAfterFlush;
    },
    resolve: async () => '',
    adopt: async () => undefined,
    getState: () => ({ status, lastSavedAt: null, rev: 1, error: null }),
    subscribe: () => () => undefined,
    draftsSettled: async () => undefined,
    dispose: () => undefined,
  };
}

describe('startExport', () => {
  it('hands over pending edits, waits for the save, then requests the export', async () => {
    const order: string[] = [];
    const request = vi.fn(async () => {
      order.push('request');
      return { jobId: 'j1', job: job() };
    });
    const result = await startExport({
      docId: 'welcome',
      sync: fakeSync('saved', order),
      flushPending: () => order.push('pending'),
      request,
    });
    expect(result.ok).toBe(true);
    expect(order).toEqual(['pending', 'flush', 'request']);
    expect(request).toHaveBeenCalledWith('welcome', {});
  });

  it('passes force through', async () => {
    const request = vi.fn(async () => ({ jobId: 'j1', job: job() }));
    await startExport({ docId: 'welcome', sync: null, force: true, request });
    expect(request).toHaveBeenCalledWith('welcome', { force: true });
  });

  it('does not export while the latest changes are unsaved', async () => {
    const request = vi.fn();
    const result = await startExport({ docId: 'welcome', sync: fakeSync('offline', []), request });
    expect(result.ok).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('maps 429 and 422 to readable messages', async () => {
    const queueFull = await startExport({
      docId: 'welcome',
      sync: null,
      request: async () => {
        throw new ApiError(429, 'queue_full', 'busy');
      },
    });
    expect(queueFull).toEqual({ ok: false, message: QUEUE_FULL_MESSAGE });
    expect(exportErrorMessage(new ApiError(422, 'unexportable_edit', 'Image a.png has an edit that cannot be rendered'))).toBe(
      'Image a.png has an edit that cannot be rendered',
    );
    expect(exportErrorMessage(new ApiError(500, 'x', 'boom'))).toBe('Export failed: boom');
    expect(exportErrorMessage(new TypeError('Failed to fetch'))).toBe('Export failed: Failed to fetch');
  });
});
