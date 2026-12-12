/**
 * Helpers for the flow-editor acceptance suite (flow-editor.e2e-suite.ts). Everything here talks to
 * the editor only through what a user (or the DOM contract in plans/phase75/7.5b-agent-rules.md)
 * can see: roles and names first, then the data attributes. The one exception is read-only: the
 * editor handle Tiptap puts on `.ProseMirror` is used to read the serialized document and the undo
 * depth, so "the bytes did not change" never has to wait for an autosave.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DocDetail } from '@snapdoc/contracts';
import { serialize, type FlowGraph } from '@snapdoc/flow';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { buildApp, type AiTuning } from '../../src/app.js';
import type { AiPort } from '../../src/ports.js';
import { caretToEnd, DOC1, DOC2, DOC3, editor, REPO_ROOT, removeDir, saved, SEED_DIR, WEB_DIST, type E2E } from './harness.js';

export type Motion = 'no-preference' | 'reduce';
export const MOTIONS: readonly Motion[] = ['no-preference', 'reduce'];
export const DESKTOP = { width: 1440, height: 960 } as const;
export const PHONE = { width: 390, height: 844 } as const;
export type Viewport = { width: number; height: number };

/** Where diagnostic stills go (gitignored). */
export const OUT_DIR = path.join(REPO_ROOT, 'apps', 'server', 'test', 'out');

// ---------------------------------------------------------------------------------------------
// Waiting
// ---------------------------------------------------------------------------------------------

/** Poll a condition until it holds (a state wait with a deadline, never a fixed sleep). */
export async function until(what: string, ok: () => boolean | Promise<boolean>, timeout = 10_000): Promise<void> {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await ok()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}

export const norm = (text: string): string => text.replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------------------------
// Server and pages
// ---------------------------------------------------------------------------------------------

/** The part of E2E the suite needs; the harness's own E2E satisfies it. */
export type FlowServer = Pick<E2E, 'baseUrl' | 'dataDir' | 'browser' | 'getDoc' | 'close'>;

/**
 * Like harness.startE2E, plus `aiTuning` (the harness cannot pass it): the suite needs short AI
 * timeouts to reach the `timeout` fixture without waiting a minute.
 */
