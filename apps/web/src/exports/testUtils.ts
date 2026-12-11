import type { ExportJob } from '@snapdoc/contracts';

export function job(over: Partial<ExportJob> = {}): ExportJob {
  return {
    id: 'j1',
    docId: 'welcome',
    versionId: 'v1',
    cacheKey: 'k1',
    state: 'queued',
    attempt: 0,
    maxAttempts: 3,
    error: null,
    cached: false,
    pages: null,
    bytes: null,
    pdfSha: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: null,
    finishedAt: null,
    renderMs: null,
    ...over,
  };
}
