/**
 * Phase 7.5d Privacy: the extended local detection, and the two privacy fixtures (a 4K log and a
 * tall checkout page) run through the real route with a fake OCR that returns their words.
 * Detection returns boxes and kinds only; the recognised text never reaches the response.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { AI_HEADER, ImageInfoSchema, MAX_IMAGE_BYTES, RedactionResponseSchema, type Box } from '@snapdoc/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeOcrAdapter } from '../src/adapters/ocr-fake.js';
import { buildApp } from '../src/app.js';
import { MAX_IMAGE_PIXELS } from '../src/image-format.js';
import type { OcrLine } from '../src/ports.js';
import { findInLine, suggestFromOcr, verhoeff } from '../src/services/redact/patterns.js';
import { CHECKOUT_SIZE, LOG_SIZE, renderCheckoutPage, renderLogScreenshot, type PrivacyFixture } from './fixtures/privacy/generate.js';
import { DOC3, SEED_DIR } from './helpers.js';

/** One OCR line from words laid out left to right, 10 px per character plus a 6 px gap. */
function line(text: string, y = 100): OcrLine {
  let x = 10;
  return {
    words: text.split(' ').map((word) => {
      const box = { x, y, w: word.length * 10, h: 20 };
      x += word.length * 10 + 6;
      return { text: word, box };
    }),
  };
}
const kinds = (text: string) => findInLine(line(text)).map((f) => f.kind);

