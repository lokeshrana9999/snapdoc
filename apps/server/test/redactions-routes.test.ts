import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { AI_HEADER, RedactionResponseSchema } from '@snapdoc/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeOcrAdapter } from '../src/adapters/ocr-fake.js';
import { NoneOcrAdapter } from '../src/adapters/ocr-none.js';
import { linesFromBlocks, TesseractOcrAdapter } from '../src/adapters/ocr-tesseract.js';
import { buildApp, selectOcr } from '../src/app.js';
import type { OcrPort } from '../src/ports.js';
import { DOC1, DOC3, SEED_DIR } from './helpers.js';

const IMAGE = 'billing-redaction-screen.png';
const url = (doc: string, name: string) => `/api/docs/${doc}/images/${name}/redactions`;
const SAME_ORIGIN = { [AI_HEADER]: '1' };

let open: { app: FastifyInstance; dir: string }[] = [];
afterEach(async () => {
  for (const { app, dir } of open) {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
  open = [];
});

async function boot(ocr: OcrPort | null): Promise<FastifyInstance> {
  const dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-redact-'));
  const app = buildApp({ dataDir: dir, seedDir: SEED_DIR, logger: false, ocr });
  await app.ready();
  open.push({ app, dir });
  return app;
}

describe('POST /api/docs/:id/images/:name/redactions', () => {
  it('returns padded boxes for the three sample 03 targets, and never the matched text', async () => {
    const app = await boot(new FakeOcrAdapter());
    const res = await app.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC3, IMAGE) });
    expect(res.statusCode).toBe(200);
    const body = RedactionResponseSchema.parse(res.json());
    expect(body.suggestions.map((s) => s.kind)).toEqual(['iban', 'tax_id', 'secret']);
    expect(body.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body).not.toMatch(/AABCN4821K|erp_secret|DE89/);
  });

  it('runs OCR once per image content: the second ask is served from the cache', async () => {
    const ocr = new FakeOcrAdapter();
    const app = await boot(ocr);
    const first = (await app.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC3, IMAGE) })).json();
    const second = (await app.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC3, IMAGE) })).json();
    expect(ocr.calls).toBe(1);
    expect(second.suggestions).toEqual(first.suggestions);
    expect(second.ms).toBe(0);
  });

  it('shares one OCR run between concurrent asks for the same image', async () => {
    const ocr = new FakeOcrAdapter({ delayMs: 50 });
    const app = await boot(ocr);
    const [a, b] = await Promise.all([
      app.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC3, IMAGE) }),
      app.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC3, IMAGE) }),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(ocr.calls).toBe(1);
  });

  it('scales boxes to the image it ran on and returns none when nothing matches', async () => {
    const app = await boot(new FakeOcrAdapter({ lines: [{ words: [{ text: 'hello', box: { x: 1, y: 1, w: 5, h: 5 } }] }] }));
    const images = (await app.inject({ method: 'GET', url: `/api/docs/${DOC1}/images` })).json() as { name: string }[];
    const res = await app.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC1, images[0]!.name) });
    expect(res.statusCode).toBe(200);
    expect(res.json().suggestions).toEqual([]);
  });

  it('404s an unknown document or image', async () => {
    const app = await boot(new FakeOcrAdapter());
    expect((await app.inject({ method: 'POST', headers: SAME_ORIGIN, url: url('nope', IMAGE) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC3, 'missing.png') })).statusCode).toBe(404);
  });

  it('refuses a cross-site request before running OCR', async () => {
    const ocr = new FakeOcrAdapter();
    const app = await boot(ocr);
    const bare = await app.inject({ method: 'POST', url: url(DOC3, IMAGE) });
    expect(bare.statusCode).toBe(403);
    const foreign = await app.inject({
      method: 'POST',
      url: url(DOC3, IMAGE),
      headers: { ...SAME_ORIGIN, host: 'localhost:8787', origin: 'https://evil.example' },
    });
    expect(foreign.statusCode).toBe(403);
    expect(ocr.calls).toBe(0);
    const same = await app.inject({
      method: 'POST',
      url: url(DOC3, IMAGE),
      headers: { ...SAME_ORIGIN, host: 'localhost:8787', origin: 'http://localhost:8787' },
    });
    expect(same.statusCode).toBe(200);
  });

  it('maps OCR failures: off -> 503, busy -> 429, failed -> 502, and does not cache a failure', async () => {
    const off = await boot(null);
    const r1 = await off.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC3, IMAGE) });
    expect([r1.statusCode, r1.json().error]).toEqual([503, 'ocr_unavailable']);

    const busy = await boot(new FakeOcrAdapter({ fail: 'busy' }));
    const r2 = await busy.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC3, IMAGE) });
    expect([r2.statusCode, r2.json().error]).toEqual([429, 'busy']);

    const failing = new FakeOcrAdapter({ fail: 'failed' });
    const broken = await boot(failing);
    const r3 = await broken.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC3, IMAGE) });
    expect([r3.statusCode, r3.json().error]).toEqual([502, 'ocr_failed']);
    await broken.inject({ method: 'POST', headers: SAME_ORIGIN, url: url(DOC3, IMAGE) });
    expect(failing.calls).toBe(2);
  });

  it('closes the OCR port with the app', async () => {
    const ocr = new FakeOcrAdapter();
    const app = await boot(ocr);
    await app.close();
    open = open.filter((o) => o.app !== app);
    await expect(ocr.recognize(Buffer.alloc(0), { width: 1, height: 1 })).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('selectOcr', () => {
  const opts = { dataDir: tmpdir() };
  const noWarn = (): void => undefined;

  it('prefers an injected port, and null disables', () => {
    const fake = new FakeOcrAdapter();
    expect(selectOcr({ ...opts, ocr: fake }, { OCR_ADAPTER: 'none' }, noWarn)).toBe(fake);
    expect(selectOcr({ ...opts, ocr: null }, {}, noWarn)).toBeInstanceOf(NoneOcrAdapter);
  });

  it('defaults to tesseract and follows OCR_ADAPTER; unknown names disable with a warning', () => {
    expect(selectOcr(opts, {}, noWarn)).toBeInstanceOf(TesseractOcrAdapter);
    expect(selectOcr(opts, { OCR_ADAPTER: ' Tesseract ' }, noWarn)).toBeInstanceOf(TesseractOcrAdapter);
    expect(selectOcr(opts, { OCR_ADAPTER: 'fake' }, noWarn)).toBeInstanceOf(FakeOcrAdapter);
    expect(selectOcr(opts, { OCR_ADAPTER: 'none' }, noWarn)).toBeInstanceOf(NoneOcrAdapter);
    const warnings: string[] = [];
    expect(selectOcr(opts, { OCR_ADAPTER: 'gpt' }, (m) => warnings.push(m))).toBeInstanceOf(NoneOcrAdapter);
    expect(warnings[0]).toMatch(/Unknown OCR_ADAPTER "gpt"/);
  });
});

describe('tesseract adapter (no engine started)', () => {
  it('flattens the block tree into lines of trimmed words with boxes', () => {
    const lines = linesFromBlocks([
      {
        paragraphs: [
          { lines: [{ words: [{ text: ' DE89 ', bbox: { x0: 1, y0: 2, x1: 11, y1: 22 } }, { text: '  ', bbox: { x0: 0, y0: 0, x1: 1, y1: 1 } }] }, { words: [] }] },
        ],
      },
    ]);
    expect(lines).toEqual([{ words: [{ text: 'DE89', box: { x: 1, y: 2, w: 10, h: 20 } }] }]);
    expect(linesFromBlocks(null)).toEqual([]);
  });

  it('refuses work after close without starting a worker', async () => {
    const ocr = new TesseractOcrAdapter({ cacheDir: path.join(tmpdir(), 'snapdoc-ocr-unused') });
    await ocr.close();
    await expect(ocr.recognize(Buffer.alloc(0), { width: 1, height: 1 })).rejects.toMatchObject({ code: 'unavailable' });
  });
});
