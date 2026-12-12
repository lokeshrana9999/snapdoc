/**
 * `snapdoc-flow` diagrams through the real PDF pipeline (Chromium, A4): two copies of the seeded
 * SSO retry diagram, the second placed so that it would straddle the first page break, then a
 * future-version block and an ordinary fence. Checks vector output, extractable text, no split or
 * clipping, geometry parity with the editor scene, label measurement against bundled Inter in
 * Chromium, and export cache behaviour. Run by `npm run test:flow-pdf`.
 */
import { writeFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ExportAcceptedSchema, ExportJobSchema, ExportMetaSchema, type ExportJob,
} from '@snapdoc/contracts';
import { measure, parse, place, scene, type FlowGraph, type SceneElement } from '@snapdoc/flow';
import { toPrintHtml } from '@snapdoc/markdown/print';
import { PLAYWRIGHT_RENDERER_VERSION, PlaywrightRenderer } from '../../src/adapters/playwright-renderer.js';
import { exportCacheKey } from '../../src/services/export.js';
import { printFonts } from '../../src/pdf/fonts.js';
import { DOC1, makeEnv, sha, type TestEnv } from '../helpers.js';
import { checkPageFooters, embeddedImages, inspectPdf, type Page } from './check.js';

const ORIGIN = 'https://print.snapdoc.invalid';
const PT_PER_MM = 72 / 25.4;
/** A4 with 16 mm side margins and 18 / 20 mm top / bottom margins (print/css.ts @page). */
const BOX = { left: 16 * PT_PER_MM, right: (210 - 16) * PT_PER_MM, top: 18 * PT_PER_MM, bottom: (297 - 20) * PT_PER_MM };
const CONTENT_WIDTH_PT = BOX.right - BOX.left;
/** Chromium rounds layout to 1/64 px and Skia to device units: half a point is ample for text boxes. */
const SLACK_PT = 0.75;

/** The seeded retry diagram, byte for byte as saved (plans/astra/phase75-plan.md, File contract). */
const SSO = `{
  "v": 1,
  "nodes": [
    {"id":"join","kind":"start","label":"Configure IdP","x":100,"y":80},
    {"id":"mail","kind":"step","label":"Map claims","x":300,"y":80},
    {"id":"ok","kind":"decision","label":"Pilot passed?","x":500,"y":80},
    {"id":"home","kind":"end","label":"Enforce SSO","x":700,"y":80},
    {"id":"retry","kind":"step","label":"Review claims","x":500,"y":240}
  ],
  "edges": [
    {"from":"join","to":"mail"},
    {"from":"mail","to":"ok"},
    {"from":"ok","to":"home","label":"Yes"},
    {"from":"ok","to":"retry","label":"No"},
    {"from":"retry","to":"mail"}
  ]
}`;
const FUTURE = '{"v":2,"nodes":[{"id":"a","kind":"step","label":"<b>Future</b>","x":100,"y":80}],"edges":[],"layers":["z"]}';

/** Filler lines before the second diagram: it then starts ~50 mm above the bottom margin, and the diagram is ~71 mm tall. */
const FILLER_LINES = 22;
const DIAGRAM_HEIGHT_MM = (CONTENT_WIDTH_PT / PT_PER_MM) * (320 / 800);

const fence = (body: string) => `\`\`\`snapdoc-flow\n${body}\n\`\`\``;
const compact = (text: string) => text.normalize('NFKC').replace(/\s/g, '');

function markdown(): string {
  const filler = Array.from({ length: FILLER_LINES }, (_, index) => `FILL${String(index + 1).padStart(3, '0')}`);
  return [
    '# Flow print',
    'FIRSTDIAGRAM the SSO retry flow, saved as a snapdoc-flow block.',
    fence(SSO),
    filler.join('  \n'),
    'SECONDDIAGRAM the same flow again, close to the page break.',
    fence(SSO),
    '## Future version',
    fence(FUTURE),
    '## Ordinary code',
    '```js\nconst answer = 42;\n```',
  ].join('\n\n');
}

function graphOf(source: string): FlowGraph {
  const parsed = parse(source);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.graph;
}

interface SceneText {
  str: string;
  /** Scene (viewBox) coordinates of the anchor point. */
  x: number;
  y: number;
  size: number;
  weight: number;
  central: boolean;
}