describe('extended patterns', () => {
  it('verhoeff accepts a valid Aadhaar number and rejects a changed digit', () => {
    expect(verhoeff('284395176046')).toBe(true);
    expect(verhoeff('284395176047')).toBe(false);
    expect(verhoeff('2843x5176046')).toBe(false);
  });

  it('finds credentials in URLs, bearer tokens and assignments', () => {
    expect(kinds('retry postgres://billing_app:Zx9qL2vN7mT4@db-prod.internal:5432/billing now')).toEqual(['secret']);
    expect(kinds('Authorization: Bearer abcdef0123456789ABCDEF')).toEqual(['secret']);
    expect(kinds('api_key=AIzaSyD4mO1pQ2rS3tU4vW5xY6zA7bC8dE9fG0h')).toEqual(['secret']);
    expect(kinds('password=hunter2hunter2')).toEqual(['secret']);
    expect(kinds('token: 9f2kq81xLm04')).toEqual(['secret']);
    expect(kinds('stripe pk_live_51Hq8LmN4pR6sT8vX0zB2dF4hJ6')).toEqual(['secret']);
    expect(kinds('whsec_Q8f2LmN4pR6sT8vX0zB2dF4hJ6')).toEqual(['secret']);
    expect(kinds('-----BEGIN OPENSSH PRIVATE KEY-----')).toEqual(['secret']);
    expect(kinds('npm_abcdefghijklmnopqrstuvwxyz0123456789')).toEqual(['secret']);
  });

  it('keeps one box for a connection string, not an email as well', () => {
    const found = findInLine(line('postgres://app:Pw9xKq2mZ7Lt@db.internal/prod'));
    expect(found).toHaveLength(1);
    expect(found[0]?.kind).toBe('secret');
  });

  it('finds US SSNs and Aadhaar numbers as tax ids, and ignores impossible ones', () => {
    expect(kinds('ssn 078-05-1120 ok')).toEqual(['tax_id']);
    expect(kinds('ssn 000-12-3456')).toEqual([]);
    expect(kinds('ssn 666-12-3456')).toEqual([]);
    expect(kinds('ssn 912-12-3456')).toEqual([]);
    expect(kinds('aadhaar 2843 9517 6046')).toEqual(['tax_id']);
    expect(kinds('aadhaar 284395176046')).toEqual(['tax_id']);
    expect(kinds('aadhaar 2843 9517 6047')).toEqual([]);
    expect(kinds('aadhaar 1843 9517 6046')).toEqual([]);
  });

  it('finds phone numbers written with a country code or in (555) form, and ignores bare digit runs', () => {
    expect(kinds('Phone +91 98765 43210')).toEqual(['phone']);
    expect(kinds('call +1 (415) 555-0132 today')).toEqual(['phone']);
    expect(kinds('+44 20 7946 0958')).toEqual(['phone']);
    expect(kinds('desk (212) 555-0199')).toEqual(['phone']);
    expect(kinds('order 9876543210 shipped')).toEqual([]);
    expect(kinds('+1 2')).toEqual([]);
  });

  it('never lets an Aadhaar-shaped slice of a card number swallow the card', () => {
    for (const card of ['4111 1111 1111 1111', '4242 4242 4242 4242', '5500 0055 5555 5559', '3782 8224 6310 005']) {
      const l = line(`card ${card} exp`);
      const found = findInLine(l);
      expect(found.map((f) => f.kind), card).toEqual(['card']);
      // The box spans every group of the card, not a 12-digit slice of it.
      const groups = l.words.slice(1, -1);
      expect(found[0]?.box.x, card).toBe(groups[0]!.box.x);
      const last = groups[groups.length - 1]!.box;
      expect(found[0]!.box.x + found[0]!.box.w, card).toBe(last.x + last.w);
    }
  });

  it('leaves labels, dates, ids and ordinary numbers alone', () => {
    for (const text of [
      'password: required',
      'token: expired,',
      'Password: ••••••••',
      'secret: none',
      'trace 3f2504e0-4f89-11d3-9a0c-0305e82c3301',
      '2026-12-12T09:14:03.221Z request ok',
      'order 1104 2026 total',
      'tracking 1Z999AA10123456784',
      'build 2026-12-12 12-12-2026',
    ]) {
      expect(kinds(text), text).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Fixtures through the real route
// ---------------------------------------------------------------------------------------------

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-privacy-'));
});
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function coverage(outer: Box, inner: Box): number {
  const w = Math.max(0, Math.min(outer.x + outer.w, inner.x + inner.w) - Math.max(outer.x, inner.x));
  const h = Math.max(0, Math.min(outer.y + outer.h, inner.y + inner.h) - Math.max(outer.y, inner.y));
  return (w * h) / (inner.w * inner.h);
}

/** Upload the fixture to a fresh app and ask for suggestions, as the annotator does. */
async function detect(fixture: PrivacyFixture, size: { width: number; height: number }) {
  const ocr = new FakeOcrAdapter({ lines: fixture.lines, size });
  const app: FastifyInstance = buildApp({ dataDir: mkdtempSync(path.join(dir, 'app-')), seedDir: SEED_DIR, logger: false, ocr });
  try {
    await app.ready();
    // The fixture is a real upload: inside the byte and pixel limits, stored by content.
    expect(fixture.png.length).toBeLessThan(MAX_IMAGE_BYTES);
    expect(fixture.width * fixture.height).toBeLessThan(MAX_IMAGE_PIXELS);
    const up = await app.inject({ method: 'POST', url: `/api/docs/${DOC3}/images`, headers: { 'content-type': 'image/png' }, payload: fixture.png });
    expect(up.statusCode, up.body).toBe(201);
    const info = ImageInfoSchema.parse(up.json());
    expect([info.width, info.height]).toEqual([fixture.width, fixture.height]);
    const res = await app.inject({ method: 'POST', url: `/api/docs/${DOC3}/images/${info.name}/redactions`, headers: { [AI_HEADER]: '1' } });
    expect(res.statusCode, res.body).toBe(200);
    return { body: RedactionResponseSchema.parse(res.json()), raw: res.body, ocr };
  } finally {
    await app.close();
  }
}

describe.each([
  ['4K log screenshot', renderLogScreenshot, LOG_SIZE, 12],
  ['tall checkout page', renderCheckoutPage, CHECKOUT_SIZE, 9],
] as const)('privacy fixture: %s', (_label, render, size, expected) => {
  const fixture = render();
  let run: ReturnType<typeof detect> | undefined;
  const result = () => (run ??= detect(fixture, size));

  it('is generated at the intended size with the expected number of fake sensitive values', () => {
    expect([fixture.width, fixture.height]).toEqual([size.width, size.height]);
    expect(fixture.sensitive).toHaveLength(expected);
    expect(fixture.png.subarray(1, 4).toString()).toBe('PNG');
  });

  it('finds exactly the expected kinds and counts, one box per value, each covering its value', async () => {
    const started = performance.now();
    const pure = suggestFromOcr({ width: fixture.width, height: fixture.height, lines: fixture.lines });
    // Detection is a few regexes per OCR line: well under the OCR timeout it follows.
    expect(performance.now() - started).toBeLessThan(2000);

    const { body, ocr } = await result();
    expect(ocr.calls).toBe(1);
    expect(body.suggestions).toEqual(pure);

    const kindCounts = (list: { kind: string }[]) =>
      Object.fromEntries([...new Set(list.map((x) => x.kind))].sort().map((k) => [k, list.filter((x) => x.kind === k).length]));
    expect(kindCounts(body.suggestions)).toEqual(kindCounts(fixture.sensitive));
    expect(body.suggestions).toHaveLength(fixture.sensitive.length);

    const used = new Set<string>();
    for (const value of fixture.sensitive) {
      const hit = body.suggestions.find((s) => s.kind === value.kind && !used.has(s.id) && coverage(s.box, value.box) >= 0.95);
      expect(hit, `${value.kind} "${value.text.slice(0, 12)}..." covered`).toBeDefined();
      used.add(hit!.id);
    }
    for (const s of body.suggestions) {
      expect(s.box.x).toBeGreaterThanOrEqual(0);
      expect(s.box.y).toBeGreaterThanOrEqual(0);
      expect(s.box.x + s.box.w).toBeLessThanOrEqual(fixture.width);
      expect(s.box.y + s.box.h).toBeLessThanOrEqual(fixture.height);
    }
  });

  it('answers with boxes and kinds only: no recognised text, in any field', async () => {
    const { body, raw } = await result();
    expect(Object.keys(JSON.parse(raw) as object).sort()).toEqual(['ms', 'sha256', 'suggestions']);
    for (const s of body.suggestions) expect(Object.keys(s).sort()).toEqual(['box', 'id', 'kind']);
    for (const value of fixture.sensitive) {
      // The whole value and its distinctive fragments must not appear.
      for (const fragment of [value.text, ...value.text.split(/[\s=:/@]+/).filter((f) => f.length >= 7)]) {
        expect(raw, `response contains "${fragment}"`).not.toContain(fragment);
      }
    }
    expect(raw).not.toMatch(/Bearer|postgres|northstarlabs/);
  });

  it('suggests nothing for the look-alike decoys', () => {
    const text = (l: OcrLine) => l.words.map((w) => w.text).join(' ');
    const decoyLines = fixture.lines.filter((l) => fixture.decoys.some((d) => text(l).includes(d)));
    expect(decoyLines.length).toBeGreaterThan(0);
    for (const l of decoyLines) {
      // A decoy line carries only decoys, unless it also holds one of the real values.
      if (!fixture.sensitive.some((v) => text(l).includes(v.text))) expect(findInLine(l).map((f) => f.kind), text(l)).toEqual([]);
    }
  });

  it('documents the known gaps: values that are not detected yet', async () => {
    const { body } = await result();
    for (const gap of fixture.gaps) {
      const holder = fixture.lines.find((l) => l.words.map((w) => w.text).join(' ').includes(gap));
      expect(holder, gap).toBeDefined();
      const x0 = Math.min(...holder!.words.map((w) => w.box.x));
      const y0 = Math.min(...holder!.words.map((w) => w.box.y));
      const x1 = Math.max(...holder!.words.map((w) => w.box.x + w.box.w));
      const y1 = Math.max(...holder!.words.map((w) => w.box.y + w.box.h));
      const lineBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      expect(body.suggestions.every((s) => coverage(s.box, lineBox) === 0), `${gap} is a documented gap`).toBe(true);
    }
  });
});