export async function startFlowServer(options: { ai?: AiPort | null; aiTuning?: AiTuning } = {}): Promise<FlowServer> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-e2e-flow-'));
  let app: ReturnType<typeof buildApp> | undefined;
  let browser: Browser | undefined;
  try {
    app = buildApp({
      dataDir,
      seedDir: SEED_DIR,
      webDist: WEB_DIST,
      logger: false,
      ...(options.ai !== undefined ? { ai: options.ai } : {}),
      ...(options.aiTuning !== undefined ? { aiTuning: options.aiTuning } : {}),
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('server did not bind a TCP port');
    const baseUrl = `http://127.0.0.1:${address.port}`;
    browser = await chromium.launch({ headless: true });
    const launched = browser;
    const running = app;
    return {
      baseUrl,
      dataDir,
      browser: launched,
      async getDoc(id) {
        const res = await fetch(`${baseUrl}/api/docs/${id}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`GET /api/docs/${id} -> ${res.status}`);
        return (await res.json()) as DocDetail;
      },
      async close() {
        const errors: unknown[] = [];
        await launched.close().catch((e: unknown) => errors.push(e));
        await running.close().catch((e: unknown) => errors.push(e));
        removeDir(dataDir);
        if (errors.length > 0) throw errors[0];
      },
    };
  } catch (error) {
    await browser?.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    removeDir(dataDir);
    throw error;
  }
}

const PAGE_ERRORS = new WeakMap<Page, string[]>();

/** A fresh context with its own motion preference, viewport and touch support, and one page. */
export async function newFlowPage(
  server: FlowServer,
  options: { motion: Motion; viewport?: Viewport; hasTouch?: boolean },
): Promise<Page> {
  const context = await server.browser.newContext({
    viewport: options.viewport ?? DESKTOP,
    reducedMotion: options.motion,
    hasTouch: options.hasTouch ?? false,
    acceptDownloads: true,
  });
  context.setDefaultTimeout(20_000);
  const page = await context.newPage();
  const errors: string[] = [];
  PAGE_ERRORS.set(page, errors);
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(`[e2e] page error: ${e.message}`);
  });
  return page;
}

/** Uncaught page errors seen so far (a test asserts this is empty at the end of a story). */
export const pageErrors = (page: Page): string[] => PAGE_ERRORS.get(page) ?? [];

/** Run `fn` on a fresh page and always close its context, so no page outlives its test (no stray autosave). */
export async function withPage<T>(
  server: FlowServer,
  options: { motion: Motion; viewport?: Viewport; hasTouch?: boolean },
  fn: (page: Page) => Promise<T>,
): Promise<T> {
  const page = await newFlowPage(server, options);
  try {
    return await fn(page);
  } finally {
    await page.context().close().catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------------------------

const BASELINES = new WeakMap<object, Record<string, string>>();

/** Remember the untouched sample markdown, so a test can reset a doc to "sample + one map". */
export async function rememberBaselines(server: FlowServer): Promise<void> {
  const out: Record<string, string> = {};
  for (const id of [DOC1, DOC2, DOC3]) out[id] = (await server.getDoc(id)).markdown;
  BASELINES.set(server, out);
}

export function baseline(server: FlowServer, docId: string): string {
  const markdown = BASELINES.get(server)?.[docId];
  if (markdown === undefined) throw new Error(`no baseline for ${docId}: call rememberBaselines(server) in beforeAll`);
  return markdown;
}

/** PUT markdown straight to the server (no editor involved). */
export async function putMarkdown(server: FlowServer, docId: string, markdown: string): Promise<void> {
  const current = await server.getDoc(docId);
  const res = await fetch(`${server.baseUrl}/api/docs/${docId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'if-match': `"${current.rev}"` },
    body: JSON.stringify({ markdown }),
  });
  if (!res.ok) throw new Error(`PUT /api/docs/${docId} -> ${res.status}`);
}

export const BEFORE_MAP = 'Before the map.';
export const AFTER_MAP = 'After the map.';

/** A four-node map with room to move: three nodes on row 0, the end on row 1. */
export const SEED_GRAPH: FlowGraph = {
  v: 1,
  nodes: [
    { id: 'join', kind: 'start', label: 'Configure IdP', x: 100, y: 80 },
    { id: 'mail', kind: 'step', label: 'Map claims', x: 300, y: 80 },
    { id: 'ok', kind: 'decision', label: 'Pilot passed?', x: 500, y: 80 },
    { id: 'home', kind: 'end', label: 'Enforce SSO', x: 700, y: 240 },
  ],
  edges: [
    { from: 'join', to: 'mail' },
    { from: 'mail', to: 'ok' },
    { from: 'ok', to: 'home', label: 'Yes' },
  ],
};

export const flowFence = (graph: FlowGraph): string => `\`\`\`snapdoc-flow\n${serialize(graph)}\n\`\`\`\n`;

/** The bodies of every snapdoc-flow fence in `markdown`, in order. */
export function flowBodies(markdown: string): string[] {
  return [...markdown.matchAll(/^```snapdoc-flow\r?\n([\s\S]*?)\r?\n```[ \t]*$/gm)].map((m) => m[1] ?? '');
}

/** Reset `docId` to its sample text plus a paragraph, one map and a paragraph (all through the API). */
export async function seedFlow(server: FlowServer, docId: string, graph: FlowGraph = SEED_GRAPH): Promise<string> {
  const markdown = `${baseline(server, docId).trimEnd()}\n\n${BEFORE_MAP}\n\n${flowFence(graph)}\n${AFTER_MAP}\n`;
  await putMarkdown(server, docId, markdown);
  return markdown;
}

/** Open a document from scratch (a full load, so a PUT made just before is what the editor shows). */
export async function openFlowDoc(server: FlowServer, page: Page, docId: string): Promise<void> {
  await page.goto('about:blank');
  await page.goto(`${server.baseUrl}/#/doc/${docId}`);
  await editor(page).waitFor({ state: 'visible' });
  await saved(page);
}

/** The first `# Title` line of a document, to recognise it on screen after a switch. */
export function titleOf(markdown: string): string {
  const line = markdown.split('\n').find((l) => l.startsWith('# '));
  if (!line) throw new Error('document has no title');
  return line.slice(2).trim();
}

/** Switch documents in the running single-page app and wait until the other title shows. */
export async function switchDoc(server: FlowServer, page: Page, docId: string, title: string): Promise<void> {
  await page.goto(`${server.baseUrl}/#/doc/${docId}`);
  await editor(page).locator('h1', { hasText: title }).waitFor();
}

/** Put the caret on a new empty root paragraph at the end of the document. */
export async function newEmptyLine(page: Page): Promise<void> {
  await caretToEnd(page);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Enter');
    const empty = await editor(page).evaluate((el) => {
      const last = el.lastElementChild;
      return last?.tagName === 'P' && (last.textContent ?? '').trim() === '';
    });
    if (empty) return;
  }
  throw new Error('could not reach an empty root paragraph at the end of the document');
}

// ---------------------------------------------------------------------------------------------
// Reading the editor (read-only; see the file comment)
// ---------------------------------------------------------------------------------------------

interface PmHandle {
  state: {
    doc: {
      toJSON(): unknown;
      descendants(visit: (node: { type: { name: string }; attrs: Record<string, unknown> }) => boolean | void): void;
    };
    plugins: { key: string; getState(state: unknown): unknown }[];
  };
}

/** The whole document as JSON text: what "the bytes are unchanged" compares. */
export function docBytes(page: Page): Promise<string> {
  return page.evaluate(() => {
    const handle = (document.querySelector('.ProseMirror') as (HTMLElement & { editor?: PmHandle }) | null)?.editor;
    if (!handle) throw new Error('.ProseMirror has no editor handle');
    return JSON.stringify(handle.state.doc.toJSON());
  });
}

/** The `source` attribute of every flow block, in document order. */
export function flowSources(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const handle = (document.querySelector('.ProseMirror') as (HTMLElement & { editor?: PmHandle }) | null)?.editor;
    if (!handle) throw new Error('.ProseMirror has no editor handle');
    const out: string[] = [];
    handle.state.doc.descendants((node) => {
      if (node.type.name === 'flow') out.push(String(node.attrs.source ?? ''));
    });
    return out;
  });
}

