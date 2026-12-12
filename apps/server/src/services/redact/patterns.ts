/**
 * Smart redaction, the pure part: OCR words in, suggested boxes out. No I/O, no OCR engine.
 *
 * OCR returns words with boxes, grouped by line. A sensitive value often spans several words
 * (an IBAN arrives as six), so each line's words are joined with single spaces, the patterns run
 * over the joined text, and every match is mapped back to the words its characters touch; the
 * suggestion is the union of those word boxes, padded (OCR boxes are word level and loose) and
 * clamped to the image.
 *
 * Patterns place boxes, nothing more: OCR misreads single characters (S4 read `c0b` as `cob`),
 * so the matched text is never compared to anything and never leaves the server. Suggestions are
 * accepted by the user, so a false positive costs a click while a miss leaks data: patterns lean
 * towards matching. The one hard check is Luhn on card numbers, because long digit runs are common.
 */
import type { Box, RedactionKind, RedactionSuggestion } from '@snapdoc/contracts';
import type { OcrLine, OcrResult, OcrWord } from '../../ports.js';

export type { OcrLine, OcrResult, OcrWord };

export interface Finding {
  kind: RedactionKind;
  /** Union of the matched words' boxes, unpadded. */
  box: Box;
  /** True when a checksum confirmed the value (IBAN mod 97, card Luhn). */
  checked: boolean;
}

