/**
 * Shared set-up for the browser suites: the real server (buildApp) on an ephemeral port,
 * serving the BUILT web app, driven by headless Chromium through the playwright library.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import type { DocDetail, EditLayer } from '@snapdoc/contracts';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { buildApp, type BuildAppOptions } from '../../src/app.js';

export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const WEB_DIST = path.join(REPO_ROOT, 'apps', 'web', 'dist');
export const SEED_DIR = path.join(REPO_ROOT, 'assignment', 'samples');

export const DOC1 = '01-sso-onboarding-guide';
export const DOC2 = '02-webhook-delivery-runbook';
export const DOC3 = '03-checkout-visual-audit';

export const VIEWPORT = { width: 1400, height: 900 } as const;

export interface E2E {
  baseUrl: string;
  dataDir: string;
  browser: Browser;
  /** A fresh browser context (own storage, so no shared drafts or tabs) with one page. */
  newPage(): Promise<Page>;
  /** Two pages in the SAME context: they share localStorage/IndexedDB, like two tabs. */
  newTab(page: Page): Promise<Page>;
  getDoc(id: string): Promise<DocDetail>;
  getEdit(id: string, name: string): Promise<EditLayer | null>;
  close(): Promise<void>;
}

/** rmSync that survives Windows EBUSY/EPERM from Defender or the indexer touching fresh files. */
export const removeDir = (dir: string): void => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

/** Newest mtime (ms) of any file under `dir`. */
function newestMtime(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? newestMtime(full) : statSync(full).mtimeMs);
  }
  return newest;
}

/** The suites run against the BUILT web app; refuse to run against a build older than its sources. */
function assertWebBuildFresh(): void {
  const index = path.join(WEB_DIST, 'index.html');
  if (!existsSync(index)) {
    throw new Error(`apps/web/dist/index.html is missing: run "npm run build" (npm run build -w @snapdoc/web) first. Looked in ${WEB_DIST}`);
  }
  const src = path.join(REPO_ROOT, 'apps', 'web', 'src');
  if (existsSync(src) && newestMtime(src) > statSync(index).mtimeMs) {
    throw new Error('web build is stale: run npm run build -w @snapdoc/web');
  }
}

type App = ReturnType<typeof buildApp>;

export interface StartE2EOptions {
  /** Inline AI provider injected into buildApp (eg a FakeAiAdapter). Omitted: buildApp's own default (none under tests). */
  ai?: BuildAppOptions['ai'];
  /** More seed folders (eg docs/product), installed after the samples. */
  extraSeedDirs?: string[];
}

/** Boot the app on a fresh data dir and launch Chromium. Call from beforeAll. */
export async function startE2E(options: StartE2EOptions = {}): Promise<E2E> {
  assertWebBuildFresh();
  const dataDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-e2e-'));
  let app: App | undefined;
  let browser: Browser | undefined;
  try {
    app = buildApp({
      dataDir, seedDir: SEED_DIR, extraSeedDirs: options.extraSeedDirs, webDist: WEB_DIST, logger: false,
      ...(options.ai !== undefined ? { ai: options.ai } : {}),
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('server did not bind a TCP port');
    const baseUrl = `http://127.0.0.1:${address.port}`;
    browser = await chromium.launch({ headless: true });
    return makeE2E(baseUrl, dataDir, app, browser);
  } catch (error) {
    // No handle was returned, so afterAll cannot clean up: do it here and keep the original error.
    await browser?.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    removeDir(dataDir);
    throw error;
  }
}

function makeE2E(baseUrl: string, dataDir: string, app: App, browser: Browser): E2E {
  const getJson = async <T>(url: string): Promise<T | null> => {
    const res = await fetch(`${baseUrl}${url}`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
    return (await res.json()) as T;
  };

  return {
    baseUrl,
    dataDir,
    browser,
    async newPage() {
      const context = await browser.newContext({ viewport: VIEWPORT, acceptDownloads: true });
      context.setDefaultTimeout(20_000);
      const page = await context.newPage();
      watchErrors(page);
      return page;
    },
    async newTab(page) {
      const tab = await page.context().newPage();
      watchErrors(tab);
      return tab;
    },
    async getDoc(id) {
      const doc = await getJson<DocDetail>(`/api/docs/${id}`);
      if (!doc) throw new Error(`doc ${id} not found`);
      return doc;
    },
    getEdit: (id, name) => getJson<EditLayer>(`/api/docs/${id}/edits/${name}`),
    async close() {
      const errors: unknown[] = [];
      await browser.close().catch((e: unknown) => errors.push(e));
      await app.close().catch((e: unknown) => errors.push(e));
      removeDir(dataDir);
      if (errors.length > 0) throw errors[0];
    },
  };
}

/** Uncaught page errors fail loudly in the test log instead of vanishing. */
function watchErrors(page: Page): void {
  page.on('pageerror', (e) => console.error(`[e2e] page error: ${e.message}`));
}

export const editor = (page: Page): Locator => page.locator('.ProseMirror');

/**
 * Scroll a screenshot's `.image-view` into view and return it. The editor draws a screenshot (its
 * canvas or <img>, and the `[role="button"]` that opens it) only once it is within a few screens of
 * the scroll area, so a step that reads or clicks one far below the fold must bring it near first.
 */
export async function nearImage(view: Locator): Promise<Locator> {
  await view.scrollIntoViewIfNeeded();
  return view;
}

/** Open a document by its route and wait until the editor shows. */
export async function openDoc(e2e: E2E, page: Page, docId: string): Promise<void> {
  await page.goto(`${e2e.baseUrl}/#/doc/${docId}`);
  await editor(page).waitFor({ state: 'visible' });
  await saved(page);
}

/** The top bar's save badge reads "Saved". */
export async function saved(page: Page, timeout = 15_000): Promise<void> {
  await page.locator('[role="status"][data-status="saved"]').first().waitFor({ state: 'visible', timeout });
}

/** Poll the server until the stored markdown satisfies `ok`; returns it. */
export async function waitForMarkdown(e2e: E2E, docId: string, ok: (markdown: string) => boolean, timeout = 15_000): Promise<string> {
  const deadline = Date.now() + timeout;
  let markdown = '';
  while (Date.now() < deadline) {
    markdown = (await e2e.getDoc(docId)).markdown;
    if (ok(markdown)) return markdown;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`stored markdown of ${docId} never matched; last value ended with: ${JSON.stringify(markdown.slice(-300))}`);
}

/** Put the caret at the very end of the document. */
export async function caretToEnd(page: Page): Promise<void> {
  await editor(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+End');
}

/** A deterministic PNG with real pixels (a flat colour with a border), as bytes. */
export function makePng(width = 120, height = 80, color = '#2f80ed'): Buffer {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, width - 4, height - 4);
  return canvas.toBuffer('image/png');
}