/** How many undo steps the editor holds (prosemirror-history's done branch). */
export function undoDepth(page: Page): Promise<number> {
  return page.evaluate(() => {
    const handle = (document.querySelector('.ProseMirror') as (HTMLElement & { editor?: PmHandle }) | null)?.editor;
    if (!handle) throw new Error('.ProseMirror has no editor handle');
    const plugin = handle.state.plugins.find((p) => String(p.key).startsWith('history$'));
    const state = plugin?.getState(handle.state) as { done?: { eventCount?: number } } | undefined;
    const count = state?.done?.eventCount;
    if (typeof count !== 'number') throw new Error('history plugin state not found');
    return count;
  });
}

/** Everything a "no change" assertion compares. */
export async function marks(page: Page): Promise<{ bytes: string; depth: number }> {
  return { bytes: await docBytes(page), depth: await undoDepth(page) };
}

// ---------------------------------------------------------------------------------------------
// Locators (roles and names first)
// ---------------------------------------------------------------------------------------------

export const flowView = (page: Page): Locator => page.locator('.flow-view').first();
export const processToolbar = (page: Page): Locator => page.getByRole('toolbar', { name: 'Process map' });
export const mapTools = (page: Page): Locator => page.getByRole('toolbar', { name: 'Map tools' });
export const mapTool = (page: Page, name: 'Add node' | 'Connect' | 'Rename' | 'Delete node'): Locator =>
  mapTools(page).getByRole('button', { name, exact: true });
