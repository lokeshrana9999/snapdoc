import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { minMosaicBlock, SOLID_FILL } from '@snapdoc/annotate';
import { ImageInfoSchema } from '@snapdoc/contracts';
import { parseMarkdown } from '@snapdoc/markdown';
import { referencedPrintImages } from '@snapdoc/markdown/print';
import { DOC1, DOC2, DOC3, makeEnv, sampleImage, sha, type TestEnv } from '../helpers.js';
import { checkFigures, checkPageFooters, checkTextAndPagination, embeddedImages, inspectPdf, pdfOutline } from './check.js';

const OUT = new URL('../out/', import.meta.url);
let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
  await mkdir(OUT, { recursive: true });
});
afterAll(async () => { await env?.close(); });

async function download(id: string): Promise<Buffer> {
  const reply = await env.app.inject(`/api/docs/${id}/export.pdf`);
  expect(reply.statusCode, reply.headers['content-type'] === 'application/json' ? reply.body : undefined).toBe(200);
  expect(reply.headers['content-type']).toBe('application/pdf');
  expect(reply.headers['content-disposition']).toBe(`attachment; filename="${id}.pdf"`);
  expect(reply.headers['content-length']).toBe(String(reply.rawPayload.length));
  return reply.rawPayload;
}

async function images(id: string) {
  return ImageInfoSchema.array().parse((await env.app.inject(`/api/docs/${id}/images`)).json());
}

async function verify(id: string, bytes: Buffer, resize?: { name: string; width: number; height: number }) {
  const markdown = await readFile(env.docFile(id), 'utf8');
  const originals = await images(id);
  const expected = referencedPrintImages(markdown).map((name) => {
    const { width, height } = name === resize?.name ? resize : originals.find((info) => info.name === name)!;
    return { width, height };
  });
  const pages = await inspectPdf(bytes, true);
  expect(pages[0]?.text.trim()).toBeTruthy();
  const figures = checkFigures(pages, expected);
  checkTextAndPagination(parseMarkdown(markdown), pages, figures);
  checkPageFooters(pages);
  // Bookmarks: one per heading, nested by level, titled with the heading's text.
  const outline = await pdfOutline(bytes);
  const headings = [...markdown.matchAll(/^(#{1,6}) +(.+?) *$/gm)].map((m) => m[2]!.replace(/[*_`]/g, ''));
  expect(outline.map((line) => line.replace(/^\d+:/, ''))).toEqual(headings);
  expect(outline[0]).toMatch(/^0:/);
  return pages.length;
}

it.each([DOC1, DOC2, DOC3])('verifies the sample %s through the export route', async (id) => {
  const pdf = await download(id);
  const pageCount = await verify(id, pdf);
  if (id === DOC2) {
    const images = embeddedImages(pdf);
    expect(images.some(({ width, height }) => width === 3840 && height === 2160)).toBe(true);
    const jpeg = images.find((image) => image.filter === 'DCTDecode');
    expect(jpeg?.bytes.equals(sampleImage(id, 'incident-alert-timeline.jpg'))).toBe(true);
  }
  if (id === DOC3) {
    expect(embeddedImages(pdf).some(({ width, height }) => width === 1920 && height === 3740)).toBe(true);
  }
  if (id === DOC2) expect(sha(await download(id))).toBe(sha(pdf));
  await env.reboot();
  expect(sha(await download(id))).toBe(sha(pdf));
  await writeFile(new URL(`${id}.pdf`, OUT), pdf);
  console.info(`${id}.pdf — ${pageCount} pages`);
});

it('flattens the cropped billing screenshot and keeps at most one RGB color per mosaic cell', async () => {
  const name = 'billing-redaction-screen.png';
  const { width, height, sha256 } = (await images(DOC3)).find((image) => image.name === name)!;
  const crop = { x: 100, y: 80, w: 1040, h: 700 };
  const box = { x: 220, y: 200, w: 600, h: 360 };
  const block = Math.max(60, minMosaicBlock(width, height));
  const saved = await env.app.inject({
    method: 'PUT',
    url: `/api/docs/${DOC3}/edits/${name}`,
    payload: {
      schema: 1, source: { width, height, sha256 }, crop,
      items: [{ id: 'billing-mosaic', type: 'blur', box, mode: 'mosaic', block }],
    },
  });
  expect(saved.statusCode, saved.body).toBe(200);
  const pdf = await download(DOC3);
  await verify(DOC3, pdf, { name, width: crop.w, height: crop.h });
  const streams = embeddedImages(pdf);
  expect(streams.some((image) => image.width === width && image.height === height)).toBe(false);
  const edited = streams.find((image) => image.width === crop.w && image.height === crop.h)!;
  expect(edited?.filter).toBe('FlateDecode');
  const rgb = inflateSync(edited.bytes);
  expect(rgb).toHaveLength(crop.w * crop.h * 3);
  const colors = new Set<number>();
  for (let y = box.y - crop.y; y < box.y - crop.y + box.h; y++) {
    for (let x = box.x - crop.x; x < box.x - crop.x + box.w; x++) {
      colors.add(rgb.readUIntBE((y * crop.w + x) * 3, 3));
    }
  }
  const cells = (box.w / block) * (box.h / block);
  expect(colors.size).toBeLessThanOrEqual(cells);

  const source = await loadImage(sampleImage(DOC3, name));
  const ctx = createCanvas(box.w, box.h).getContext('2d');
  ctx.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  const original = Buffer.from(ctx.getImageData(0, 0, box.w, box.h).data);
  const sourceColors = new Set<number>();
  for (let offset = 0; offset < original.length; offset += 4) sourceColors.add(original.readUIntBE(offset, 3));
  expect(sourceColors.size).toBeGreaterThan(cells);
  await env.reboot();
  expect(sha(await download(DOC3))).toBe(sha(pdf));
});

it('exports a malformed blur that still has a usable box as a solid box', async () => {
  const name = 'billing-redaction-screen.png';
  const { width, height, sha256 } = (await images(DOC3)).find((image) => image.name === name)!;
  const box = { x: 220, y: 200, w: 600, h: 360 };
  const saved = await env.app.inject({
    method: 'PUT',
    url: `/api/docs/${DOC3}/edits/${name}`,
    payload: { schema: 1, source: { width, height, sha256 }, crop: null, items: [{ id: 'newer-blur', type: 'blur', box, mode: 'swirl' }] },
  });
  expect(saved.statusCode, saved.body).toBe(200);
  const pdf = await download(DOC3);
  await verify(DOC3, pdf);
  const edited = embeddedImages(pdf).filter((image) => image.width === width && image.height === height);
  expect(edited).toHaveLength(1);
  expect(edited[0]!.filter).toBe('FlateDecode');
  const rgb = inflateSync(edited[0]!.bytes);
  expect(rgb).toHaveLength(width * height * 3);
  const colors = new Set<number>();
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) colors.add(rgb.readUIntBE((y * width + x) * 3, 3));
  }
  expect([...colors]).toEqual([parseInt(SOLID_FILL.slice(1).replace(/./g, '$&$&'), 16)]);
});
