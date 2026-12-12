import { createCanvas } from '@napi-rs/canvas';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect } from 'vitest';

type Matrix = [number, number, number, number, number, number];
const PT_PER_MM = 72 / 25.4;

/** A box on the page in mm from the top-left corner. */
export interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Figure extends Rect {
  width: number;
  height: number;
  page: number;
  /** The part of the painted box inside the clip path in effect when it was painted. */
  visible: Rect;
}

/** One extracted text run, positioned by its baseline and font size (mm). */
export interface TextRun {
  str: string;
  baseline: number;
  size: number;
}

export interface Page {
  number: number;
  /** Body text only: the footer in the bottom margin is in `footer`. */
  text: string;
  runs: TextRun[];
  figures: Figure[];
  /** Text drawn in the bottom page margin (the "Page X of Y" line). */
  footer?: string;
}

/** A4 is 297 mm tall and the bottom margin is 20 mm: a baseline below this is margin text. */
const BODY_BOTTOM_MM = 278;

/** PDF bookmarks as `depth:title` lines, in document order. */
export async function pdfOutline(bytes: Buffer): Promise<string[]> {
  const task = getDocument({ data: Uint8Array.from(bytes), isOffscreenCanvasSupported: false });
  try {
    const doc = await task.promise;
    const out: string[] = [];
    const walk = (items: { title: string; items: unknown[] }[] | null, depth: number) => {
      for (const item of items ?? []) {
        out.push(`${depth}:${item.title}`);
        walk(item.items as typeof items, depth + 1);
      }
    };
    walk(await doc.getOutline(), 0);
    return out;
  } finally {
    await task.destroy();
  }
}

/** A footer with its page numbers cut off: "snapdoc · Title · r3 · abc1234 · 12 Dec 2026 — Page 2 of 5" gives the part before "Page". */
export function footerLead(page: Page): string {
  const footer = (page.footer ?? '').replace(/\s+/g, ' ').trim();
  return footer.replace(/\s*Page \d+ of \d+$/, '').replace(/\s+—$/, '');
}

/**
 * Every page carries "Page N of TOTAL" in its footer, after the export metadata when the render had
 * any (Paper: "<brand> · <title> · <revision> · <date> — Page N of TOTAL"). With `lead`, that text is
 * exactly the metadata line.
 */
export function checkPageFooters(pages: Page[], lead?: string): void {
  const tail = (p: Page) => `Page ${p.number} of ${pages.length}`;
  const footers = pages.map((p) => p.footer?.replace(/\s+/g, ' ').trim());
  if (lead === undefined) {
    footers.forEach((footer, index) => {
      const expected = tail(pages[index]!);
      expect(footer === expected || footer?.endsWith(` — ${expected}`), `footer of page ${index + 1}: ${footer}`).toBe(true);
    });
  } else {
    expect(footers).toEqual(pages.map((p) => `${lead} — ${tail(p)}`));
  }
}

