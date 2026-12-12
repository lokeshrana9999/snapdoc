import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Browser, BrowserContext, Page } from 'playwright';
import { footerText, toPrintHtml } from '@snapdoc/markdown/print';
import { verifiedBytes, type BrowserStatus, type RenderImage, type RenderInput, type RenderedPdf, type Renderer } from '../ports.js';
import type { flatten } from '../pdf/composite.js';
import { printFonts } from '../pdf/fonts.js';
import { postprocessPdf, retitleOutline } from '../pdf/postprocess.js';
import { deriveTitle } from '../title.js';

const ORIGIN = 'https://print.snapdoc.invalid';
const FONT_CSS = '/fonts.css';
export const DEFAULT_RENDER_DEADLINE_MS = 60_000;

/** A render that did not finish before its deadline. Its browser context has been closed. */
export class RenderTimeoutError extends Error {
  override readonly name = 'RenderTimeoutError';
  constructor(readonly deadlineMs: number) {
    super(`PDF render did not finish within ${deadlineMs} ms`);
  }
}

let bundle: Promise<string> | undefined;

async function buildCompositor(): Promise<string> {
  const { build } = await import('esbuild');
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../pdf/composite.ts', import.meta.url))],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    globalName: 'snapdocCompositor',
  });
  return result.outputFiles![0]!.text;
}

function compositorBundle(): Promise<string> {
  return bundle ??= buildCompositor().catch((error: unknown) => {
    bundle = undefined;
    throw error;
  });
}

interface ImageAsset {
  mime: RenderImage['mime'];
  bytes(signal?: AbortSignal): Promise<Buffer>;
}

/** Resolve with undefined once the signal aborts, so a stalled asset callback cannot pin a route. */
function untilAborted(signal: AbortSignal): Promise<undefined> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve(undefined);
    else signal.addEventListener('abort', () => resolve(undefined), { once: true });
  });
}

