/**
 * Helpers for the Trace motion gate (motion.e2e-suite.ts, `npm run test:motion`): strict motion and
 * layout probes, keyboard-focus reads, a live-region recorder, the 60 Hz frame-time sampler with its
 * summaries, and small image tools for the stills. Everything talks to the app the way a user (or
 * an assistive technology) sees it: roles, names and computed styles, never new class names.
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Page } from 'playwright';
import { OUT_DIR } from './flow-helpers.js';

export { OUT_DIR };

// ---------------------------------------------------------------------------------------------
// Motion and layout
// ---------------------------------------------------------------------------------------------

export interface RunningAnimation {
  target: string;
  name: string;
}

/** Every animation (CSS, transition, script) whose playState is `running`: nothing is excluded. */
export function runningNow(page: Page): Promise<RunningAnimation[]> {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === 'running')
      .map((a) => {
        const target = (a.effect as KeyframeEffect | null)?.target ?? null;
        const el = target instanceof Element ? target : null;
        const named = a as Animation & { animationName?: string; transitionProperty?: string };
        const cls = el && typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/)[0]}` : '';
        return {
          target: el ? `${el.tagName.toLowerCase()}${cls}` : 'unknown',
          name: named.animationName ?? named.transitionProperty ?? (a.id || 'web-animation'),
        };
      }),
  );
}

/** Horizontal page overflow: the document is no wider than the window. */
export interface Overflow {
  scrollWidth: number;
  innerWidth: number;
  offenders: string[];
}

export function overflowNow(page: Page): Promise<Overflow> {
  return page.evaluate(() => {
    const width = window.innerWidth;
    const offenders = Array.from(document.body.querySelectorAll('*'))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > width + 1;
      })
      .slice(0, 4)
      .map((el) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/)[0]}` : ''}`);
    return { scrollWidth: document.documentElement.scrollWidth, innerWidth: width, offenders };
  });
}

/** Wait until `running` is empty (a transition that was in flight when the step ended may need a tick). */
export async function settleAnimations(page: Page, timeout = 3000): Promise<RunningAnimation[]> {
  const deadline = Date.now() + timeout;
  let running = await runningNow(page);
  while (running.length > 0 && Date.now() < deadline) {
    await frames(page, 2);
    running = await runningNow(page);
  }
  return running;
}

/** Resolve after `n` animation frames (a state-free "let the page paint" wait). */
export function frames(page: Page, n = 1): Promise<void> {
  return page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count;
        const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
    n,
  );
}

// ---------------------------------------------------------------------------------------------
// Keyboard focus
// ---------------------------------------------------------------------------------------------

export interface FocusRead {
  tag: string;
  name: string;
  inEditor: boolean;
  inHeader: boolean;
  /** Left and top of the focused element (CSS px), for order checks. */
  left: number;
  top: number;
  outlineStyle: string;
  outlineWidth: number;
  outlineColor: string;
  outlineOffset: number;
  boxShadow: string;
}

export function readFocus(page: Page): Promise<FocusRead | null> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const label = el.getAttribute('aria-label') ?? (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const cls = typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/).slice(0, 2).join('.')}` : '';
    const role = el.getAttribute('role');
    const testId = el.getAttribute('data-testid');
    return {
      tag: `${el.tagName.toLowerCase()}${role ? `[role=${role}]` : ''}${testId ? `[testid=${testId}]` : ''}${cls}`,
      name: label.slice(0, 60) || el.tagName.toLowerCase(),
      inEditor: el.closest('.ProseMirror') !== null,
      inHeader: el.closest('header, [role="banner"]') !== null,
      left: r.left,
      top: r.top,
      outlineStyle: cs.outlineStyle,
      outlineWidth: Number.parseFloat(cs.outlineWidth) || 0,
      outlineColor: cs.outlineColor,
      outlineOffset: Number.parseFloat(cs.outlineOffset) || 0,
      boxShadow: cs.boxShadow,
    };
  });
}

/** `rgb(...)`, `rgba(...)` or `color(srgb ...)` to 0..255 channels (null when unparseable). */
export function parseRgb(css: string): [number, number, number] | null {
  const legacy = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(css);
  if (legacy) return [Number(legacy[1]), Number(legacy[2]), Number(legacy[3])];
  const modern = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(css);
  if (modern) return [Number(modern[1]) * 255, Number(modern[2]) * 255, Number(modern[3]) * 255];
  return null;
}

