// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDraft, getDraft } from './drafts';
import { createDocSync, type DocSync } from './docSync';
import { advance, conflictFor, doc, DOC_ID, mockApi, settle, useFakeClock } from './testUtils';

let sync: DocSync | undefined;

beforeEach(async () => {
  await clearDraft(DOC_ID);
  useFakeClock();
});
afterEach(() => {
  sync?.dispose();
  sync = undefined;
  vi.useRealTimers();
});

function setup() {
  const m = mockApi();
  const onConflict = vi.fn();
  sync = createDocSync({ docId: DOC_ID, initial: doc(1, 'base'), api: m.api, onConflict, target: new EventTarget() });
  return { ...m, onConflict, sync };
}

describe('adopt (a version restore changed the server)', () => {
  it('takes the restored text and rev as saved, dropping the pending draft', async () => {
    const { calls, sync } = setup();
    sync.change('typed');
    await sync.draftsSettled();
    await sync.adopt({ rev: 5, markdown: 'restored' });
    await settle();
    expect(sync.getState()).toMatchObject({ status: 'saved', rev: 5, error: null });
    expect(await getDraft(DOC_ID)).toBeUndefined();
    await advance(3000);
    expect(calls).toHaveLength(0); // nothing left to send

    sync.change('restored, then edited');
    await advance(400);
    expect(calls[0]).toMatchObject({ markdown: 'restored, then edited', baseRev: 5 });
  });

  it('waits for a request in flight and clears the conflict it ends in', async () => {
    const { calls, sync, onConflict } = setup();
    sync.change('typed');
    await advance(400);
    expect(calls).toHaveLength(1);
    let adopted = false;
    const done = sync.adopt({ rev: 3, markdown: 'restored' }).then(() => {
      adopted = true;
    });
    await settle();
    expect(adopted).toBe(false);
    calls[0]!.conflict(conflictFor(3, 'restored'));
    await done;
    // The stale PUT got a 409, but the restore replaces the text anyway: no conflict banner.
    expect(onConflict).not.toHaveBeenCalled();
    expect(sync.getState()).toMatchObject({ status: 'saved', rev: 3 });
  });

  it('leaves a real conflict state for the server text and still adopts', async () => {
    const { calls, sync } = setup();
    sync.change('typed');
    await advance(400);
    const done = sync.adopt({ rev: 7, markdown: 'restored' });
    calls[0]!.conflict(conflictFor(6, 'someone else'));
    await done;
    expect(sync.getState()).toMatchObject({ status: 'saved', rev: 7 });
    sync.change('next');
    await advance(400);
    expect(calls[1]).toMatchObject({ markdown: 'next', baseRev: 7 });
  });
});
