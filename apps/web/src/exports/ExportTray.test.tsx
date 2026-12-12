// @vitest-environment node
/** The collapsed export tray builds no job rows, however many jobs there are (no DOM: server render). */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ExportPanel } from './ExportTray';
import { job } from './testUtils';

const many = Array.from({ length: 100 }, (_, i) =>
  job({ id: `j${String(i).padStart(3, '0')}`, createdAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`, state: i % 3 === 0 ? 'failed' : 'done', attempt: 1, error: 'boom' }),
);

describe('ExportPanel', () => {
  it('collapsed: keeps the (hidden) panel element and renders no job row, button or empty note', () => {
    const html = renderToStaticMarkup(<ExportPanel open={false} jobs={many} title="Doc" onRetry={() => undefined} />);
    expect(html).toContain('export-panel');
    expect(html).toContain('hidden');
    expect(html).not.toContain('data-testid="export-job"');
    expect(html).not.toContain('export-download');
    expect(html).not.toContain('export-retry');
    expect(html).not.toContain('No exports yet');
  });

  it('open: renders every job, newest first as given, with its download or retry control', () => {
    const html = renderToStaticMarkup(<ExportPanel open jobs={many} title="Doc" onRetry={() => undefined} />);
    expect(html.match(/data-testid="export-job"/g)).toHaveLength(100);
    expect(html).not.toMatch(/<div[^>]*hidden/);
    expect(html.indexOf('data-job-id="j000"')).toBeLessThan(html.indexOf('data-job-id="j001"'));
    expect(html).toContain('export-download');
    expect(html).toContain('export-retry');
  });

  it('open with no jobs shows the empty note; collapsed does not', () => {
    expect(renderToStaticMarkup(<ExportPanel open jobs={[]} title="Doc" onRetry={() => undefined} />)).toContain('No exports yet');
    expect(renderToStaticMarkup(<ExportPanel open={false} jobs={[]} title="Doc" onRetry={() => undefined} />)).not.toContain('No exports yet');
  });
});
