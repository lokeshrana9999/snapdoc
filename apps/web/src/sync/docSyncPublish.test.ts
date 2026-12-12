// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDraft } from './drafts';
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

function setup(extra: Partial<Parameters<typeof createDocSync>[0]> = {}) {
  const m = mockApi();
  sync = createDocSync({ docId: DOC_ID, initial: doc(1, 'base'), api: m.api, target: new EventTarget(), ...extra });
  const published: string[] = [];
  sync.subscribe(() => {
    const s = sync!.getState();
    published.push(`${s.status}@${s.rev}`);
  });
  return { ...m, sync, published };
}

describe('publishing save state (what a subscriber, such as the save chip, is woken for)', () => {
  it('publishes unsaved, saving, saved once each for a burst of typing and one save', async () => {
    const { calls, sync, published } = setup();
    for (const text of ['b', 'ba', 'bas', 'base!', 'base!!']) {
      sync.change(text);
      await advance(50);
    }
    await advance(500);
    calls[0]!.ok(2);
    await settle();
    expect(published).toEqual(['unsaved@1', 'saving@1', 'saved@2']);
  });

  it('typing while a save is in flight publishes nothing until the answer', async () => {
    const { calls, sync, published } = setup();
    sync.change('one');
    await advance(500);
    expect(published).toEqual(['unsaved@1', 'saving@1']);
    sync.change('two');
    sync.change('three');
    expect(published).toEqual(['unsaved@1', 'saving@1']);
    calls[0]!.ok(2);
    await settle();
    expect(published.at(-1)).toBe('unsaved@2'); // the text typed meanwhile is still to be sent
  });

  it('a change that reverts to the saved text and a flush with nothing to send publish nothing new', async () => {
    const { sync, published } = setup();
    sync.change('x');
    sync.change('base'); // back to what the server holds
    await sync.flush();
    expect(published).toEqual(['unsaved@1', 'saved@1']);
    await sync.flush();
    sync.change('base');
    expect(published).toEqual(['unsaved@1', 'saved@1']);
  });

  it('repeated failures with the same message publish once', async () => {
    const { calls, sync, published } = setup();
    sync.change('x');
    await advance(500);
    calls[0]!.fail(new TypeError('network down'));
    await settle();
    await advance(1000);
    calls[1]!.fail(new TypeError('network down'));
    await settle();
    expect(published.filter((p) => p.startsWith('offline'))).toHaveLength(1);
  });
});

describe('onSaved', () => {
  it('gets the saved text, the new rev and the server updatedAt after each acknowledged save', async () => {
    const onSaved = vi.fn();
    const { calls, sync } = setup({ onSaved });
    sync.change('# T\n\nbody');
    await advance(500);
    expect(onSaved).not.toHaveBeenCalled();
    calls[0]!.ok(2, '2026-12-13T10:00:00.000Z');
    await settle();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith({ markdown: '# T\n\nbody', rev: 2, updatedAt: '2026-12-13T10:00:00.000Z' });
  });

  it('reports the text that was sent, not text typed during the PUT', async () => {
    const onSaved = vi.fn();
    const { calls, sync } = setup({ onSaved });
    sync.change('first');
    await advance(500);
    sync.change('second');
    calls[0]!.ok(2);
    await settle();
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ markdown: 'first', rev: 2 }));
  });

  it('is not called when a save fails, and a throwing listener does not break the save loop', async () => {
    const onSaved = vi.fn(() => {
      throw new Error('listener bug');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { calls, sync } = setup({ onSaved });
    sync.change('a');
    await advance(500);
    calls[0]!.fail(new TypeError('down'));
    await settle();
    expect(onSaved).not.toHaveBeenCalled();
    await advance(1000);
    calls[1]!.ok(2);
    await settle();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(sync.getState().status).toBe('saved');
    warn.mockRestore();
  });

  it('reports the other tab\'s text when a conflict is resolved', async () => {
    const onSaved = vi.fn();
    const { calls, sync } = setup({ onSaved });
    sync.change('mine');
    await advance(500);
    calls[0]!.conflict(conflictFor(5, '# Theirs'));
    await settle();
    expect(onSaved).not.toHaveBeenCalled();
    await sync.resolve('theirs');
    expect(onSaved).toHaveBeenCalledWith({ markdown: '# Theirs', rev: 5, updatedAt: 'x' });
  });
});