/** Euclidean distance between two colours in RGB. */
export function rgbDistance(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** The Trace focus violet, #6551bf. */
export const FOCUS_RGB: [number, number, number] = [101, 81, 191];

// ---------------------------------------------------------------------------------------------
// Live-region recorder
// ---------------------------------------------------------------------------------------------

export interface LiveEvent {
  /** performance.now() in the page. */
  t: number;
  /** data-testid, "save-status", aria-label, or role: where it was announced. */
  region: string;
  /** The region's whole text after the mutation. */
  text: string;
  /** False when the DOM was rewritten but the text is the same as before (a repeated announcement). */
  changed: boolean;
  /** The region itself was inserted by this mutation. */
  added: boolean;
}

interface LiveBox {
  events: LiveEvent[];
  seed(): void;
}

/**
 * Install (before the page loads) a MutationObserver over `[role=status],[aria-live]`. Each batch of
 * DOM changes inside a region is one event carrying the region's text, so a screen reader hearing
 * the region twice shows as two events. Call `resetLive` once the page is quiet to start counting.
 */
export async function installLiveRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const SEL = '[role="status"],[aria-live]';
    const events: LiveEvent[] = [];
    const last = new WeakMap<Element, string>();
    const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
    const keyOf = (el: Element): string =>
      el.getAttribute('data-testid') ??
      (el.hasAttribute('data-status') ? 'save-status' : (el.getAttribute('aria-label') ?? el.closest('[data-testid]')?.getAttribute('data-testid') ?? `${el.getAttribute('role') ?? 'aria-live'}:${el.tagName.toLowerCase()}`));
    const regionOf = (node: Node | null): Element | null => {
      const el = node instanceof Element ? node : (node?.parentElement ?? null);
      return el ? el.closest(SEL) : null;
    };
    const onMutations = (records: MutationRecord[]) => {
      const touched = new Set<Element>();
      const fresh = new Set<Element>();
      for (const rec of records) {
        const own = regionOf(rec.target);
        if (own) touched.add(own);
        rec.addedNodes.forEach((n) => {
          if (!(n instanceof Element)) return;
          if (n.matches(SEL) && !last.has(n)) fresh.add(n);
          n.querySelectorAll(SEL).forEach((inner) => {
            if (!last.has(inner)) fresh.add(inner);
          });
        });
      }
      const batch = [...new Set([...touched, ...fresh])];
      for (const el of batch) {
        const text = clean(el.textContent ?? '');
        // A live region inside another one is announced once, not twice: keep the innermost.
        if (batch.some((o) => o !== el && el.contains(o) && clean(o.textContent ?? '') === text)) {
          last.set(el, text);
          continue;
        }
        const prev = last.get(el);
        last.set(el, text);
        if (prev === undefined && text === '') continue;
        events.push({ t: performance.now(), region: keyOf(el), text, changed: prev !== text, added: prev === undefined });
      }
    };
    const box: LiveBox = {
      events,
      seed() {
        events.length = 0;
        document.querySelectorAll(SEL).forEach((el) => last.set(el, clean(el.textContent ?? '')));
      },
    };
    (window as unknown as { __live: LiveBox }).__live = box;
    new MutationObserver(onMutations).observe(document, { subtree: true, childList: true, characterData: true });
  });
}

/** Print a diagnostic line and keep it in test/out/motion-notes.txt (the reporter hides console output of passing tests). */
export function note(line: string): void {
  mkdirSync(OUT_DIR, { recursive: true });
  appendFileSync(path.join(OUT_DIR, 'motion-notes.txt'), `${line}\n`);
  console.log(line);
}

/** Forget what was recorded and take the text now on screen as the baseline. */
export function resetLive(page: Page): Promise<void> {
  return page.evaluate(() => (window as unknown as { __live: LiveBox }).__live.seed());
}

export function liveEvents(page: Page): Promise<LiveEvent[]> {
  return page.evaluate(() => (window as unknown as { __live: LiveBox }).__live.events.slice());
}

/** Save-state words, as the save badge and any restyle of it will say them. */
export const SAVE_TEXT = /^(saved|saving|unsaved|offline|conflict)\b/i;

/** The same text announced twice in a row by one region. */
export function repeats(events: LiveEvent[]): LiveEvent[] {
  const lastBy = new Map<string, string>();
  const out: LiveEvent[] = [];
  for (const e of events) {
    if (!e.changed || lastBy.get(e.region) === e.text) out.push(e);
    lastBy.set(e.region, e.text);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Frame-time traces (60 Hz)
// ---------------------------------------------------------------------------------------------

export interface TraceRaw {
  deltas: number[];
  longTasks: { start: number; duration: number }[];
}

interface TraceBox {
  stop(): TraceRaw;
}

/** Start sampling requestAnimationFrame intervals and `longtask` entries in the page. */
export function beginSampling(page: Page): Promise<void> {
  return page.evaluate(() => {
    const deltas: number[] = [];
    const longTasks: { start: number; duration: number }[] = [];
    let last = 0;
    let on = true;
    const observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) longTasks.push({ start: e.startTime, duration: e.duration });
    });
    try {
      observer.observe({ type: 'longtask', buffered: false });
    } catch {
      /* no longtask support: the list stays empty and the summary says so */
    }
    const tick = (t: number) => {
      if (!on) return;
      if (last > 0) deltas.push(t - last);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    (window as unknown as { __trace: TraceBox }).__trace = {
      stop() {
        on = false;
        for (const e of observer.takeRecords()) longTasks.push({ start: e.startTime, duration: e.duration });
        observer.disconnect();
        return { deltas, longTasks };
      },
    };
  });
}