async function routeAssets(page: Page, images: ReadonlyMap<string, ImageAsset>, signal: AbortSignal, delay?: AssetDelay): Promise<void> {
  const fonts = await printFonts();
  await page.route('**/*', async (route) => {
    // After the deadline the context is closing: fulfilling or aborting would throw.
    try {
      const url = new URL(route.request().url());
      const wait = delay?.(url.pathname) ?? 0;
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      if (url.origin !== ORIGIN) return await route.abort();
      if (url.pathname === '/') return await route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
      if (url.pathname === FONT_CSS) return await route.fulfill({ contentType: 'text/css', body: fonts.css });
      const font = fonts.files.get(url.pathname);
      if (font) return await route.fulfill({ contentType: 'font/woff2', path: font });
      const image = images.get(url.pathname);
      if (!image) return await route.abort();
      let bytes: Buffer | undefined;
      try {
        bytes = await Promise.race([image.bytes(signal), untilAborted(signal)]);
      } catch {
        if (!signal.aborted) await route.abort();
        return;
      }
      if (bytes && !signal.aborted) await route.fulfill({ contentType: image.mime, body: bytes });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  });
  await page.goto(ORIGIN);
}

function imagePath(name: string): string {
  return `/images/${encodeURIComponent(name)}`;
}

async function flattenEdits(
  context: BrowserContext, images: RenderImage[], signal: AbortSignal, delay?: AssetDelay,
): Promise<Map<string, ImageAsset>> {
  const printable = new Map<string, ImageAsset>();
  const edited = images.filter((image) => image.layer !== null);
  for (const image of images) {
    if (!image.layer) printable.set(imagePath(image.name), image);
  }
  if (edited.length === 0) return printable;

  const page = await context.newPage();
  try {
    const sources = new Map(edited.map((image) => [imagePath(image.name), image]));
    await routeAssets(page, sources, signal, delay);
    await page.setContent(`<link rel="stylesheet" href="${FONT_CSS}">`);
    await page.addScriptTag({ content: await compositorBundle() });
    for (const image of edited) {
      const path = imagePath(image.name);
      // flatten() loads the font faces each label's text needs before it draws.
      const png = await page.evaluate(async ({ path, layer }) => {
        const global = globalThis as typeof globalThis & { snapdocCompositor: { flatten: typeof flatten } };
        return global.snapdocCompositor.flatten(path, layer);
      }, { path, layer: image.layer! });
      const bytes = Buffer.from(png.slice('data:image/png;base64,'.length), 'base64');
      printable.set(path, { mime: 'image/png', bytes: async () => bytes });
    }
  } finally {
    await page.close().catch(() => undefined);
  }
  return printable;
}

async function print(context: BrowserContext, input: RenderInput, signal: AbortSignal, delay?: AssetDelay): Promise<RenderedPdf> {
  // Read and verify every original first: a changed file fails the render with a readable error
  // instead of becoming a broken image inside the page.
  const verified = await Promise.all(input.images.map(async (image) => {
    const bytes = await verifiedBytes(image, signal);
    return { ...image, bytes: async () => bytes };
  }));
  const images = await flattenEdits(context, verified, signal, delay);
  const html = await toPrintHtml(input.markdown, {
    title: deriveTitle(input.markdown, input.docId),
    imageUrl: (name) => images.has(imagePath(name)) ? ORIGIN + imagePath(name) : undefined,
    fontCssUrl: ORIGIN + FONT_CSS,
    // Frozen with the export job: the render never reads the live document's metadata.
    meta: input.meta,
  });
  const page = await context.newPage();
  await routeAssets(page, images, signal, delay);
  await page.emulateMedia({ media: 'print' });
  await page.setContent(html);
  // Returns the headings' text in document order: the bookmarks' titles (see retitleOutline).
  // The footer lives in a page margin box, which layout of the document never sees: load the face
  // it draws with (and its glyph subset) explicitly, so a lazy load cannot land after the print.
  const footer = `${input.meta ? footerText(input.meta) : ''} Page 0123456789 of`;
  const headings = await page.evaluate(async (footerSample) => {
    void document.body.offsetHeight; // layout first, so every face the document uses is requested
    await document.fonts.load('400 7.5pt Inter', footerSample);
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, async (image) => {
      await image.decode();
      image.style.maxWidth = `min(100%, ${image.naturalWidth}px)`;
    }));
    return Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'), (h) => (h.textContent ?? '').replace(/\s+/g, ' ').trim());
  }, footer);
  // `outline: true`: Chromium writes the bookmarks while it paginates, one per heading, each with a
  // destination on the page and at the position where that heading was laid out. Nothing here
  // computes a page number: destinations cannot disagree with the pagination. retitleOutline below
  // only fixes the bookmark titles (paper.pdf-suite.ts checks every destination against its page).
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, tagged: true, outline: true });
  // Skia writes the page tree after the page objects, with the total in /Count.
  const trees = pdf.toString('latin1').matchAll(/^\d+ 0 obj\r?\n<<\/Type \/Pages\s+\/Count (\d+)\b/gm);
  const pages = Number([...trees].at(-1)?.[1]);
  if (!pages) throw new Error('No pages in Chromium PDF');
  return { bytes: retitleOutline(postprocessPdf(pdf, input.createdAt), headings), pages };
}

/** The browser process id, from CDP (Playwright's Browser does not expose it); null if unavailable. */
async function browserPid(browser: Browser): Promise<number | null> {
  try {
    const session = await browser.newBrowserCDPSession();
    try {
      const info = await session.send('SystemInfo.getProcessInfo') as { processInfo: { type: string; id: number }[] };
      return info.processInfo.find((p) => p.type === 'browser')?.id ?? null;
    } finally {
      await session.detach().catch(() => undefined);
    }
  } catch {
    return null;
  }
}

