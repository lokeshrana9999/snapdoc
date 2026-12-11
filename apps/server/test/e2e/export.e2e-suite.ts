/**
 * Async PDF export through the real UI: the export button, the job tray and the downloaded PDF.
 * The renderer is the real Playwright renderer, so these are the slowest tests in the repo.
 */
import { readFileSync } from 'node:fs';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inspectPdf } from '../pdf/check.js';
import { caretToEnd, DOC1, DOC2, editor, openDoc, saved, startE2E, waitForMarkdown, type E2E } from './harness.js';

const RENDER_TIMEOUT = 90_000;

let e2e: E2E;
beforeAll(async () => {
  e2e = await startE2E();
});
afterAll(async () => {
  await e2e?.close();
});

/** Wait for the newest job row to finish; a failed job fails the test with its row text. */
async function waitForJob(page: Page, jobId: string): Promise<void> {
  const row = page.locator(`[data-testid="export-job"][data-job-id="${jobId}"]`);
  await row.waitFor({ state: 'attached' });
  await page.waitForFunction(
    (id) => {
      const state = document.querySelector(`[data-testid="export-job"][data-job-id="${id}"]`)?.getAttribute('data-state');
      return state === 'done' || state === 'failed' || state === 'canceled';
    },
    jobId,
    { timeout: RENDER_TIMEOUT },
  );
  const state = await row.getAttribute('data-state');
  if (state !== 'done') throw new Error(`export job ${jobId} ended ${state}: ${await row.innerText()}`);
}

/** The id of the one job row on the page (the tests start from a fresh data dir and export once per doc). */
async function onlyJobId(page: Page): Promise<string> {
  const rows = page.locator('[data-testid="export-job"]');
  await rows.first().waitFor({ state: 'attached' });
  expect(await rows.count()).toBe(1);
  const id = await rows.first().getAttribute('data-job-id');
  if (!id) throw new Error('job row without data-job-id');
  return id;
}

async function pdfText(href: string): Promise<string> {
  const res = await fetch(new URL(href, e2e.baseUrl));
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/pdf');
  const bytes = Buffer.from(await res.arrayBuffer());
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  const pages = await inspectPdf(bytes);
  // Text runs are concatenated without separators: compare with all whitespace removed.
  return pages.map((p) => p.text).join('').replace(/\s+/g, '');
}

describe('export', () => {
  it('exports what was saved when Export was clicked, while the editor keeps accepting input', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC1);

    // A marker in its own paragraph (Enter twice leaves the seed's trailing list).
    await caretToEnd(page);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('BEFORE-EXPORT');
    await waitForMarkdown(e2e, DOC1, (m) => m.includes('BEFORE-EXPORT'));
    await saved(page);

    await page.getByTestId('export-button').click();
    // The job row shows up once the server accepted it (the version is committed by then) ...
    const jobId = await onlyJobId(page);
    // ... and the editor takes input straight away, while the job is queued or rendering.
    await editor(page).focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('AFTER-EXPORT');
    await editor(page).getByText('AFTER-EXPORT').waitFor();

    await waitForJob(page, jobId);
    const link = page.locator(`[data-testid="export-job"][data-job-id="${jobId}"] [data-testid="export-download"]`);
    const href = await link.getAttribute('href');
    expect(href).toBeTruthy();

    const text = await pdfText(href as string);
    expect(text).toContain('BEFORE-EXPORT');
    expect(text).not.toContain('AFTER-EXPORT');
    expect(text).toContain('SAML'); // sanity: it is the document, not an empty page

    // The text typed during the export is not lost: it saves normally.
    await waitForMarkdown(e2e, DOC1, (m) => m.includes('AFTER-EXPORT'));
  });

  it('the tray shows timings for a finished export and a working download link', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC2);

    await page.getByTestId('export-button').click();
    const jobId = await onlyJobId(page);
    await waitForJob(page, jobId);

    const row = page.locator(`[data-testid="export-job"][data-job-id="${jobId}"]`);
    const text = await row.innerText();
    expect(text).toMatch(/Ready/);
    expect(text).toMatch(/queued [\d.]+ (ms|s)/);
    expect(text).toMatch(/rendered in [\d.]+ (ms|s)/);
    expect(text).toMatch(/\d+ pages?/);
    expect(await page.getByTestId('export-tray').getAttribute('data-open')).toBe('true');

    const link = row.getByTestId('export-download');
    await link.waitFor();
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    const file = await download.path();
    expect(file).toBeTruthy();
    const bytes = readFileSync(file);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(5_000);
    expect(await pdfText(`/api/exports/${jobId}/pdf`)).toContain('Webhook');
  });
});
