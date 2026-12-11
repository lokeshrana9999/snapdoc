import { describe, expect, it } from 'vitest';
import { createExportStore, isNewer, jobsOfDoc } from './store';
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

describe('open flag', () => {
  it('setOpen toggles the tray', () => {
    const s = createExportStore();
    expect(s.getState().open).toBe(false);
    s.getState().setOpen(true);
    expect(s.getState().open).toBe(true);
  });
});
