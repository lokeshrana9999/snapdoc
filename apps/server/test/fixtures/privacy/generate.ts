/**
 * Privacy fixtures (phase 7.5d): two generated screenshots full of FAKE sensitive values, with the
 * OCR words a real engine would return, so detection runs without tesseract.
 *
 * - `renderLogScreenshot()`: a 3840x2160 (4K) dark log viewer, ~50 lines, sensitive values on the
 *   first, middle and very last rows;
 * - `renderCheckoutPage()`: a 1920x3740 tall light checkout page with contact, payment and a debug
 *   footer at the very bottom.
 *
 * Every value is invented (test card numbers, RFC 2606-style hosts, keys of the right shape that
 * unlock nothing). Word boxes come from measuring the text that was drawn, so they are right
 * whatever font the host picks. Both pages also carry look-alike decoys that must NOT match.
 */
import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { Box, RedactionKind } from '@snapdoc/contracts';
import type { OcrLine } from '../../../src/ports.js';

export interface SensitiveValue {
  kind: RedactionKind;
  /** The exact text the detector must cover. */
  text: string;
  /** Union of the OCR word boxes that text touches (native px, unpadded). */
  box: Box;
}

export interface PrivacyFixture {
  name: string;
  width: number;
  height: number;
  png: Buffer;
  /** OCR words and boxes, in reading order. */
  lines: OcrLine[];
  /** What detection must find: exactly these, once each. */
  sensitive: SensitiveValue[];
  /** Strings that look sensitive and must not be suggested. */
  decoys: string[];
  /** Real values this build does not detect yet (documented gaps, not asserted as findings). */
  gaps: string[];
}

interface Spec {
  kind: RedactionKind;
  text: string;
}

class Sheet {
  readonly lines: OcrLine[] = [];
  readonly sensitive: SensitiveValue[] = [];
  private readonly canvas: Canvas;
  private readonly ctx: SKRSContext2D;

  constructor(
    readonly width: number,
    readonly height: number,
    background: string,
  ) {
    this.canvas = createCanvas(width, height);
    this.ctx = this.canvas.getContext('2d');
    this.ctx.fillStyle = background;
    this.ctx.fillRect(0, 0, width, height);
  }

  fillRect(x: number, y: number, w: number, h: number, color: string): void {
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x, y, w, h);
  }

  /** Draw one line with its top-left at (x, y) and record its OCR words. Each sensitive substring must occur once. */
  text(text: string, x: number, y: number, font: string, size: number, color: string, specs: Spec[] = []): void {
    const ctx = this.ctx;
    ctx.font = `${size}px ${font}`;
    ctx.textBaseline = 'top';
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);

    const words: { text: string; start: number; end: number; box: Box }[] = [];
    for (const m of text.matchAll(/\S+/g)) {
      const start = m.index ?? 0;
      const before = ctx.measureText(text.slice(0, start)).width;
      const w = ctx.measureText(m[0]).width;
      words.push({ text: m[0], start, end: start + m[0].length, box: { x: x + before, y, w, h: size * 1.25 } });
    }
    this.lines.push({ words: words.map((w) => ({ text: w.text, box: w.box })) });

    for (const spec of specs) {
      const at = text.indexOf(spec.text);
      if (at < 0 || text.indexOf(spec.text, at + 1) >= 0) throw new Error(`fixture: "${spec.text}" must occur exactly once in "${text}"`);
      const touched = words.filter((w) => w.start < at + spec.text.length && w.end > at).map((w) => w.box);
      const x0 = Math.min(...touched.map((b) => b.x));
      const y0 = Math.min(...touched.map((b) => b.y));
      const x1 = Math.max(...touched.map((b) => b.x + b.w));
      const y1 = Math.max(...touched.map((b) => b.y + b.h));
      this.sensitive.push({ kind: spec.kind, text: spec.text, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
    }
  }

  png(): Buffer {
    return this.canvas.toBuffer('image/png');
  }
}