export function endSampling(page: Page): Promise<TraceRaw> {
  return page.evaluate(() => (window as unknown as { __trace: TraceBox }).__trace.stop());
}

/** The refresh interval of this browser: the median of idle rAF deltas (ms). */
export async function measureRefresh(page: Page, count = 90): Promise<number> {
  await beginSampling(page);
  await frames(page, count);
  const { deltas } = await endSampling(page);
  return quantile(deltas, 0.5);
}

export function quantile(values: number[], q: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[index] as number;
}

export const SLOW_FRAME_MS = 33.4;

export interface TraceSummary {
  name: string;
  what: string;
  seconds: number;
  frames: number;
  /** Frames per second from the mean interval. */
  fps: number;
  refreshMs: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  /** Share of intervals over 33.4 ms (0..1). */
  overSlow: number;
  slowFrames: number;
  longTasks: number;
  longTasksOver50: { start: number; duration: number }[];
  targets: { p95Ms: number; overSlowShare: number; longTasksOver50: number };
  environment: { cpu: string; cores: number; node: string; platform: string; viewport: string; browser: string };
  recordedAt: string;
}

export function summarize(
  name: string,
  what: string,
  raw: TraceRaw,
  seconds: number,
  refreshMs: number,
  targets: TraceSummary['targets'],
  viewport: string,
  browser: string,
): TraceSummary {
  const d = raw.deltas;
  const mean = d.reduce((a, b) => a + b, 0) / Math.max(1, d.length);
  const slow = d.filter((x) => x > SLOW_FRAME_MS).length;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    name,
    what,
    seconds,
    frames: d.length,
    fps: round(1000 / mean),
    refreshMs: round(refreshMs),
    p50: round(quantile(d, 0.5)),
    p95: round(quantile(d, 0.95)),
    p99: round(quantile(d, 0.99)),
    max: round(Math.max(0, ...d)),
    overSlow: round(slow / Math.max(1, d.length) * 10_000) / 10_000,
    slowFrames: slow,
    longTasks: raw.longTasks.length,
    longTasksOver50: raw.longTasks.filter((t) => t.duration > 50).map((t) => ({ start: round(t.start), duration: round(t.duration) })),
    targets,
    environment: {
      cpu: os.cpus()[0]?.model ?? 'unknown',
      cores: os.cpus().length,
      node: process.version,
      platform: `${os.platform()} ${os.release()}`,
      viewport,
      browser,
    },
    recordedAt: new Date().toISOString(),
  };
}

export function writeTrace(summary: TraceSummary): string {
  mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, `motion-trace-${summary.name}.json`);
  writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`);
  return file;
}

// ---------------------------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------------------------

/**
 * "Detail" of a screenshot region: the mean absolute luminance step between horizontal neighbours.
 * Text and thin strokes score high; a mosaic or a solid fill scores near zero. `inset` keeps the
 * box's own border out of the measurement.
 */
export async function regionDetail(png: Buffer, rect: { x: number; y: number; w: number; h: number }, inset = 3): Promise<number> {
  const img = await loadImage(png);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const x0 = Math.max(0, Math.round(rect.x + inset));
  const y0 = Math.max(0, Math.round(rect.y + inset));
  const w = Math.min(img.width - x0, Math.round(rect.w - inset * 2));
  const h = Math.min(img.height - y0, Math.round(rect.h - inset * 2));
  if (w < 4 || h < 1) throw new Error(`region too small to measure: ${JSON.stringify(rect)}`);
  const { data } = ctx.getImageData(x0, y0, w, h);
  let total = 0;
  let count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w; x++) {
      const i = (y * w + x) * 4;
      const j = i - 4;
      const lum = (k: number) => 0.2126 * (data[k] ?? 0) + 0.7152 * (data[k + 1] ?? 0) + 0.0722 * (data[k + 2] ?? 0);
      total += Math.abs(lum(i) - lum(j));
      count++;
    }
  }
  return total / count;
}

/** Rasterize page 1 of a PDF to a PNG (pdfjs on @napi-rs/canvas). */
export async function pdfFirstPagePng(bytes: Buffer, scale = 1.4): Promise<Buffer> {
  const task = getDocument({ data: Uint8Array.from(bytes), isOffscreenCanvasSupported: false });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const params = { canvasContext: context, canvas, viewport } as unknown as Parameters<typeof page.render>[0];
    await page.render(params).promise;
    return canvas.toBuffer('image/png');
  } finally {
    await task.destroy();
  }
}

// ---------------------------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------------------------

/**
 * Hold every PUT of a document (its autosave) until `release()`, so a typed edit stays unsaved on
 * purpose. Returns the release function.
 */
export async function holdSaves(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/api\/docs\/[^/?]+$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    await gate;
    return route.continue().catch(() => undefined);
  });
  return () => {
    release();
  };
}