/**
 * The interactive node (the hit layer over the drawing): what a user clicks, tabs to and drags.
 * The drawing itself also carries `g[data-node]`; the review's static scene has only that one.
 */
export const nodeGroup = (page: Page, id: string): Locator => page.locator(`.flow-view [data-part="hit"] g[data-node="${id}"]`);
/** The interactive link (hit layer). */
export const edgeGroup = (page: Page, key: string): Locator => page.locator(`.flow-view [data-part="hit"] g[data-edge="${key}"]`);
/** The drawn link, with its label text. */
export const edgeDrawn = (page: Page, key: string): Locator => page.locator(`.flow-view svg[data-flow-canvas] g[data-edge="${key}"]`);
export const firstNode = (page: Page): Locator => page.locator('.flow-view [data-part="hit"] g[data-node]').first();
export const canvasRoot = (page: Page): Locator => page.locator('.flow-view [data-flow-canvas]').first();
export const flowStatus = (page: Page): Locator => page.locator('.flow-view [data-flow-status]').first();
export const reviewRegion = (page: Page): Locator => page.getByRole('region', { name: 'Proposed map' });
export const sourceRegion = (page: Page): Locator => page.getByRole('region', { name: 'Diagram source' });
export const sourceBox = (page: Page): Locator => page.getByRole('textbox', { name: 'Diagram source' });
export const chooser = (page: Page): Locator => page.getByRole('dialog', { name: 'New process map' });
export const mapInstruction = (page: Page): Locator => page.getByRole('textbox', { name: 'Map instruction' });

export interface NodeInfo {
  id: string;
  label: string;
  kind: string;
  x: number;
  y: number;
  selected: boolean;
}

/** Every drawn node in DOM order: id, label and kind from `aria-label`, cell from `transform`. */
/**
 * A map just inserted from the `/flow` chooser is on the page and editable: its scene is drawn and
 * the interactive canvas (a lazy chunk; the plain drawing shows first) has its hit layer with the
 * named nodes that `nodeInfos` reads.
 */
export async function insertedMapReady(page: Page): Promise<void> {
  await page.locator('.flow-view[data-flow="scene"]').last().waitFor();
  // Every drawn map, the new one included, has its interactive layer (older maps already do).
  await page.waitForFunction(() => {
    const scenes = Array.from(document.querySelectorAll('.flow-view[data-flow="scene"]'));
    return scenes.length > 0 && scenes.every((s) => s.querySelector('[data-part="hit"] g[data-node]'));
  });
}

export function nodeInfos(page: Page): Promise<NodeInfo[]> {
  return page.evaluate(() =>
    (() => {
      const hit = Array.from(document.querySelectorAll('.flow-view [data-part="hit"] g[data-node]'));
      return hit.length > 0 ? hit : Array.from(document.querySelectorAll('.flow-view g[data-node]'));
    })().map((g) => {
      const name = g.getAttribute('aria-label') ?? '';
      const named = /^([\s\S]*) \(([a-z]+)\)$/.exec(name);
      const at = /translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)/.exec(g.getAttribute('transform') ?? '');
      return {
        id: g.getAttribute('data-node') ?? '',
        label: named?.[1] ?? name,
        kind: named?.[2] ?? '',
        x: at ? Number(at[1]) : Number.NaN,
        y: at ? Number(at[2]) : Number.NaN,
        selected: g.getAttribute('data-selected') === 'true',
      };
    }),
  );
}

export const nodeIds = async (page: Page): Promise<string[]> => (await nodeInfos(page)).map((n) => n.id);

export async function nodeInfo(page: Page, id: string): Promise<NodeInfo> {
  const found = (await nodeInfos(page)).find((n) => n.id === id);
  if (!found) throw new Error(`no node "${id}" is drawn`);
  return found;
}