export interface PlaywrightRendererOptions {
  /** Upper bound for one render, browser launch included. Default 60 s. */
  deadlineMs?: number;
  /** Test seam: hold each asset response (font, image, CSS) this many ms, by URL path. */
  assetDelayMs?: AssetDelay;
}

/** Milliseconds to hold the response for an asset path (tests use it to vary load order). */
export type AssetDelay = (pathname: string) => number;

/**
 * Bump when the print HTML, CSS or PDF post-step changes output bytes (3: snapdoc-flow diagrams as
 * vector SVG, Inter 600; 4: Paper, brand line, title block and metadata footer; 5: structure ids
 * ranked in document order, so load timing never changes the bytes).
 */
const PRINT_PIPELINE_VERSION = 5;
const PLAYWRIGHT_VERSION = (createRequire(import.meta.url)('playwright/package.json') as { version: string }).version;
/** Part of every export cache key: a new engine or pipeline never serves an old PDF. */
export const PLAYWRIGHT_RENDERER_VERSION = `playwright-${PLAYWRIGHT_VERSION}+print-${PRINT_PIPELINE_VERSION}`;

export class PlaywrightRenderer implements Renderer {
  readonly version = PLAYWRIGHT_RENDERER_VERSION;

  /** Pay the one-time costs before the first export: browser launch, compositor bundle, highlighter. */
  async warm(): Promise<void> {
    await this.launch();
    await compositorBundle();
    await toPrintHtml('# Warm\n\n```js\nconst warm = 1;\n```\n', {
      title: 'warm', imageUrl: () => undefined, fontCssUrl: ORIGIN + FONT_CSS,
    });
  }
  private browser?: Promise<Browser>;
  private readonly deadlineMs: number;
  private readonly assetDelay?: AssetDelay;
  private launches = 0;
  private state: BrowserStatus['state'] = 'idle';
  private pid: number | null = null;

  constructor(options: PlaywrightRendererOptions = {}) {
    this.deadlineMs = options.deadlineMs ?? DEFAULT_RENDER_DEADLINE_MS;
    this.assetDelay = options.assetDelayMs;
  }

  /** One shared Chromium; launched on first use and again after it disconnects (crash or kill). */
  private launch(): Promise<Browser> {
    if (!this.browser) {
      this.launches++;
      const pending = import('playwright').then(({ chromium }) => chromium.launch());
      this.browser = pending;
      const forget = () => {
        if (this.browser === pending) {
          this.browser = undefined;
          this.state = 'down';
          this.pid = null;
        }
      };
      void pending.then(async (browser) => {
        this.state = 'up';
        browser.once('disconnected', forget);
        const pid = await browserPid(browser);
        if (this.browser === pending) this.pid = pid;
      }, forget);
    }
    return this.browser;
  }

  status(): BrowserStatus {
    return { state: this.state, launches: this.launches, pid: this.pid };
  }

  async renderPdf(input: RenderInput): Promise<RenderedPdf> {
    const controller = new AbortController();
    let context: Promise<BrowserContext> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // On expiry, closing the context rejects every pending evaluate, route and pdf call.
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const error = new RenderTimeoutError(this.deadlineMs);
        controller.abort(error);
        reject(error);
      }, this.deadlineMs);
    });
    const work = (async () => {
      context = this.launch().then((browser) => browser.newContext({ serviceWorkers: 'block' }));
      const opened = await context;
      controller.signal.throwIfAborted();
      return print(opened, input, controller.signal, this.assetDelay);
    })();
    try {
      return await Promise.race([work, deadline]);
    } finally {
      clearTimeout(timer);
      if (!controller.signal.aborted) controller.abort();
      // Close on every path, including a context that opened after the deadline fired.
      const closing = context?.then((opened) => opened.close(), () => undefined);
      void work.catch(() => undefined);
      await closing?.catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    const pending = this.browser;
    this.browser = undefined;
    if (pending) await (await pending.catch(() => undefined))?.close();
  }
}