/** Every `text` element of a scene in document order, with its absolute scene position. */
function sceneTexts(root: SceneElement): SceneText[] {
  const out: SceneText[] = [];
  const walk = (el: SceneElement, dx: number, dy: number): void => {
    if (el.tag === 'title' || el.tag === 'desc') return;
    const move = /^translate\((-?[\d.]+) (-?[\d.]+)\)$/.exec(String(el.attrs.transform ?? ''));
    const ox = dx + (move ? Number(move[1]) : 0);
    const oy = dy + (move ? Number(move[2]) : 0);
    if (el.tag === 'text') {
      out.push({
        str: el.children.map((child) => (child.tag === '#text' ? child.value : '')).join(''),
        x: ox + Number(el.attrs.x ?? 0),
        y: oy + Number(el.attrs.y ?? 0),
        size: Number(el.attrs['font-size']),
        weight: Number(el.attrs['font-weight'] ?? 400),
        central: el.attrs['dominant-baseline'] === 'central',
      });
      return;
    }
    for (const child of el.children) if (child.tag !== '#text') walk(child, ox, oy);
  };
  walk(root, 0, 0);
  return out;
}

function scenePaths(el: SceneElement): string[] {
  const own = el.tag === 'path' ? [String(el.attrs.d)] : [];
  return [...own, ...el.children.flatMap((child) => (child.tag === '#text' ? [] : scenePaths(child)))];
}

/** Colours are the only thing a palette may change. */
function withoutPaint(el: SceneElement): unknown {
  const { fill: _fill, stroke: _stroke, ...attrs } = el.attrs;
  return { tag: el.tag, attrs, children: el.children.map((c) => (c.tag === '#text' ? c : withoutPaint(c))) };
}

/** A text run in the PDF, in points from the page's top-left corner. */
interface PdfRun {
  str: string;
  page: number;
  /** Left edge of the text (the SVG anchor is the middle, so the centre is x + width / 2). */
  x: number;
  width: number;
  baseline: number;
  size: number;
}

async function pdfRuns(bytes: Buffer): Promise<PdfRun[]> {
  const task = getDocument({ data: Uint8Array.from(bytes), isOffscreenCanvasSupported: false });
  try {
    const doc = await task.promise;
    const out: PdfRun[] = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      const height = page.getViewport({ scale: 1 }).height;
      for (const item of (await page.getTextContent()).items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [, , c, d, e, f] = item.transform as number[];
        out.push({ str: item.str, page: number, x: e!, width: item.width, baseline: height - f!, size: Math.hypot(c!, d!) });
      }
      page.cleanup();
    }
    return out;
  } finally {
    await task.destroy();
  }
}

/** Assign each expected text, in order, to the next PDF run with the same string. */
function matchRuns(runs: PdfRun[], diagrams: SceneText[][]): PdfRun[][] {
  let cursor = 0;
  return diagrams.map((expected) => expected.map((text) => {
    // Letter-spaced captions extract as "S T A R T"; spaces are not part of the comparison.
    const index = runs.findIndex((run, i) => i >= cursor && compact(run.str) === compact(text.str));
    expect(index, `"${text.str}" is extractable, in scene order`).toBeGreaterThanOrEqual(0);
    cursor = index + 1;
    return runs[index]!;
  }));
}

interface Diagram {
  graph: FlowGraph;
  root: SceneElement;
  texts: SceneText[];
}

function diagram(source: string): Diagram {
  const graph = graphOf(source);
  const root = scene(graph, { palette: 'paper', title: 'Process map' });
  return { graph, root, texts: sceneTexts(root) };
}

const renderer = new PlaywrightRenderer();
let env: TestEnv | undefined;
afterAll(async () => {
  await renderer.close();
  await env?.close();
});

let source: string;
let html: string;
let pdf: Buffer;
let pages: Page[];
let runs: PdfRun[];
let matched: PdfRun[][];
const sso = diagram(SSO);

