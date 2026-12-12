import { describe, expect, it } from 'vitest';
import type { OcrLine } from '../src/ports.js';
import {
  findInLine, findSensitive, ibanValid, luhn, padBox, suggestFromOcr, toSuggestions,
} from '../src/services/redact/patterns.js';
import { SAMPLE03_LINES } from '../src/adapters/ocr-fake.js';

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

describe('checksums', () => {
  it('luhn accepts valid card numbers and rejects one-digit changes', () => {
    expect(luhn('4111111111111111')).toBe(true);
    expect(luhn('5500005555555559')).toBe(true);
    expect(luhn('378282246310005')).toBe(true);
    expect(luhn('4111111111111112')).toBe(false);
    expect(luhn('41111a1111111111')).toBe(false);
  });

  it('ibanValid runs mod 97 and ignores spaces', () => {
    expect(ibanValid('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(ibanValid('GB82WEST12345698765432')).toBe(true);
    expect(ibanValid('DE89 3704 0044 0532 0130 01')).toBe(false);
    expect(ibanValid('DE89')).toBe(false);
  });
});

describe('patterns', () => {
  it('finds an email, also inside angle brackets', () => {
    expect(kinds('Ananya Deshmukh <ananya.d@northstarlabs.io>')).toEqual(['email']);
    expect(kinds('mail ops+alerts@acme.co.uk now')).toEqual(['email']);
  });

  it('finds an IBAN that OCR split into six words and boxes all six', () => {
    const l = line('IBAN DE89 3704 0044 0532 0130 00 done');
    const [f] = findInLine(l);
    expect(f?.kind).toBe('iban');
    expect(f?.checked).toBe(true);
    const first = l.words[1]!.box;
    const last = l.words[6]!.box;
    expect(f?.box).toEqual({ x: first.x, y: 100, w: last.x + last.w - first.x, h: 20 });
  });

  it('still suggests an IBAN-shaped value whose checksum fails (an OCR misread), unchecked', () => {
    const [f] = findInLine(line('DE89 3704 0044 0532 0130 01'));
    expect(f).toMatchObject({ kind: 'iban', checked: false });
  });

  it('finds card numbers only when Luhn passes', () => {
    expect(findInLine(line('card 4111 1111 1111 1111 exp'))).toMatchObject([{ kind: 'card', checked: true }]);
    expect(kinds('card 4111-1111-1111-1111')).toEqual(['card']);
    expect(kinds('card 4111 1111 1111 1112')).toEqual([]);
    expect(kinds('order 1104 2026 total')).toEqual([]);
  });

  it('never turns the digits of an IBAN into a card as well', () => {
    expect(kinds('DE89 3704 0044 0532 0130 00')).toEqual(['iban']);
  });

  it('finds key-like strings', () => {
    expect(kinds('erp_secret_7f3a91cob2e8441d')).toEqual(['secret']);
    expect(kinds('token sk-live-abcdEFGH12345678ijkl')).toEqual(['secret']);
    expect(kinds('AKIAIOSFODNN7EXAMPLE')).toEqual(['secret']);
    expect(kinds('ghp_abcdefghijklmnopqrstuvwxyz0123456789')).toEqual(['secret']);
    expect(kinds('xoxb-1234567890-abcdef')).toEqual(['secret']);
    expect(kinds('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N')).toEqual(['secret']);
    expect(kinds('customer cus_Qox7M2KLp8812A')).toEqual(['secret']);
    expect(kinds('Xk29fLq8Zp03Rt7Wm1Nv5Bc6Yd')).toEqual(['secret']);
  });

  it('leaves ordinary words, snake_case names and numbers alone', () => {
    expect(kinds('Webhook Billing Secret & Reconciliation Metadata')).toEqual([]);
    expect(kinds('NetSuite Subsidiary Auto-Dunning Policy')).toEqual([]);
    expect(kinds('user_preferences_dialog_title is fine')).toEqual([]);
    expect(kinds('INV-2026-1104 Nov 01, $4,714.10 Visa paid')).toEqual([]);
    expect(kinds('internationalization_and_localization_settings')).toEqual([]);
  });

  it('finds a PAN-style tax id', () => {
    expect(kinds('API Keys AABCN4821K 0804 2026')).toEqual(['tax_id']);
    expect(kinds('AABCN4821')).toEqual([]);
  });

  it('finds every target of sample 03 (the words S4 read)', () => {
    expect(findSensitive({ lines: SAMPLE03_LINES }).map((f) => f.kind)).toEqual(['iban', 'tax_id', 'secret']);
  });
});

describe('suggestions', () => {
  it('pads, snaps outward and clamps to the image', () => {
    expect(padBox({ x: 10.4, y: 20.6, w: 100, h: 20 }, 1000, 1000)).toEqual({ x: 6, y: 16, w: 109, h: 29 });
    expect(padBox({ x: 1, y: 1, w: 50, h: 10 }, 40, 40)).toEqual({ x: 0, y: 0, w: 40, h: 15 });
  });

  it('merges overlapping findings into one box (first kind wins) and orders by position', () => {
    const s = toSuggestions(
      [
        { kind: 'secret', box: { x: 100, y: 300, w: 50, h: 20 }, checked: false },
        { kind: 'email', box: { x: 100, y: 10, w: 50, h: 20 }, checked: false },
        { kind: 'card', box: { x: 140, y: 305, w: 50, h: 20 }, checked: true },
      ],
      1000,
      1000,
    );
    expect(s.map((x) => x.kind)).toEqual(['email', 'secret']);
    expect(s[1]!.box.x).toBe(96);
    expect(s[1]!.box.x + s[1]!.box.w).toBe(194);
    expect(new Set(s.map((x) => x.id)).size).toBe(2);
  });

  it('turns sample 03 into three padded boxes that cover the matched words', () => {
    const s = suggestFromOcr({ width: 2560, height: 1440, lines: SAMPLE03_LINES });
    expect(s.map((x) => x.kind)).toEqual(['iban', 'tax_id', 'secret']);
    const iban = s[0]!.box;
    expect(iban.x).toBeLessThan(576);
    expect(iban.x + iban.w).toBeGreaterThan(979);
    for (const { box } of s) {
      expect(Number.isInteger(box.x) && Number.isInteger(box.y) && Number.isInteger(box.w) && Number.isInteger(box.h)).toBe(true);
    }
  });
});