export function edgeKeys(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const hit = Array.from(document.querySelectorAll('.flow-view [data-part="hit"] g[data-edge]'));
    const all = hit.length > 0 ? hit : Array.from(document.querySelectorAll('.flow-view g[data-edge]'));
    return all.map((g) => g.getAttribute('data-edge') ?? '');
  });
}

/** Free cells inside the canvas viewBox (the part of the sheet that is drawn), reading order. */
export function vacantCells(page: Page): Promise<{ x: number; y: number }[]> {
  return page.evaluate(() => {
    const svg = document.querySelector('.flow-view svg[data-flow-canvas]');
    if (!svg) throw new Error('no [data-flow-canvas] is drawn');
    const box = (svg.getAttribute('viewBox') ?? '0 0 800 480').split(/[\s,]+/).map(Number);
    const [, vy = 0, , vh = 480] = box;
    const taken = new Set(
      Array.from(svg.querySelectorAll('g[data-node]')).map((g) => {
        const at = /translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)/.exec(g.getAttribute('transform') ?? '');
        return `${at?.[1]},${at?.[2]}`;
      }),
    );
    const out: { x: number; y: number }[] = [];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 4; col++) {
        const x = 100 + 200 * col;
        const y = 80 + 160 * row;
        if (y >= vy && y <= vy + vh && !taken.has(`${x},${y}`)) out.push({ x, y });
      }
    }
    return out;
  });
}

/** Screen position (viewport CSS px) of a point on the sheet, through the canvas's own transform. */
export function sheetPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  return page.evaluate(([sx, sy]) => {
    const svg = document.querySelector('.flow-view svg[data-flow-canvas]') as SVGSVGElement | null;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) throw new Error('no [data-flow-canvas] to map the sheet through');
    const p = new DOMPoint(sx, sy).matrixTransform(matrix);
    return { x: p.x, y: p.y };
  }, [x, y] as const);
}

/** The middle of an edge's longest path, in screen px (where a click really hits the link). */
export function edgePoint(page: Page, key: string): Promise<{ x: number; y: number }> {
  return page.evaluate((wanted) => {
    const group = Array.from(document.querySelectorAll('.flow-view g[data-edge]')).find((g) => g.getAttribute('data-edge') === wanted);
    if (!group) throw new Error(`no edge ${wanted}`);
    const paths = Array.from(group.querySelectorAll('path')) as SVGPathElement[];
    const longest = paths.sort((a, b) => b.getTotalLength() - a.getTotalLength())[0];
    const matrix = longest?.getScreenCTM();
    if (!longest || !matrix) throw new Error(`edge ${wanted} has no path`);
    const p = longest.getPointAtLength(longest.getTotalLength() / 2).matrixTransform(matrix);
    return { x: p.x, y: p.y };
  }, key);
}

// ---------------------------------------------------------------------------------------------
// Gestures
// ---------------------------------------------------------------------------------------------

/** Select the block: click its first (or given) node, and wait until the toolbar is up. */
export async function focusBlock(page: Page, id?: string): Promise<void> {
  const node = id ? nodeGroup(page, id) : firstNode(page);
  await node.click();
  await page.locator('.flow-view[data-focused="true"]').waitFor();
  await processToolbar(page).waitFor();
}

/**
 * Press on a node, move across the sheet in small steps, and release on `to`. `whileDragging`
 * runs just before the release (the dragging state must be on screen then).
 */
export async function dragNode(
  page: Page,
  id: string,
  to: { x: number; y: number },
  whileDragging?: () => Promise<void>,
  release = true,
): Promise<void> {
  const at = await nodeInfo(page, id);
  const start = await sheetPoint(page, at.x, at.y);
  const end = await sheetPoint(page, to.x, to.y);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + (end.x - start.x) * 0.4, start.y + (end.y - start.y) * 0.4, { steps: 4 });
  await page.mouse.move(end.x, end.y, { steps: 8 });
  if (whileDragging) await whileDragging();
  if (release) await page.mouse.up();
}