beforeAll(async () => {
  source = markdown();
  html = await toPrintHtml(source, { title: 'Flow print', imageUrl: () => undefined, fontCssUrl: ORIGIN + '/fonts.css' });
  const rendered = await renderer.renderPdf({
    docId: 'flow-pdf', markdown: source, createdAt: '2026-01-01T00:00:00.000Z', options: { pageSize: 'A4' }, images: [],
  });
  pdf = rendered.bytes;
  pages = await inspectPdf(pdf);
  expect(rendered.pages).toBe(pages.length);
  runs = await pdfRuns(pdf);
  matched = matchRuns(runs, [sso.texts, sso.texts]);
});

describe('flow diagrams in the PDF', () => {
  it('prints two diagrams, the second pushed whole onto the next page by the page break', () => {
    expect(pages.length).toBeGreaterThanOrEqual(2);
    checkPageFooters(pages);
    const [first, second] = matched.map((group) => new Set(group.map((run) => run.page)));
    expect([...first!], 'first diagram stays on one page').toHaveLength(1);
    expect([...second!], 'second diagram stays on one page').toHaveLength(1);
    expect([...first!][0]).toBe(1);
    expect([...second!][0]).toBe(2);

    // Without break-inside: avoid the second diagram would have started on page 1: enough room
    // is left for a good part of it, but not for all of it.
    const page1 = pages[0]!.runs;
    const lastBaselineMm = Math.max(...page1.map((run) => run.baseline));
    const roomMm = (BOX.bottom / PT_PER_MM) - lastBaselineMm;
    expect(page1.some((run) => run.str.includes('FILL022')) || page1.some((run) => run.str.includes('SECONDDIAGRAM'))).toBe(true);
    expect(roomMm, 'room left on page 1 for the second diagram').toBeGreaterThan(20);
    expect(roomMm, 'room left on page 1 for the second diagram').toBeLessThan(DIAGRAM_HEIGHT_MM);
  });

  it('keeps every node and edge label as extractable text', () => {
    const text = compact(pages.map((page) => page.text).join(''));
    for (const label of ['Configure IdP', 'Map claims', 'Pilot passed?', 'Enforce SSO', 'Review claims', 'Yes', 'No', 'START', 'STEP', 'CHECK', 'END']) {
      expect(text, label).toContain(compact(label));
    }
    // Both copies: every scene text found, in scene order, twice.
    expect(matched).toHaveLength(2);
    for (const group of matched) expect(group.map((run) => compact(run.str))).toEqual(sso.texts.map((t) => compact(t.str)));
    const lines = place(sso.graph).nodes.flatMap((node) => node.lines);
    for (const line of lines) expect(sso.texts.map((t) => t.str)).toContain(line);
  });

  it('draws no text outside the page content box (no clipping)', () => {
    for (const run of matched.flat()) {
      expect(run.x, run.str).toBeGreaterThanOrEqual(BOX.left - SLACK_PT);
      expect(run.x + run.width, run.str).toBeLessThanOrEqual(BOX.right + SLACK_PT);
      expect(run.baseline - run.size, run.str).toBeGreaterThanOrEqual(BOX.top - SLACK_PT);
      expect(run.baseline, run.str).toBeLessThanOrEqual(BOX.bottom + SLACK_PT);
    }
    for (const run of runs) {
      expect(run.x, run.str).toBeGreaterThanOrEqual(0);
      expect(run.x + run.width, run.str).toBeLessThanOrEqual(595.5);
    }
  });

  it('embeds no raster image: the diagrams are vector', () => {
    expect(embeddedImages(pdf)).toEqual([]);
  });

  it('places every label where the scene puts it, up to one scale and offset per diagram', () => {
    for (const [index, group] of matched.entries()) {
      const texts = sso.texts;
      // Two node labels (14 px, weight 600) far apart fix the fit.
      const anchors = texts.map((t, i) => ({ t, run: group[i]! })).filter(({ t }) => t.size === 14);
      const left = anchors.reduce((a, b) => (b.t.x < a.t.x ? b : a));
      const right = anchors.reduce((a, b) => (b.t.x > a.t.x ? b : a));
      expect(right.t.x - left.t.x).toBeGreaterThan(400);
      const px = (run: PdfRun) => run.x + run.width / 2;
      const scale = (px(right.run) - px(left.run)) / (right.t.x - left.t.x);
      const offsetX = px(left.run) - scale * left.t.x;
      const offsetY = left.run.baseline - scale * left.t.y;
      // The figure is the column wide: 800 scene units span the content width.
      expect(scale * 800, `diagram ${index + 1} scale`).toBeGreaterThan(CONTENT_WIDTH_PT * 0.99);
      expect(scale * 800, `diagram ${index + 1} scale`).toBeLessThan(CONTENT_WIDTH_PT * 1.01);
      for (const [i, t] of texts.entries()) {
        const run = group[i]!;
        // dominant-baseline: central puts the middle of the em box on y; Inter's box is 0.969 up, 0.242 down.
        const baseline = t.y + (t.central ? t.size * ((0.96875 - 0.2421875) / 2) : 0);
        expect(Math.abs(px(run) - (offsetX + scale * t.x)), `x of "${t.str}" in diagram ${index + 1}`).toBeLessThanOrEqual(2);
        expect(Math.abs(run.baseline - (offsetY + scale * baseline)), `y of "${t.str}" in diagram ${index + 1}`).toBeLessThanOrEqual(2);
        expect(Math.abs(run.size - t.size * scale), `size of "${t.str}"`).toBeLessThanOrEqual(0.3);
      }
    }
  });

  it('prints the future-version block as literal text and the ordinary fence as code', () => {
    const text = compact(pages.map((page) => page.text).join(''));
    expect(text).toContain(compact(FUTURE));
    expect(text).toContain('<b>Future</b>');
    expect(text).toContain(compact('const answer = 42;'));
    // Only the two valid diagrams became figures.
    expect(html.match(/<figure class="flow">/g)).toHaveLength(2);
    expect(html).toContain('&#x3C;b>Future&#x3C;/b>');
    expect(html).not.toContain('<b>');
  });
});

