import { describe, expect, it } from 'vitest';
import { createExportStore, isNewer, jobsForDoc, jobsOfDoc } from './store';
import { job } from './testUtils';

describe('export store upsert', () => {
  it('adds a job and replaces it with a newer stage', () => {
    const s = createExportStore();
    s.getState().upsert(job({ state: 'queued' }));
    s.getState().upsert(job({ state: 'rendering', attempt: 1 }));
    expect(s.getState().jobs.j1?.state).toBe('rendering');
    s.getState().upsert(job({ state: 'done', attempt: 1, pages: 2, bytes: 1000 }));
    expect(s.getState().jobs.j1?.state).toBe('done');
  });

  it('a late rendering event never overwrites done', () => {
    const s = createExportStore();
    s.getState().upsert(job({ state: 'done', attempt: 1, pages: 1, bytes: 10 }));
    s.getState().upsert(job({ state: 'rendering', attempt: 1 }));
    s.getState().upsert(job({ state: 'queued', attempt: 0 }));
    expect(s.getState().jobs.j1?.state).toBe('done');
  });

  it('a late initial queued event never overwrites rendering', () => {
    const s = createExportStore();
    s.getState().upsert(job({ state: 'rendering', attempt: 1 }));
    s.getState().upsert(job({ state: 'queued', attempt: 0 }));
    expect(s.getState().jobs.j1?.state).toBe('rendering');
  });

  it('follows a retry: rendering(1) -> queued(1) -> rendering(2) -> done(2)', () => {
    const s = createExportStore();
    s.getState().upsert(job({ state: 'rendering', attempt: 1 }));
    s.getState().upsert(job({ state: 'queued', attempt: 1, error: 'boom' }));
    expect(s.getState().jobs.j1?.state).toBe('queued');
    s.getState().upsert(job({ state: 'rendering', attempt: 2, error: 'boom' }));
    expect(s.getState().jobs.j1?.state).toBe('rendering');
    // the stale retry event arriving late does not move it back
    s.getState().upsert(job({ state: 'queued', attempt: 1, error: 'boom' }));
    expect(s.getState().jobs.j1?.attempt).toBe(2);
    s.getState().upsert(job({ state: 'done', attempt: 2 }));
    expect(s.getState().jobs.j1?.state).toBe('done');
  });

  it('an equal event refreshes the data (replay after reconnect)', () => {
    const s = createExportStore();
    s.getState().upsert(job({ state: 'done', attempt: 1, pages: 1, bytes: 10 }));
    s.getState().upsert(job({ state: 'done', attempt: 1, pages: 1, bytes: 10, renderMs: 50 }));
    expect(s.getState().jobs.j1?.renderMs).toBe(50);
  });

  it('keeps the same state object when nothing changes', () => {
    const s = createExportStore();
    s.getState().upsert(job({ state: 'done', attempt: 1 }));
    const before = s.getState();
    s.getState().upsert(job({ state: 'queued' }));
    expect(s.getState()).toBe(before);
  });

  it('upsertMany applies the same rules per job', () => {
    const s = createExportStore();
    s.getState().upsert(job({ id: 'a', state: 'done', attempt: 1 }));
    s.getState().upsertMany([job({ id: 'a', state: 'queued' }), job({ id: 'b', state: 'queued' })]);
    expect(s.getState().jobs.a?.state).toBe('done');
    expect(s.getState().jobs.b?.state).toBe('queued');
  });

  it('isNewer ranks canceled like the other final states', () => {
    expect(isNewer(job({ state: 'canceled', attempt: 1 }), job({ state: 'rendering', attempt: 1 }))).toBe(true);
    expect(isNewer(job({ state: 'rendering', attempt: 1 }), job({ state: 'canceled', attempt: 1 }))).toBe(false);
  });
});

describe('jobsOfDoc', () => {
  it('returns only that document, newest first by createdAt', () => {
    const s = createExportStore();
    s.getState().upsertMany([
      job({ id: 'old', createdAt: '2026-01-01T00:00:00.000Z' }),
      job({ id: 'new', createdAt: '2026-01-01T00:00:05.000Z' }),
      job({ id: 'mid', createdAt: '2026-01-01T00:00:02.000Z' }),
      job({ id: 'other', docId: 'other-doc', createdAt: '2026-01-01T00:00:09.000Z' }),
    ]);
    expect(jobsOfDoc(s.getState().jobs, 'welcome').map((j) => j.id)).toEqual(['new', 'mid', 'old']);
    expect(jobsOfDoc(s.getState().jobs, null)).toEqual([]);
  });
});