/** Luhn checksum over a digit string. */
export function luhn(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** ISO 13616 mod-97 check of an IBAN (spaces ignored). */
export function ibanValid(value: string): boolean {
  const s = value.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const code = ch.charCodeAt(0);
    const part = code >= 65 ? String(code - 55) : ch;
    for (const digit of part) rem = (rem * 10 + (digit.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

interface Pattern {
  kind: RedactionKind;
  re: RegExp;
  /** Reject a raw match, or say whether a checksum confirmed it. Default: accept, unchecked. */
  check?(match: string): boolean | 'reject';
  /**
   * After a reject: the [start, end) of a shorter run inside the match that passes, if any. The
   * regex is greedy, so a card followed by an expiry or CVV matches too many digits; without this
   * the real number would never be tried (fail open).
   */
  within?(match: string): [number, number] | null;
}

const CARD_SEP = /[ -]/;

/**
 * A 13-19 digit run inside `m` that starts and ends on a group boundary (a card plus "12/34" or
 * "123" splits on a space) and passes Luhn; earliest start, then longest, wins. Runs cut mid-group
 * are not tried: one in ten passes Luhn by chance, which would flag any long number.
 */
export function cardWithin(m: string): [number, number] | null {
  const pos: number[] = [];
  for (let i = 0; i < m.length; i++) if (m[i]! >= '0' && m[i]! <= '9') pos.push(i);
  const startsGroup = (i: number) => i === 0 || CARD_SEP.test(m[pos[i]! - 1] ?? '');
  const endsGroup = (j: number) => j === pos.length - 1 || CARD_SEP.test(m[pos[j]! + 1] ?? '');
  for (let i = 0; i < pos.length; i++) {
    if (!startsGroup(i)) continue;
    for (let len = Math.min(19, pos.length - i); len >= 13; len--) {
      const j = i + len - 1;
      if (!endsGroup(j)) continue;
      let digits = '';
      for (let k = i; k <= j; k++) digits += m[pos[k]!];
      if (luhn(digits)) return [pos[i]!, pos[j]! + 1];
    }
  }
  return null;
}

/** Mixed letters and digits: what separates a random token from a word or a number. */
function mixed(s: string): boolean {
  return /[A-Za-z]/.test(s) && /\d/.test(s);
}

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
] as const;
const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
] as const;

/** Verhoeff checksum over a digit string (the check digit of an Indian Aadhaar number). */
export function verhoeff(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let c = 0;
  for (let i = 0; i < digits.length; i++) {
    const d = digits.charCodeAt(digits.length - 1 - i) - 48;
    c = VERHOEFF_D[c]![VERHOEFF_P[i % 8]![d]!]!;
  }
  return c === 0;
}

/** The value of a `name: value` or `name=value` assignment (everything after the first : or =). */
function assigned(m: string): string {
  return m.replace(/^[^:=]*[:=]\s*["']?/, '');
}

/**
 * In priority order: a later pattern never matches characters an earlier one already took on the
 * same line (the digits of an IBAN can pass Luhn by chance; they must not also become a "card").
 */
export const PATTERNS: readonly Pattern[] = [
  {
    kind: 'iban',
    re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g,
    check(m) {
      const compact = m.replace(/\s+/g, '');
      if (compact.length < 15 || compact.length > 34) return 'reject';
      return ibanValid(compact);
    },
  },
  // A URL with credentials (a database or queue connection string): the whole URL is the secret.
  { kind: 'secret', re: /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s:@/]+:[^\s@/]+@[^\s/]+/gi },
  { kind: 'email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  // `Authorization: Bearer <token>`, and `password=...` style assignments (log lines, config files).
  { kind: 'secret', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g },
  {
    kind: 'secret',
    re: /\b(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|auth)\s*[:=]\s*["']?[^\s"',;]{6,}/gi,
    // A label followed by a word ("password: required") is not a value; a real one mixes letters and digits or is long.
    check(m) {
      const value = assigned(m);
      return /[A-Za-z0-9]/.test(value) && (mixed(value) || value.length >= 12) ? false : 'reject';
    },
  },
  { kind: 'secret', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { kind: 'secret', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'secret', re: /\b(?:[rp]k_(?:live|test)|whsec)_[A-Za-z0-9]{16,}/g },
  { kind: 'secret', re: /\b(?:npm_[A-Za-z0-9]{30,}|glpat-[A-Za-z0-9_-]{20,})/g },
  // Key-like strings. Named shapes first, then a generic "prefix_randomtail".
  // Segments are underscore-delimited, so `prod_db_password_...` matches without backtracking blowup.
  {
    kind: 'secret',
    re: /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*?_(?:secret|key|token|pass|password|pwd)_[A-Za-z0-9_-]{6,}/gi,
  },
  { kind: 'secret', re: /\bsk[-_](?:live|test|proj)?[-_]?[A-Za-z0-9]{16,}/g },
  { kind: 'secret', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'secret', re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g },
  { kind: 'secret', re: /\bxox[abpr]-[A-Za-z0-9-]{10,}/g },
  { kind: 'secret', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g },
  {
    kind: 'secret',
    re: /\b[a-z]{2,10}_[A-Za-z0-9]{12,}\b/g,
    check: (m) => (mixed(m.slice(m.indexOf('_') + 1)) ? false : 'reject'),
  },
  {
    kind: 'secret',
    re: /\b[A-Za-z0-9_-]{24,}\b/g,
    check: (m) => (mixed(m) && /[A-Z]/.test(m) && /[a-z]/.test(m) ? false : 'reject'),
  },
  // Single-case hex digests and tokens (API keys, session ids): 32+ chars, letters and digits.
  { kind: 'secret', re: /\b(?:[a-z0-9]{32,}|[A-Z0-9]{32,})\b/g, check: (m) => (mixed(m) ? false : 'reject') },
  // Indian PAN (the sample's tax id): five letters, four digits, one letter.
  { kind: 'tax_id', re: /\b[A-Z]{5}\d{4}[A-Z]\b/g },
  {
    kind: 'card',
    re: /\b\d(?:[ -]?\d){12,18}\b/g,
    check(m) {
      const digits = m.replace(/[ -]/g, '');
      return digits.length >= 13 && digits.length <= 19 && luhn(digits) ? true : 'reject';
    },
    within: cardWithin,
  },
  // Phone numbers, written the way people write them on screens: international with a leading +
  // (country code, then 2-5 groups), or North American "(555) 123-4567". 8-15 digits in all (E.164).
  // A bare digit run is never a phone here: invoice, order and tracking numbers look the same.
  // After the card pattern, so a 13-19 digit card with a + never reads as a phone.
  {
    kind: 'phone',
    re: /(?:\+\d{1,3}(?:[ .-]?\(?\d{1,5}\)?){2,5}|\(\d{3}\) ?\d{3}[ .-]\d{4})(?!\d)/g,
    check(m) {
      const digits = m.replace(/\D/g, '');
      return digits.length >= 8 && digits.length <= 15 ? true : 'reject';
    },
  },
  // After the card pattern, so a card's digits are never read as an Aadhaar number.
  // US social security number (area 000, 666 and 9xx are never issued).
  { kind: 'tax_id', re: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g },
  // Indian Aadhaar number: 12 digits (in groups of four), first digit 2-9, Verhoeff check digit.
  {
    kind: 'tax_id',
    re: /\b[2-9]\d{3} ?\d{4} ?\d{4}\b/g,
    check: (m) => (verhoeff(m.replace(/ /g, '')) ? true : 'reject'),
  },
];

function unionBox(boxes: Box[]): Box {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Findings on one OCR line. */
export function findInLine(line: OcrLine): Finding[] {
  const words = line.words.filter((w) => w.text.length > 0);
  let text = '';
  const spans: { start: number; end: number; word: OcrWord }[] = [];
  for (const word of words) {
    if (text) text += ' ';
    spans.push({ start: text.length, end: text.length + word.text.length, word });
    text += word.text;
  }
  const taken: [number, number][] = [];
  const out: Finding[] = [];
  for (const p of PATTERNS) {
    const re = new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : `${p.re.flags}g`);
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      let s = m.index;
      let e = s + m[0].length;
      if (taken.some(([a, b]) => s < b && e > a)) continue;
      let verdict = p.check ? p.check(m[0]) : false;
      if (verdict === 'reject') {
        const inner = p.within?.(m[0]);
        if (!inner) continue;
        e = s + inner[1];
        s += inner[0];
        verdict = p.check ? p.check(text.slice(s, e)) : false;
        if (verdict === 'reject') continue;
      }
      const touched = spans.filter((sp) => sp.start < e && sp.end > s).map((sp) => sp.word.box);
      if (touched.length === 0) continue;
      taken.push([s, e]);
      out.push({ kind: p.kind, box: unionBox(touched), checked: verdict === true });
    }
  }
  return out;
}

/** Every finding on every line, in reading order. */
export function findSensitive(result: Pick<OcrResult, 'lines'>): Finding[] {
  return result.lines.flatMap(findInLine);
}

/** Pad a box (OCR boxes are word level and a little loose), snap outward to whole px, clamp to the image. */
export function padBox(box: Box, width: number, height: number): Box {
  const pad = Math.max(4, Math.round(box.h * 0.2));
  const x0 = Math.max(0, Math.floor(box.x - pad));
  const y0 = Math.max(0, Math.floor(box.y - pad));
  const x1 = Math.min(width, Math.ceil(box.x + box.w + pad));
  const y1 = Math.min(height, Math.ceil(box.y + box.h + pad));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Findings -> suggestions: padded, clamped, and overlapping boxes merged (the first finding's kind
 * wins), so one value never yields two stacked blur boxes.
 */
export function toSuggestions(findings: Finding[], width: number, height: number): RedactionSuggestion[] {
  const merged: { kind: RedactionKind; box: Box }[] = [];
  for (const f of findings) {
    let box = padBox(f.box, width, height);
    let kind = f.kind;
    // A grown box can reach one it missed earlier in the pass: repeat until nothing overlaps.
    for (let grew = true; grew; ) {
      grew = false;
      for (let i = merged.length - 1; i >= 0; i--) {
        const m = merged[i]!;
        if (!overlaps(m.box, box)) continue;
        box = unionBox([m.box, box]);
        kind = m.kind;
        merged.splice(i, 1);
        grew = true;
      }
    }
    merged.push({ kind, box });
  }
  merged.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  return merged.map(({ kind, box }) => ({ id: `${kind}-${box.x}-${box.y}-${box.w}-${box.h}`, kind, box }));
}

/** The whole pure pipeline. */
export function suggestFromOcr(result: OcrResult): RedactionSuggestion[] {
  return toSuggestions(findSensitive(result), result.width, result.height);
}