// The PDF transform operator prepends the supplied matrix to the current transform.
function multiply([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix {
  return [a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l];
}

/** Bounding box, in PDF page space, of a user-space rectangle under a transform. */
function bounds([a, b, c, d, e, f]: Matrix, [x0, y0, x1, y1]: number[]): [number, number, number, number] {
  const points = [[x0!, y0!], [x1!, y0!], [x0!, y1!], [x1!, y1!]].map(([x, y]) => [a * x! + c * y! + e, b * x! + d * y! + f]);
  const xs = points.map(([x]) => x!);
  const ys = points.map(([, y]) => y!);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function intersect(a: number[], b: number[]): [number, number, number, number] {
  const box: [number, number, number, number] =
    [Math.max(a[0]!, b[0]!), Math.max(a[1]!, b[1]!), Math.min(a[2]!, b[2]!), Math.min(a[3]!, b[3]!)];
  // An empty intersection collapses to a zero-size box so every later check sees "clipped".
  if (box[2] < box[0]) box[2] = box[0];
  if (box[3] < box[1]) box[3] = box[1];
  return box;
}

export async function inspectPdf(bytes: Buffer, rasterFirstPage = false): Promise<Page[]> {
  const task = getDocument({ data: Uint8Array.from(bytes), isOffscreenCanvasSupported: false });
  try {
    const doc = await task.promise;
    const pages: Page[] = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const toRect = ([x0, y0, x1, y1]: number[]): Rect => ({
        left: x0! / PT_PER_MM,
        right: x1! / PT_PER_MM,
        top: (viewport.height - y1!) / PT_PER_MM,
        bottom: (viewport.height - y0!) / PT_PER_MM,
      });
      const all = (await page.getTextContent()).items;
      const inMargin = (item: (typeof all)[number]) => 'str' in item && (viewport.height - item.transform[5]) / PT_PER_MM > BODY_BOTTOM_MM;
      const content = { items: all.filter((item) => !inMargin(item)) };
      const footer = all.filter(inMargin).map((item) => 'str' in item ? item.str : '').join('');
      const text = content.items.map((item) => 'str' in item ? item.str : '').join('');
      const runs = content.items.flatMap((item): TextRun[] => 'str' in item && item.str.trim()
        ? [{ str: item.str, baseline: (viewport.height - item.transform[5]) / PT_PER_MM, size: item.height / PT_PER_MM }]
        : []);
      const { fnArray, argsArray } = await page.getOperatorList();
      const figures: Figure[] = [];
      let ctm: Matrix = [1, 0, 0, 1, 0, 0];
      // Clip rectangles in page space. Non-rectangular paths count as their bounding box.
      let clip = [-Infinity, -Infinity, Infinity, Infinity];
      let clipNext = false;
      const stack: { ctm: Matrix; clip: number[] }[] = [];
      for (const [index, op] of fnArray.entries()) {
        const args = argsArray[index];
        if (op === OPS.save) stack.push({ ctm, clip });
        else if (op === OPS.restore) ({ ctm, clip } = stack.pop() ?? { ctm, clip });
        else if (op === OPS.transform) ctm = multiply(args as Matrix, ctm);
        else if (op === OPS.clip || op === OPS.eoClip) clipNext = true;
        else if (op === OPS.constructPath) {
          // pdfjs emits W / W* before the path it applies to; args[2] is the path's user-space min/max.
          if (clipNext) clip = intersect(clip, bounds(ctm, Array.from(args[2] as ArrayLike<number>)));
          clipNext = false;
        } else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) {
          const painted = bounds(ctm, [0, 0, 1, 1]);
          const image = op === OPS.paintImageXObject
            ? await new Promise<{ width: number; height: number }>((resolve) => page.objs.get(args[0], resolve))
            : args[0] as { width: number; height: number };
          figures.push({
            width: image.width,
            height: image.height,
            ...toRect(painted),
            visible: toRect(intersect(painted, clip)),
            page: number,
          });
        }
      }
      if (rasterFirstPage && number === 1) {
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const ctx = canvas.getContext('2d');
        await page.render({ viewport, canvas: null, canvasContext: ctx as unknown as CanvasRenderingContext2D }).promise;
        expect(ctx.getImageData(60, 45, 470, 740).data.some((channel) => channel < 240)).toBe(true);
      }
      pages.push({ number, text, runs, figures, footer });
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

export function checkFigures(pages: Page[], expected: { width: number; height: number }[]): Figure[] {
  const figures = pages.flatMap((page) => page.figures);
  expect(figures.map(({ width, height }) => ({ width, height }))).toEqual(expected);
  for (const figure of figures) {
    const height = figure.bottom - figure.top;
    const width = figure.right - figure.left;
    const { visible } = figure;
    const clipped = Math.max(visible.left - figure.left, figure.right - visible.right,
      visible.top - figure.top, figure.bottom - visible.bottom);
    // Chromium snaps a full-width image to device pixels: it can overrun the page clip by
    // ~0.06 mm (a quarter CSS pixel). Anything beyond 0.1 mm is a real crop.
    expect(clipped, `clipped figure on page ${figure.page}: ${JSON.stringify(figure)}`).toBeLessThan(0.1);
    expect(figure.left).toBeGreaterThanOrEqual(15.7);
    expect(figure.right).toBeLessThanOrEqual(194.3);
    expect(figure.top).toBeGreaterThanOrEqual(17.7);
    expect(figure.bottom).toBeLessThanOrEqual(277.3);
    expect(height).toBeGreaterThan(0);
    expect(height).toBeLessThanOrEqual(230.3);
    expect(Math.abs(width - height * figure.width / figure.height)).toBeLessThan(0.3);
  }
  return figures;
}

/** The single run containing `needle` (it must occur once in the document). */
function runWith(pages: Page[], needle: string): TextRun & { page: number } {
  const found = pages.flatMap((page) => page.runs.filter((run) => run.str.includes(needle)).map((run) => ({ ...run, page: page.number })));
  expect(found, `text run containing ${needle}`).toHaveLength(1);
  return found[0]!;
}

/**
 * A figure's caption must sit inside the figure's layout box: the block after it starts
 * below the caption's last line (its top, baseline minus font size, is under the caption's
 * descender), unless it starts on a later page.
 */
export function checkCaptionClearance(pages: Page[], captionEnd: string, nextStart: string): void {
  const caption = runWith(pages, captionEnd);
  const next = runWith(pages, nextStart);
  if (next.page !== caption.page) {
    expect(next.page, 'next block page').toBeGreaterThan(caption.page);
    return;
  }
  const captionBottom = caption.baseline + caption.size * 0.25;
  const nextTop = next.baseline - next.size;
  expect(nextTop, `"${nextStart}" overlaps the caption ending "${captionEnd}"`).toBeGreaterThanOrEqual(captionBottom);
}

interface MarkdownNode {
  type: string;
  children?: MarkdownNode[];
  value?: string;
}

const compact = (text: string) => text.normalize('NFKC').replace(/\s/g, '');

function plain(node: MarkdownNode): string {
  return node.value ?? (node.children ?? []).map(plain).join('');
}

const CONTAINERS = new Set(['list', 'listItem', 'blockquote']);

/** Leaf blocks in reading order: a heading inside a list or blockquote is a block like any other. */
function* blocks(nodes: MarkdownNode[]): Generator<MarkdownNode> {
  for (const node of nodes) {
    if (CONTAINERS.has(node.type)) yield* blocks(node.children ?? []);
    else yield node;
  }
}

/** Match source blocks in reading order and compare each heading's page to that of its next block. */
export function checkTextAndPagination(root: MarkdownNode, pages: Page[], figures: Figure[]): void {
  const pageText = pages.map(({ text }) => compact(text));
  const ends = pageText.map((_, index) => pageText.slice(0, index + 1).join('').length);
  const text = pageText.join('');
  let cursor = 0;
  let image = 0;

  function locate(needle: string, start: number): number {
    const index = text.indexOf(needle, start);
    expect(index, `missing extracted text: ${needle}`).toBeGreaterThanOrEqual(0);
    return index;
  }

  let heading: { name: string; page: number } | undefined;
  let figure: Figure | undefined;
  for (const node of blocks(root.children ?? [])) {
    if (['definition', 'thematicBreak', 'footnoteDefinition'].includes(node.type)) continue;
    const standaloneImage = node.type === 'paragraph' && node.children?.length === 1 &&
      ['image', 'imageReference'].includes(node.children[0]!.type);
    let page: number;
    if (standaloneImage) {
      figure = figures[image++]!;
      expect(figure, 'missing image placement').toBeDefined();
      page = figure.page;
    } else if (node.type === 'code' && (node as { lang?: string | null }).lang === 'snapdoc-flow') {
      // A process map prints as a vector diagram, not as its JSON: its node labels are the text.
      const labels = (JSON.parse(node.value ?? '{}') as { nodes?: { label: string }[] }).nodes?.map((n) => compact(n.label)).filter(Boolean) ?? [];
      if (labels.length === 0) continue;
      const indexes = labels.map((label) => locate(label, cursor));
      page = ends.findIndex((end) => Math.min(...indexes) < end) + 1;
      cursor = Math.min(...indexes);
      figure = undefined;
    } else {
      const value = compact(plain(node));
      if (!value) continue;
      const anchor = node.type === 'heading' ? value : value.slice(0, 20);
      const index = locate(anchor, cursor);
      page = ends.findIndex((end) => index < end) + 1;
      if (figure && node.type === 'paragraph' && node.children?.length === 1 && node.children[0]?.type === 'emphasis') {
        expect(page, 'caption page').toBe(figure.page);
      }
      figure = undefined;
      if (node.type === 'code') {
        for (const line of (node.value ?? '').split('\n').map(compact).filter(Boolean)) {
          cursor = locate(line, cursor) + line.length;
        }
      } else if (node.type === 'heading') {
        cursor = index + anchor.length;
      } else {
        // Find the full block when possible. A list or table may contain numbering or repeated headers.
        cursor = index;
      }
    }
    if (heading) expect(page, `orphan heading: ${heading.name}`).toBe(heading.page);
    heading = node.type === 'heading' ? { name: plain(node), page } : undefined;
  }
}

/** Read Chromium's image stream dictionaries and retain the original encoded bytes. */
export function embeddedImages(pdf: Buffer) {
  const source = pdf.toString('latin1');
  const streams = /^\d+ 0 obj\r?\n(<<(?:(?!\bendobj\b)[\s\S])*?>>)\s*stream\r?\n/gm;
  return [...source.matchAll(streams)].flatMap((match) => {
    const dictionary = match[1]!;
    if (!/\/Subtype\s*\/Image\b/.test(dictionary)) return [];
    const number = (key: string) => Number(dictionary.match(new RegExp(`/${key}\\s+(\\d+)`))?.[1]);
    const start = match.index + match[0].length;
    return [{
      width: number('Width'),
      height: number('Height'),
      filter: dictionary.match(/\/Filter\s*\/(\w+)/)?.[1],
      bytes: pdf.subarray(start, start + number('Length')),
    }];
  });
}