describe('identity and the per-document index', () => {
  it('a replayed identical job changes nothing (same state object, same arrays)', () => {
    const s = createExportStore();
    s.getState().upsert(job({ id: 'a', state: 'done', attempt: 1, pages: 2 }));
    const before = s.getState();
    let notified = 0;
    s.subscribe(() => notified++);
    for (let i = 0; i < 100; i++) s.getState().upsert(job({ id: 'a', state: 'done', attempt: 1, pages: 2 }));
    s.getState().upsertMany([job({ id: 'a', state: 'done', attempt: 1, pages: 2 })]);
    expect(notified).toBe(0);
    expect(s.getState()).toBe(before);
  });

  it('an equal position with different data still replaces the job', () => {
    const s = createExportStore();
    s.getState().upsert(job({ state: 'done', attempt: 1 }));
    const first = s.getState().byDoc.welcome;
    s.getState().upsert(job({ state: 'done', attempt: 1, pages: 3 }));
    expect(s.getState().jobs.j1?.pages).toBe(3);
    expect(s.getState().byDoc.welcome).not.toBe(first);
    expect(s.getState().byDoc.welcome?.[0]?.pages).toBe(3);
  });

  it('byDoc matches jobsOfDoc: newest first, grouped by document', () => {
    const s = createExportStore();
    s.getState().upsertMany([
      job({ id: 'old', createdAt: '2026-01-01T00:00:00.000Z' }),
      job({ id: 'new', createdAt: '2026-01-01T00:00:05.000Z' }),
      job({ id: 'mid', createdAt: '2026-01-01T00:00:02.000Z' }),
      job({ id: 'same-a', createdAt: '2026-01-01T00:00:02.000Z' }),
      job({ id: 'other', docId: 'other-doc', createdAt: '2026-01-01T00:00:09.000Z' }),
    ]);
    s.getState().upsert(job({ id: 'mid', state: 'done', attempt: 1, createdAt: '2026-01-01T00:00:02.000Z' }));
    const { jobs, byDoc } = s.getState();
    expect(byDoc.welcome?.map((j) => j.id)).toEqual(jobsOfDoc(jobs, 'welcome').map((j) => j.id));
    expect(byDoc.welcome?.map((j) => j.id)).toEqual(['new', 'same-a', 'mid', 'old']);
    expect(jobsForDoc(byDoc, 'other-doc').map((j) => j.id)).toEqual(['other']);
    expect(jobsForDoc(byDoc, 'nope')).toHaveLength(0);
    expect(jobsForDoc(byDoc, null)).toHaveLength(0);
    expect(byDoc.welcome?.find((j) => j.id === 'mid')?.state).toBe('done');
  });

  it("another document's event keeps this document's array (the tray does not re-render)", () => {
    const s = createExportStore();
    s.getState().upsert(job({ id: 'mine' }));
    const mine = s.getState().byDoc.welcome;
    s.getState().upsert(job({ id: 'theirs', docId: 'other-doc' }));
    s.getState().upsert(job({ id: 'theirs', docId: 'other-doc', state: 'rendering', attempt: 1 }));
    expect(s.getState().byDoc.welcome).toBe(mine);
    expect(jobsForDoc(s.getState().byDoc, 'welcome')).toBe(mine);
  });

  it('accept records the job and opens the tray in one update', () => {
    const s = createExportStore();
    let notified = 0;
    s.subscribe(() => notified++);
    s.getState().accept(job({ id: 'x' }));
    expect(notified).toBe(1);
    expect(s.getState().open).toBe(true);
    expect(s.getState().jobs.x?.id).toBe('x');
    // Nothing new and already open: no update at all.
    s.getState().accept(job({ id: 'x' }));
    expect(notified).toBe(1);
    // The stream delivered a later stage first: accept does not move the job backwards, but opens.
    s.getState().upsert(job({ id: 'y', state: 'done', attempt: 1 }));
    s.getState().setOpen(false);
    s.getState().accept(job({ id: 'y', state: 'queued', attempt: 0 }));
    expect(s.getState().jobs.y?.state).toBe('done');
    expect(s.getState().open).toBe(true);
  });
});

describe('open flag', () => {
  it('setOpen toggles the tray', () => {
    const s = createExportStore();
    expect(s.getState().open).toBe(false);
    s.getState().setOpen(true);
    expect(s.getState().open).toBe(true);
  });
});
