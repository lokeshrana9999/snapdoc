/** Shared helpers for the sync tests. Not part of the public API. */
import type { DocDetail, DocId, SaveConflict } from '@snapdoc/contracts';
import { vi } from 'vitest';
import type { SaveResult } from '../api';
import { getDraft } from './drafts';

// Captured before fake timers are installed.
const realSetTimeout = globalThis.setTimeout;

export const DOC_ID: DocId = 'test-doc';

/** Let real macrotasks run (fake-indexeddb completes requests via setImmediate). */
export async function settle(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise<void>((r) => realSetTimeout(r, 0));
}

/** Fake only what the save loop uses; fake-indexeddb needs the real setImmediate. */
export function useFakeClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
}

export function advance(ms: number): Promise<void> {
  return vi.advanceTimersByTimeAsync(ms).then(() => settle());
}

export function doc(rev: number, markdown: string): DocDetail {
  return { id: DOC_ID, title: 'T', rev, updatedAt: 'x', markdown };
}

export function conflictFor(rev: number, markdown: string): SaveConflict {
  return { error: 'conflict', current: doc(rev, markdown), conflictVersionId: 'v1' };
}

export interface Call {
  markdown: string;
  baseRev: number;
  keepalive: boolean;
  /** Draft that existed in IndexedDB at the moment the request was issued. */
  draftAtCall: { baseRev: number; markdown: string } | undefined;
  ok(rev: number, updatedAt?: string): void;
  conflict(c: SaveConflict): void;
  fail(err: Error): void;
}

/** A saveDoc whose responses the test controls. */
export function mockApi() {
  const calls: Call[] = [];
  const saveDoc = vi.fn(
    async (
      id: DocId,
      markdown: string,
      baseRev: number,
      o?: { keepalive?: boolean },
    ): Promise<SaveResult> => {
      const draft = await getDraft(id);
      return new Promise<SaveResult>((res, rej) => {
        calls.push({
          markdown,
          baseRev,
          keepalive: o?.keepalive ?? false,
          draftAtCall: draft && { baseRev: draft.baseRev, markdown: draft.markdown },
          ok: (rev, updatedAt = 'x') => res({ ok: true, value: { rev, updatedAt, written: true } }),
          conflict: (c) => res({ ok: false, conflict: c }),
          fail: (e) => rej(e),
        });
      });
    },
  );
  return { calls, saveDoc, api: { saveDoc } };
}