/** Wait until node `id` sits on cell `to`. */
export async function waitForNodeAt(page: Page, id: string, to: { x: number; y: number }): Promise<void> {
  await until(`node ${id} at ${to.x},${to.y}`, async () => {
    const n = (await nodeInfos(page)).find((i) => i.id === id);
    return n !== undefined && n.x === to.x && n.y === to.y;
  });
}

/** Rename by double-click and Enter. */
export async function renameByDoubleClick(page: Page, id: string, label: string): Promise<void> {
  await nodeGroup(page, id).dblclick();
  const input = page.getByRole('textbox', { name: 'Node label' });
  await input.waitFor();
  await input.fill(label);
  await input.press('Enter');
  await input.waitFor({ state: 'detached' });
}

/**
 * "Add node": the new node lands on the first vacant cell and its label field opens at once
 * (Enter commits). Returns the new id; `beforeName` runs while the field is open.
 */
export async function addNodeNamed(page: Page, label: string, beforeName?: (id: string) => Promise<void>): Promise<string> {
  const known = await nodeIds(page);
  await mapTool(page, 'Add node').click();
  const input = page.getByRole('textbox', { name: 'Node label' });
  await input.waitFor();
  let fresh = '';
  await until('a new node is drawn', async () => {
    fresh = (await nodeIds(page)).find((id) => !known.includes(id)) ?? '';
    return fresh !== '';
  });
  if (beforeName) await beforeName(fresh);
  await input.fill(label);
  await input.press('Enter');
  await input.waitFor({ state: 'detached' });
  return fresh;
}

/** Select `from`, switch to Connect and click `to`. `tap` uses touch input. */
export async function connectNodes(page: Page, from: string, to: string, tap = false): Promise<void> {
  const press = (l: Locator): Promise<void> => (tap ? l.tap() : l.click());
  await press(nodeGroup(page, from));
  await press(mapTool(page, 'Connect'));
  await page.locator('.flow-view [data-flow-canvas][data-connecting="true"]').waitFor();
  await press(nodeGroup(page, to));
  await edgeGroup(page, `${from}>${to}`).waitFor();
  await page.locator('.flow-view [data-flow-canvas]:not([data-connecting="true"])').first().waitFor();
}

/** Click an edge where it is drawn, set its label in the edge panel and save it. */
export async function labelEdge(page: Page, key: string, label: string): Promise<void> {
  await edgeGroup(page, key).locator('[data-part="edge-handle"]').click();
  const input = page.getByRole('textbox', { name: 'Link label' });
  await input.waitFor();
  await input.fill(label);
  await page.getByRole('button', { name: 'Save label', exact: true }).click();
  await input.waitFor({ state: 'detached' });
}

/** The text of the flow block's live region. */
export const statusText = async (page: Page): Promise<string> => norm((await flowStatus(page).textContent()) ?? '');

/** Wait until the focused element is inside the element matching `selector`. */
export async function waitForFocusIn(page: Page, selector: string): Promise<void> {
  await page.waitForFunction((sel) => document.activeElement?.closest(sel) != null, selector);
}

/** Focus is inside the Process map toolbar (where a closed layer hands focus back). */
export const TOOLBAR_SELECTOR = '[role="toolbar"][aria-label="Process map"]';

// ---------------------------------------------------------------------------------------------
// AI review
// ---------------------------------------------------------------------------------------------

export async function askChange(page: Page, instruction: string): Promise<void> {
  await mapInstruction(page).fill(instruction);
  await processToolbar(page).getByRole('button', { name: 'Change map', exact: true }).click();
}

export type ReviewState = 'running' | 'ready' | 'failed' | 'stale';

export async function waitReview(page: Page, state: ReviewState, timeout = 20_000): Promise<void> {
  await page.locator(`.flow-view [data-review="${state}"]`).waitFor({ timeout });
}