describe('print HTML geometry', () => {
  it('contains every path of the editor scene exactly', () => {
    const editor = scene(sso.graph, { palette: 'screen' });
    const paths = scenePaths(editor);
    expect(paths.length).toBeGreaterThan(10);
    // Two copies of the diagram in the document.
    for (const d of new Set(paths)) {
      expect(html.split(`d="${d}"`).length - 1, d).toBe(2 * paths.filter((p) => p === d).length);
    }
    expect(scenePaths(sso.root)).toEqual(paths);
  });

  it('differs from the screen scene in colour only, and motion changes no geometry', () => {
    const screen = scene(sso.graph, { palette: 'screen', title: 'Process map' });
    expect(withoutPaint(sso.root)).toEqual(withoutPaint(screen));
    expect(sso.root).not.toEqual(screen);
    const moving = scene(sso.graph, { palette: 'paper', title: 'Process map', motion: true });
    const strip = (el: SceneElement): unknown => {
      const { 'data-reveal': _reveal, ...attrs } = el.attrs;
      return { tag: el.tag, attrs, children: el.children.map((c) => (c.tag === '#text' ? c : strip(c))) };
    };
    expect(strip(moving)).toEqual(strip(sso.root));
  });

  it('is static: no animation, transition or reveal in the page', () => {
    expect(html).not.toMatch(/animation|transition|data-reveal|@keyframes/i);
  });

  it('has a title and a description for assistive technology', () => {
    expect(html).toContain('<title>Process map</title><desc>Configure IdP leads to Map claims.');
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Process map"');
  });
});