/** Small deterministic generator for filler text. */
function lcg(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

// ---------------------------------------------------------------------------------------------
// 4K log screenshot
// ---------------------------------------------------------------------------------------------

const MONO = 'Consolas, "DejaVu Sans Mono", monospace';
const SANS = 'Arial, "DejaVu Sans", sans-serif';

export const LOG_SIZE = { width: 3840, height: 2160 } as const;

/** Row index -> the sensitive value that row carries (the rest of the 50 rows are filler). */
const LOG_SENSITIVE: Record<number, { line: (ts: string) => string; spec: Spec }> = {
  0: {
    line: (ts) => `${ts} INFO  auth   login ok user=ananya.d@northstarlabs.io ip=10.4.12.7 session=ok`,
    spec: { kind: 'email', text: 'ananya.d@northstarlabs.io' },
  },
  6: {
    line: (ts) => `${ts} DEBUG http   Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N`,
    spec: { kind: 'secret', text: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N' },
  },
  11: {
    line: (ts) => `${ts} WARN  db     retrying postgres://billing_app:Zx9qL2vN7mT4@db-prod.internal:5432/billing in 2s`,
    spec: { kind: 'secret', text: 'postgres://billing_app:Zx9qL2vN7mT4@db-prod.internal:5432/billing' },
  },
  16: {
    line: (ts) => `${ts} ERROR stripe charge declined card=4242 4242 4242 4242 exp=12/34 code=card_declined`,
    spec: { kind: 'card', text: '4242 4242 4242 4242' },
  },
  21: {
    line: (ts) => `${ts} INFO  maps   geocoder ready api_key=AIzaSyD4mO1pQ2rS3tU4vW5xY6zA7bC8dE9fG0h region=eu`,
    spec: { kind: 'secret', text: 'api_key=AIzaSyD4mO1pQ2rS3tU4vW5xY6zA7bC8dE9fG0h' },
  },
  26: {
    line: (ts) => `${ts} INFO  hooks  signature check whsec_Q8f2LmN4pR6sT8vX0zB2dF4hJ6 matched endpoint=billing`,
    spec: { kind: 'secret', text: 'whsec_Q8f2LmN4pR6sT8vX0zB2dF4hJ6' },
  },
  31: {
    line: (ts) => `${ts} WARN  kyc    document mismatch pan=AABCN4821K needs review`,
    spec: { kind: 'tax_id', text: 'AABCN4821K' },
  },
  33: {
    line: (ts) => `${ts} WARN  kyc    ssn lookup ssn=078-05-1120 unverified`,
    spec: { kind: 'tax_id', text: '078-05-1120' },
  },
  35: {
    line: (ts) => `${ts} WARN  kyc    aadhaar=2843 9517 6046 unverified`,
    spec: { kind: 'tax_id', text: '2843 9517 6046' },
  },
  38: {
    line: (ts) => `${ts} INFO  payout scheduled to DE89 3704 0044 0532 0130 00 amount=1280.00 EUR`,
    spec: { kind: 'iban', text: 'DE89 3704 0044 0532 0130 00' },
  },
  42: {
    line: (ts) => `${ts} ERROR tls    loaded -----BEGIN RSA PRIVATE KEY----- from /etc/ssl/private/edge.pem`,
    spec: { kind: 'secret', text: '-----BEGIN RSA PRIVATE KEY-----' },
  },
  // The very last row: padding must clamp at the image edge.
  49: {
    line: (ts) => `${ts} INFO  vault  rotated secret: erp_secret_7f3a91cb2e8441d0 version=14`,
    spec: { kind: 'secret', text: 'secret: erp_secret_7f3a91cb2e8441d0' },
  },
};

const LOG_DECOYS = [
  'password: required',
  'token: expired',
  '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
  'user_preferences_dialog_title',
  'order 1104 2026 total',
];

const FILLER = [
  'request completed status=200 dur=48ms path=/api/orders',
  'cache refresh complete entries=1284 hit_ratio=0.93',
  'worker heartbeat ok queue=default depth=3',
  'user_preferences_dialog_title rendered for locale=en-GB',
  'order 1104 2026 total recalculated lines=4',
  'trace 3f2504e0-4f89-11d3-9a0c-0305e82c3301 span closed dur=12ms',
  'password: required for admin login screen',
  'token: expired, redirecting to sign-in',
  'gc pause 14ms heap=612MB',
  'feature flag evaluated name=new-checkout result=false',
];

export function renderLogScreenshot(): PrivacyFixture {
  const { width, height } = LOG_SIZE;
  const sheet = new Sheet(width, height, '#0d1117');
  const rand = lcg(7);
  const size = 28;
  const pitch = 42;
  const top = 36;
  for (let row = 0; row < 50; row++) {
    const y = top + row * pitch;
    const mm = String(14 + Math.floor(row / 6)).padStart(2, '0');
    const ss = String((row * 7) % 60).padStart(2, '0');
    const ts = `2026-12-12T09:${mm}:${ss}.${String(100 + Math.floor(rand() * 899))}Z`;
    const special = LOG_SENSITIVE[row];
    const text = special
      ? special.line(ts)
      : `${ts} INFO  core   ${FILLER[Math.floor(rand() * FILLER.length)]!}`;
    const specs = special ? [special.spec] : [];
    sheet.text(text, 60, y, MONO, size, special ? '#f0b429' : '#c9d1d9', specs);
  }
  return {
    name: 'privacy-log-4k.png',
    width,
    height,
    png: sheet.png(),
    lines: sheet.lines,
    sensitive: sheet.sensitive,
    decoys: LOG_DECOYS,
    gaps: [],
  };
}

// ---------------------------------------------------------------------------------------------
// Tall checkout page
// ---------------------------------------------------------------------------------------------

export const CHECKOUT_SIZE = { width: 1920, height: 3740 } as const;

export function renderCheckoutPage(): PrivacyFixture {
  const { width, height } = CHECKOUT_SIZE;
  const sheet = new Sheet(width, height, '#ffffff');
  const ink = '#1f2937';
  const quiet = '#6b7280';
  const row = (label: string, value: string, y: number, spec?: Spec): void => {
    sheet.text(label, 120, y, SANS, 30, quiet);
    sheet.text(value, 620, y, SANS, 32, ink, spec ? [spec] : []);
  };

  sheet.fillRect(0, 0, width, 120, '#0b3d2e');
  sheet.text('Northstar Labs  Checkout', 120, 36, SANS, 44, '#ffffff');

  // Cart: prices and an order number, all decoys.
  sheet.text('Your order', 120, 190, SANS, 40, ink);
  let y = 270;
  for (const line of [
    'Workspace Pro annual plan   x1   $4,714.10',
    'Audit seat pack (25)        x2   $1,250.00',
    'Order INV-2026-1104   tracking 1Z999AA10123456784   SKU-48213-BLK',
  ]) {
    sheet.text(line, 120, y, SANS, 30, quiet);
    y += 64;
  }

  // Contact and shipping.
  sheet.text('Contact', 120, 620, SANS, 40, ink);
  row('Email', 'ananya.d@northstarlabs.io', 700, { kind: 'email', text: 'ananya.d@northstarlabs.io' });
  row('Phone', '+91 98765 43210', 780);
  row('Name', 'Ananya Deshmukh', 860);
  sheet.text('Shipping address', 120, 1080, SANS, 40, ink);
  row('Street', '14 Lakeview Road, Indiranagar', 1160);
  row('City', 'Bengaluru 560038', 1240);

  // Payment.
  sheet.text('Payment', 120, 1700, SANS, 40, ink);
  row('Card number', '5500 0055 5555 5559', 1780, { kind: 'card', text: '5500 0055 5555 5559' });
  row('Expiry', '12/34', 1860);
  row('Bank (IBAN)', 'GB82 WEST 1234 5698 7654 32', 1940, { kind: 'iban', text: 'GB82 WEST 1234 5698 7654 32' });
  row('Tax ID (PAN)', 'AABCN4821K', 2020, { kind: 'tax_id', text: 'AABCN4821K' });
  row('SSN', '123-45-6789', 2100, { kind: 'tax_id', text: '123-45-6789' });
  row('Aadhaar', '2843 9517 6046', 2180, { kind: 'tax_id', text: '2843 9517 6046' });

  // A long scroll of terms between the payment block and the debug footer.
  sheet.text('Terms of sale', 120, 2500, SANS, 40, ink);
  for (let i = 0; i < 10; i++) {
    sheet.text(`${i + 1}. Orders are confirmed by email once payment clears; refunds follow the policy in force.`, 120, 2580 + i * 60, SANS, 28, quiet);
  }

  // Debug footer at the very bottom of the page.
  sheet.fillRect(0, 3500, width, height - 3500, '#111827');
  sheet.text('debug', 120, 3530, MONO, 30, '#9ca3af');
  sheet.text('session Xk29fLq8Zp03Rt7Wm1Nv5Bc6Yd', 120, 3590, MONO, 30, '#fbbf24', [{ kind: 'secret', text: 'Xk29fLq8Zp03Rt7Wm1Nv5Bc6Yd' }]);
  sheet.text('stripe sk_test_51Hq8LmN4pR6sT8vX0zB2dF4hJ6', 120, 3660, MONO, 30, '#fbbf24', [{ kind: 'secret', text: 'sk_test_51Hq8LmN4pR6sT8vX0zB2dF4hJ6' }]);

  return {
    name: 'privacy-checkout-tall.png',
    width,
    height,
    png: sheet.png(),
    lines: sheet.lines,
    sensitive: sheet.sensitive,
    decoys: ['INV-2026-1104', '1Z999AA10123456784', 'SKU-48213-BLK', '$4,714.10', '560038'],
    // Phone numbers need a RedactionKind that the contract does not have yet.
    gaps: ['+91 98765 43210'],
  };
}

/** Sort key used by tests: reading order. */
export const byPosition = (a: { box: Box }, b: { box: Box }): number => a.box.y - b.box.y || a.box.x - b.box.x;