export async function waitReviewGone(page: Page): Promise<void> {
  await page.locator('.flow-view [data-review]').waitFor({ state: 'detached' });
  await page.locator('.flow-view[data-flow-state="view"]').waitFor();
}

/** Show the Original (or Proposed) map by clicking the toggle. Works for one flipping button or two. */
export async function clickView(page: Page, view: 'Original' | 'Proposed'): Promise<void> {
  // One flipping toggle: it is named for the view it will show, so it is absent when that view is on screen.
  const button = reviewRegion(page).getByRole('button', { name: view, exact: true });
  if ((await button.count()) === 0) return;
  await button.click();
}

/** What the review is drawing right now: node ids in DOM order. */
export const shownNodeIds = (page: Page): Promise<string[]> => nodeIds(page);

// ---------------------------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------------------------

export interface RunningAnimation {
  target: string;
  name: string;
  kind: string;
}

/**
 * Animations currently running in the page, minus the save badge's own pulse (it is the app's
 * save indicator, not part of the flow editor, and is idle once the doc is saved).
 */
export function runningAnimations(page: Page): Promise<RunningAnimation[]> {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === 'running')
      .flatMap((a) => {
        const target = (a.effect as KeyframeEffect | null)?.target ?? null;
        if (target instanceof Element && target.closest('[data-status]')) return [];
        const el = target instanceof Element ? target : null;
        const label = el ? `${el.tagName.toLowerCase()}${el.getAttribute('data-node') ? `[data-node=${el.getAttribute('data-node')}]` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/)[0]}` : ''}` : 'unknown';
        const named = a as Animation & { animationName?: string; transitionProperty?: string };
        return [{ target: label, name: named.animationName ?? named.transitionProperty ?? (a.id || 'web-animation'), kind: a.constructor.name }];
      }),
  );
}

/** Finish every finishable animation (infinite ones refuse and are left alone). */
export function finishAnimations(page: Page): Promise<void> {
  return page.evaluate(() => {
    for (const a of document.getAnimations()) {
      try {
        a.finish();
      } catch {
        /* infinite animations cannot finish */
      }
    }
  });
}

export interface HalfwayStill {
  paused: number;
  durationMs: number;
  opacities: number[];
}

/**
 * Wait (on requestAnimationFrame, bounded) until an entrance is running inside the flow block,
 * then pause every such animation at half of its own time. Null when none showed up.
 */
export function pauseEntranceHalfway(page: Page): Promise<HalfwayStill | null> {
  return page.evaluate(async () => {
    const inFlow = (): Animation[] =>
      document.getAnimations().filter((a) => {
        const target = (a.effect as KeyframeEffect | null)?.target;
        return a.playState === 'running' && target instanceof Element && target.closest('.flow-view') !== null;
      });
    const deadline = performance.now() + 2500;
    while (performance.now() < deadline) {
      const found = inFlow();
      if (found.length > 0) {
        const opacities: number[] = [];
        let durationMs = 0;
        for (const a of found) {
          const timing = a.effect?.getComputedTiming();
          const duration = Number(timing?.duration ?? 0);
          durationMs = Math.max(durationMs, duration);
          a.pause();
          a.currentTime = Number(timing?.delay ?? 0) + duration / 2;
          const target = (a.effect as KeyframeEffect).target;
          if (target instanceof Element) opacities.push(Number(getComputedStyle(target).opacity));
        }
        return { paused: found.length, durationMs, opacities };
      }
      await new Promise((r) => requestAnimationFrame(r));
    }
    return null;
  });
}

export async function stillTo(page: Page, name: string): Promise<string> {
  mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, name);
  await page.screenshot({ path: file });
  return file;
}

/** Opacity of every node that is entering (`data-enter`), as numbers. */
export function enteringOpacities(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('.flow-view g[data-node][data-enter]')).map((n) => Number(getComputedStyle(n).opacity)),
  );
}

// ---------------------------------------------------------------------------------------------
// Parity snapshot (the same fixture under both motion preferences must give the same thing)
// ---------------------------------------------------------------------------------------------

export interface Snapshot {
  /** `d` of every path drawn in the flow block, in DOM order. */
  paths: string[];
  /** `transform` of every node group by id. */
  transforms: Record<string, string>;
  /** Visible text of every svg `text` element, in DOM order. */
  texts: string[];
  nodes: number;
  edges: number;
  /** The accessibility tree of the flow block (roles and names). */
  aria: string;
  /** Flow block sources as the editor holds them. */
  sources: string[];
  undo: number;
}

export async function snapshot(page: Page): Promise<Snapshot> {
  const dom = await page.evaluate(() => {
    const root = document.querySelector('.flow-view');
    if (!root) throw new Error('no flow block');
    const hit = Array.from(root.querySelectorAll('[data-part="hit"] g[data-node]'));
    const nodes = hit.length > 0 ? hit : Array.from(root.querySelectorAll('g[data-node]'));
    return {
      paths: Array.from(root.querySelectorAll('svg path')).map((p) => p.getAttribute('d') ?? ''),
      transforms: Object.fromEntries(nodes.map((g) => [g.getAttribute('data-node') ?? '', g.getAttribute('transform') ?? ''])),
      texts: Array.from(root.querySelectorAll('svg text')).map((t) => (t.textContent ?? '').trim()),
      nodes: nodes.length,
      edges: root.querySelectorAll('svg[data-flow-canvas] g[data-edge], [data-review] g[data-edge]').length,
    };
  });
  return {
    ...dom,
    aria: await flowView(page).ariaSnapshot(),
    sources: await flowSources(page),
    undo: await undoDepth(page),
  };
}

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------

export interface OverflowReport {
  scrollWidth: number;
  innerWidth: number;
  /** Up to three elements that stick out past the right edge, for the failure message. */
  offenders: string[];
}

export function overflowReport(page: Page): Promise<OverflowReport> {
  return page.evaluate(() => {
    const width = window.innerWidth;
    const offenders = Array.from(document.body.querySelectorAll('*'))
      .filter((el) => el.getBoundingClientRect().right > width + 1)
      .slice(0, 3)
      .map((el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.split(/\s+/)[0]}` : ''}`);
    return { scrollWidth: document.documentElement.scrollWidth, innerWidth: width, offenders };
  });
}

export interface NodeVisibility {
  inViewport: boolean;
  /** `elementFromPoint` at the node's centre is the node or something inside it. */
  uncovered: boolean;
  box: { left: number; top: number; right: number; bottom: number };
  hit: string;
}

export function nodeVisibility(page: Page, id: string): Promise<NodeVisibility> {
  return page.evaluate((wanted) => {
    const layer = Array.from(document.querySelectorAll('.flow-view [data-part="hit"] g[data-node]'));
    const all = layer.length > 0 ? layer : Array.from(document.querySelectorAll('.flow-view g[data-node]'));
    const node = all.find((g) => g.getAttribute('data-node') === wanted);
    if (!node) throw new Error(`no node ${wanted}`);
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      inViewport: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
      uncovered: hit !== null && node.contains(hit),
      box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      hit: hit ? `${hit.tagName.toLowerCase()}${hit.className && typeof hit.className === 'string' ? `.${hit.className.split(/\s+/)[0]}` : ''}` : 'nothing',
    };
  }, id);
}

/** Does `selector`'s first match sit fully between the left and right edge of the window? */
export function insideWindowWidth(page: Page, selector: string): Promise<{ ok: boolean; left: number; right: number; width: number }> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`nothing matches ${sel}`);
    const r = el.getBoundingClientRect();
    return { ok: r.left >= -0.5 && r.right <= window.innerWidth + 0.5, left: r.left, right: r.right, width: window.innerWidth };
  }, selector);
}