describe('label measurement in Chromium', () => {
  it('matches measure() against the bundled Inter within 1 px', async () => {
    const fonts = await printFonts();
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== ORIGIN) return route.abort();
        if (url.pathname === '/fonts.css') return route.fulfill({ contentType: 'text/css', body: fonts.css });
        const file = fonts.files.get(url.pathname);
        return file ? route.fulfill({ contentType: 'font/woff2', path: file }) : route.abort();
      });
      await page.emulateMedia({ media: 'print' });
      await page.setContent(html);
      const found = await page.evaluate(async () => {
        await Promise.all(['400 12px Inter', '600 14px Inter', '700 9px Inter'].map((font) => document.fonts.load(font)));
        await document.fonts.ready;
        return {
          loaded: [...document.fonts].filter((face) => face.status === 'loaded').map((face) => `${face.family}:${face.weight}`),
          animations: document.getAnimations().length,
          texts: [...document.querySelectorAll<SVGTextElement>('figure.flow text')].map((el) => ({
            str: el.textContent ?? '',
            size: Number(el.getAttribute('font-size')),
            weight: Number(el.getAttribute('font-weight') ?? 400),
            spaced: el.hasAttribute('letter-spacing'),
            length: el.getComputedTextLength(),
            family: getComputedStyle(el).fontFamily,
          })),
        };
      });
      expect(found.loaded.some((face) => /Inter:600/.test(face))).toBe(true);
      expect(found.animations).toBe(0);
      const labels = found.texts.filter((t) => !t.spaced);
      // Per diagram: 5 node label lines and 2 edge labels, twice over.
      expect(labels.length).toBeGreaterThanOrEqual(2 * 7);
      expect(new Set(labels.map((t) => t.weight))).toEqual(new Set([400, 600]));
      for (const t of labels) {
        expect(t.family, t.str).toContain('Inter');
        expect(Math.abs(t.length - measure(t.str, t.size, t.weight as 400 | 600)), `"${t.str}" at ${t.size}px/${t.weight}`).toBeLessThanOrEqual(1);
      }
    } finally {
      await browser.close();
    }
  });
});

describe('export route and cache', () => {
  it('serves a repeat export from the cache with identical bytes, keyed by the renderer version', async () => {
    expect(PLAYWRIGHT_RENDERER_VERSION).toMatch(/\+print-4$/);
    expect(renderer.version).toBe(PLAYWRIGHT_RENDERER_VERSION);
    env = await makeEnv({ renderer: new PlaywrightRenderer() });
    // The export reads the document file, so the seeded document becomes the flow test document.
    writeFileSync(env.docFile(DOC1), source);

    const post = async (): Promise<ExportJob> => {
      const reply = await env!.app.inject({ method: 'POST', url: '/api/exports', payload: { docId: DOC1 } });
      expect(reply.statusCode, reply.body).toBe(202);
      return ExportAcceptedSchema.parse(reply.json()).job;
    };
    const settle = async (job: ExportJob): Promise<ExportJob> => {
      for (const deadline = Date.now() + 80_000; Date.now() < deadline;) {
        const current = ExportJobSchema.parse((await env!.app.inject(`/api/exports/${job.id}`)).json());
        if (current.state === 'done' || current.state === 'failed') return current;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(`export ${job.id} did not finish`);
    };
    const download = async (job: ExportJob): Promise<Buffer> => {
      const reply = await env!.app.inject(`/api/exports/${job.id}/pdf`);
      expect(reply.statusCode).toBe(200);
      return reply.rawPayload;
    };

    const cold = await settle(await post());
    expect(cold).toMatchObject({ state: 'done', cached: false });
    const warm = await post();
    expect(warm).toMatchObject({ state: 'done', cached: true, renderMs: null, cacheKey: cold.cacheKey, pdfSha: cold.pdfSha });
    expect(warm.id).not.toBe(cold.id);
    const bytes = await download(cold);
    expect(sha(bytes)).toBe(cold.pdfSha);
    expect((await download(warm)).equals(bytes)).toBe(true);
    expect(embeddedImages(bytes)).toEqual([]);

    // The cache key covers the renderer version: the pre-flow pipeline (print-2) would not have hit it.
    const [{ manifest_sha: manifest }] = env.query<{ manifest_sha: string }>(
      "SELECT manifest_sha FROM versions WHERE doc_id = ? AND kind = 'export'", DOC1,
    ) as [{ manifest_sha: string }];
    // And the Paper metadata frozen with the job (owner and revision are not in the manifest).
    const [{ meta_json: metaJson }] = env.query<{ meta_json: string }>(
      'SELECT meta_json FROM export_jobs WHERE id = ?', cold.id,
    ) as [{ meta_json: string }];
    const meta = ExportMetaSchema.parse(JSON.parse(metaJson));
    expect(cold.cacheKey).toBe(exportCacheKey(manifest, PLAYWRIGHT_RENDERER_VERSION, undefined, meta));
    expect(cold.cacheKey).not.toBe(exportCacheKey(manifest, PLAYWRIGHT_RENDERER_VERSION.replace(/\+print-4$/, '+print-3'), undefined, meta));
  });
});
