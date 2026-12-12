/**
 * Make Chromium's PDF deterministic by patching fixed-width fields in place, so no xref
 * offset moves. Nothing is found by scanning the file: the trailer and the xref table lead
 * to the /Info dictionary and the structure tree, and only these fields change:
 *
 * - /CreationDate and /ModDate in the trailer's /Info dictionary (and same-width dates in an
 *   uncompressed XMP packet, if the catalog has one);
 * - the tag-tree ids `(nodeNNNNNNNN)` Skia numbers per browser process, renumbered by rank
 *   where they are ids: a structure element's /ID, the /Headers id references in its table
 *   attributes, and the keys and /Limits of the /IDTree name tree.
 *
 * Objects are read from their xref offset up to the end of their first value, never into a
 * stream; a stream body is located only from its /Length (direct, or an indirect integer).
 */
const DATE_WIDTH = 23;
const NODE_ID = /^node(\d{8})$/;

type Value =
  | { kind: 'dict'; entries: Map<string, Value> }
  | { kind: 'array'; items: Value[] }
  | { kind: 'ref' | 'name' | 'word'; value: string }
  | { kind: 'int'; value: number }
  | { kind: 'string'; start: number; end: number };

const SPACE = /(?:[\x00\t\n\f\r ]|%[^\r\n]*)*/y;
const ATOM = /[^\x00\t\n\f\r ()<>[\]{}/%]+/y;
const REFERENCE = /(\d+)\s+(\d+)\s+R(?=[\x00\t\n\f\r ()<>[\]{}/%]|$)/y;

class Reader {
  constructor(private readonly source: string, public pos = 0) {}

  private match(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.pos;
    const match = pattern.exec(this.source);
    if (match) this.pos = pattern.lastIndex;
    return match;
  }

  peek(): string {
    this.match(SPACE);
    return this.source[this.pos] ?? '';
  }

  word(): string | undefined {
    this.peek();
    return this.match(ATOM)?.[0];
  }

  /** One PDF value. Returns undefined on anything malformed. */
  read(): Value | undefined {
    const char = this.peek();
    if (this.source.startsWith('<<', this.pos)) {
      this.pos += 2;
      const entries = new Map<string, Value>();
      while (this.peek() === '/') {
        const key = this.read();
        const value = this.read();
        if (key?.kind !== 'name' || !value) return undefined;
        entries.set(key.value, value);
      }
      if (!this.source.startsWith('>>', this.pos)) return undefined;
      this.pos += 2;
      return { kind: 'dict', entries };
    }
    if (char === '[') {
      this.pos++;
      const items: Value[] = [];
      while (this.peek() !== ']') {
        const item = this.read();
        if (!item) return undefined;
        items.push(item);
      }
      this.pos++;
      return { kind: 'array', items };
    }
    if (char === '(') {
      const start = ++this.pos;
      let depth = 1;
      while (this.pos < this.source.length) {
        const next = this.source[this.pos++];
        if (next === '\\') this.pos++;
        else if (next === '(') depth++;
        else if (next === ')' && --depth === 0) return { kind: 'string', start, end: this.pos - 1 };
      }
      return undefined;
    }
    if (char === '<') {
      const end = this.source.indexOf('>', this.pos + 1);
      if (end === -1) return undefined;
      const value = this.source.slice(this.pos, end + 1);
      this.pos = end + 1;
      return { kind: 'word', value };
    }
    if (char === '/') {
      this.pos++;
      return { kind: 'name', value: this.match(ATOM)?.[0] ?? '' };
    }
    const ref = this.match(REFERENCE);
    if (ref) return { kind: 'ref', value: `${Number(ref[1])} ${Number(ref[2])}` };
    const value = this.word();
    if (value === undefined) return undefined;
    if (/^[+-]?\d+$/.test(value)) return { kind: 'int', value: Number(value) };
    return { kind: 'word', value };
  }
}

function get(dict: Value | undefined, key: string): Value | undefined {
  return dict?.kind === 'dict' ? dict.entries.get(key) : undefined;
}

function isName(value: Value | undefined, name: string): boolean {
  return value?.kind === 'name' && value.value === name;
}

interface PdfObject {
  /** Offset of `N G obj`. */
  offset: number;
  value: Value;
  /** Offset just after the object's first value. */
  end: number;
  /** Offset of the next object (or the xref table): nothing past it belongs to this object. */
  limit: number;
}

/** Chromium writes one classic xref table and no object streams. */
function objectTable(source: string) {
  const start = source.lastIndexOf('startxref');
  const footer = new Reader(source, start);
  if (start < 0 || footer.word() !== 'startxref') return undefined;
  const xref = Number(footer.word());
  if (!Number.isSafeInteger(xref) || xref < 0 || xref >= start) return undefined;
  const table = new Reader(source, xref);
  if (table.word() !== 'xref') return undefined;
  const offsets = new Map<string, number>();
  for (let first = table.word(); first !== 'trailer'; first = table.word()) {
    const count = Number(table.word());
    if (!first || !/^\d+$/.test(first) || !Number.isSafeInteger(count) || count < 0) return undefined;
    for (let i = 0; i < count; i++) {
      const offset = Number(table.word());
      const generation = Number(table.word());
      const status = table.word();
      if (status !== 'n' && status !== 'f') return undefined;
      if (status === 'n' && Number.isSafeInteger(offset) && offset >= 0 && offset < xref) {
        offsets.set(`${Number(first) + i} ${generation}`, offset);
      }
    }
  }
  const trailer = table.read();
  if (trailer?.kind !== 'dict') return undefined;
  const ordered = [...new Set(offsets.values())].sort((a, b) => a - b);
  const limits = new Map(ordered.map((offset, i) => [offset, ordered[i + 1] ?? xref]));
  const objects = new Map<string, PdfObject | null>();

  function object(ref: Value | undefined): PdfObject | undefined {
    if (ref?.kind !== 'ref') return undefined;
    const cached = objects.get(ref.value);
    if (cached !== undefined) return cached ?? undefined;
    objects.set(ref.value, null);
    const offset = offsets.get(ref.value);
    if (offset === undefined) return undefined;
    const limit = limits.get(offset)!;
    const reader = new Reader(source, offset);
    if (`${reader.word()} ${reader.word()}` !== ref.value || reader.word() !== 'obj') return undefined;
    const value = reader.read();
    if (!value || reader.pos > limit) return undefined;
    reader.peek();
    const found = { offset, value, end: Math.min(reader.pos, limit), limit };
    objects.set(ref.value, found);
    return found;
  }

  const resolve = (value: Value | undefined): Value | undefined =>
    value?.kind === 'ref' ? object(value)?.value : value;

  /** The body of a stream object, bounded by its /Length; undefined if that cannot be trusted. */
  function stream(ref: Value | undefined): { dict: Value; start: number; end: number } | undefined {
    const found = object(ref);
    if (found?.value.kind !== 'dict') return undefined;
    const keyword = /stream(?:\r\n|\n)/y;
    keyword.lastIndex = found.end;
    if (!keyword.test(source)) return undefined;
    const length = resolve(get(found.value, 'Length'));
    if (length?.kind !== 'int' || length.value < 0) return undefined;
    const start = keyword.lastIndex;
    const end = start + length.value;
    const close = /(?:\r\n|\r|\n)?endstream\b/y;
    close.lastIndex = end;
    if (end > found.limit || !close.test(source) || close.lastIndex > found.limit) return undefined;
    return { dict: found.value, start, end };
  }

  return { trailer, resolve, stream, object, xref };
}

/** A PDF text string: UTF-16BE with a byte-order mark, hex-encoded (no escaping to get wrong). */
function pdfTextString(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return `<${hex}>`;
}

/**
 * Give the bookmarks the headings' own text. Chromium titles each bookmark from the heading's
 * painted lines: a heading that wraps loses the space at the wrap ("Redaction Checklist" becomes
 * "RedactionChecklist") and one whose box is fragmented can be titled twice over. `titles` are the
 * headings in document order, which is the outline's depth-first order.
 *
 * Applied as an incremental update (rewritten outline items, an xref section for them and a
 * trailer with /Prev), so no byte of Chromium's file moves and the in-place patches stay valid.
 * Run it after `postprocessPdf`. If the outline does not have exactly one item per title, the PDF
 * is returned unchanged.
 */
export function retitleOutline(bytes: Buffer, titles: string[]): Buffer {
  const source = bytes.toString('latin1');
  const table = objectTable(source);
  if (!table) return bytes;
  const catalog = table.resolve(get(table.trailer, 'Root'));
  const outlines = table.resolve(get(catalog, 'Outlines'));
  const items: { ref: string; object: PdfObject }[] = [];
  const seen = new Set<string>();
  const walk = (first: Value | undefined): boolean => {
    for (let ref = first; ref; ) {
      if (ref.kind !== 'ref' || seen.has(ref.value)) return false;
      seen.add(ref.value);
      const object = table.object(ref);
      if (!object || object.value.kind !== 'dict') return false;
      items.push({ ref: ref.value, object });
      if (!walk(get(object.value, 'First'))) return false;
      ref = get(object.value, 'Next');
    }
    return true;
  };
  if (!walk(get(outlines, 'First')) || items.length === 0 || items.length !== titles.length) return bytes;

  const rewritten: { number: number; generation: number; text: string }[] = [];
  for (const [index, { ref, object }] of items.entries()) {
    const key = source.indexOf('/Title', object.offset);
    if (key < 0 || key >= object.end) return bytes;
    const reader = new Reader(source, key + '/Title'.length);
    reader.peek();
    const start = reader.pos;
    if (!reader.read() || reader.pos > object.end) return bytes;
    const [number, generation] = ref.split(' ').map(Number) as [number, number];
    const body = source.slice(object.offset, start) + pdfTextString(titles[index]!) + source.slice(reader.pos, object.end);
    rewritten.push({ number, generation, text: `${body.trimEnd()}\nendobj\n` });
  }

  const trailerAt = source.lastIndexOf('trailer', source.lastIndexOf('startxref'));
  const trailerDict = new Reader(source, trailerAt + 'trailer'.length);
  trailerDict.peek();
  const dictStart = trailerDict.pos;
  if (trailerAt < 0 || trailerDict.read()?.kind !== 'dict') return bytes;
  const dict = source.slice(dictStart, trailerDict.pos).replace(/\/Prev\s+\d+/, '').replace(/>>\s*$/, ` /Prev ${table.xref} >>`);

  let tail = source.endsWith('\n') ? '' : '\n';
  const offsets: number[] = [];
  for (const object of rewritten) {
    offsets.push(source.length + tail.length);
    tail += object.text;
  }
  const xrefAt = source.length + tail.length;
  tail += 'xref\n';
  rewritten.forEach((object, i) => {
    tail += `${object.number} 1\n${String(offsets[i]).padStart(10, '0')} ${String(object.generation).padStart(5, '0')} n\r\n`;
  });
  tail += `trailer\n${dict}\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.concat([bytes, Buffer.from(tail, 'latin1')]);
}

/** Same-width XMP dates only; any other format or width is left alone. */
function patchXmp(out: Buffer, source: string, start: number, end: number, time: string): void {
  const utc = time.slice(0, 19);
  const dates = /(<xmp:(CreateDate|ModifyDate)>)(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(Z|\+00:00)(?=<\/xmp:\2>)/g;
  for (const match of source.slice(start, end).matchAll(dates)) {
    out.write(utc, start + match.index + match[1]!.length, 'latin1');
  }
}

/** Copy the PDF and patch fixed-width fields without moving xref targets. */
export function postprocessPdf(bytes: Uint8Array, createdAt: string): Buffer {
  const out = Buffer.from(bytes);
  const source = out.toString('latin1');
  const time = new Date(createdAt).toISOString();
  const digits = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\./.exec(time);
  if (!digits) throw new Error('Unexpected PDF timestamp width');
  const date = `D:${digits.slice(1).join('')}+00'00'`;
  const table = objectTable(source);
  if (!table) throw new Error('Unrecognised PDF structure: no classic xref table and trailer');
  const { resolve } = table;

  const info = resolve(get(table.trailer, 'Info'));
  for (const key of ['CreationDate', 'ModDate']) {
    const value = get(info, key);
    if (value?.kind !== 'string') continue;
    if (value.end - value.start !== DATE_WIDTH) throw new Error('Unexpected PDF date width');
    out.write(date, value.start, 'latin1');
  }

  const catalog = resolve(get(table.trailer, 'Root'));
  const metadata = table.stream(get(catalog, 'Metadata'));
  if (metadata && isName(get(metadata.dict, 'Subtype'), 'XML') && !get(metadata.dict, 'Filter')) {
    patchXmp(out, source, metadata.start, metadata.end, time);
  }

  const tokens: { id: string; position: number }[] = [];
  const record = (value: Value | undefined): void => {
    if (value?.kind !== 'string') return;
    const match = NODE_ID.exec(source.slice(value.start, value.end));
    if (match) tokens.push({ id: match[1]!, position: value.start + 4 });
  };
  const each = (value: Value | undefined, visit: (item: Value) => void): void => {
    const resolved = resolve(value);
    if (resolved?.kind === 'array') resolved.items.forEach(visit);
    else if (resolved) visit(resolved);
  };

  const structure = resolve(get(catalog, 'StructTreeRoot'));
  const seen = new Set<Value>();
  const visitElement = (value: Value): void => {
    const element = resolve(value);
    if (!element || seen.has(element)) return;
    seen.add(element);
    if (element.kind === 'array') {
      element.items.forEach(visitElement);
      return;
    }
    if (!isName(get(element, 'Type'), 'StructElem')) return;
    record(get(element, 'ID'));
    each(get(element, 'A'), (attributes) => each(get(resolve(attributes), 'Headers'), record));
    each(get(element, 'K'), visitElement);
  };
  each(get(structure, 'K'), visitElement);

  // Skia numbers the ids in the order Chromium creates the elements' accessibility nodes, which
  // depends on load timing (two table headers can swap). The structure tree's order does not: rank
  // by first appearance there.
  const documentOrder = [...new Set(tokens.map(({ id }) => id))];
  const elementTokens = tokens.length;

  const leaves: Value[] = [];
  const limits: Value[] = [];
  const visitNames = (value: Value): void => {
    const node = resolve(value);
    if (!node || seen.has(node)) return;
    seen.add(node);
    const names = resolve(get(node, 'Names'));
    if (names?.kind === 'array') {
      leaves.push(names);
      names.items.forEach((item, index) => index % 2 === 0 && record(item));
    }
    const limit = resolve(get(node, 'Limits'));
    if (limit?.kind === 'array') limits.push(limit);
    each(limit, record);
    each(get(node, 'Kids'), visitNames);
  };
  const idTree = get(structure, 'IDTree');
  if (idTree) visitNames(idTree);

  const allIds = [...new Set(tokens.map(({ id }) => id))];
  if (leaves.length === 1 && allIds.length === documentOrder.length) {
    // One leaf (what Skia writes): rank by document order, then put the leaf's (key, value) pairs
    // back in key order. Pairs move within the array's own bytes, so no offset changes.
    const ranks = new Map(documentOrder.map((id, index) => [id, String(index + 1).padStart(8, '0')]));
    for (const { id, position } of tokens.slice(0, elementTokens)) out.write(ranks.get(id)!, position, 'latin1');
    reorderLeaf(out, source, leaves[0]!, ranks);
    // Every /Limits of a one-leaf tree spans all keys: [first rank, last rank].
    const last = String(documentOrder.length).padStart(8, '0');
    for (const limit of limits) {
      const [low, high] = limit.kind === 'array' ? limit.items : [];
      if (low?.kind === 'string' && NODE_ID.test(source.slice(low.start, low.end))) out.write('00000001', low.start + 4, 'latin1');
      if (high?.kind === 'string' && NODE_ID.test(source.slice(high.start, high.end))) out.write(last, high.start + 4, 'latin1');
    }
    return out;
  }
  // Several leaves: keep each leaf's key range by ranking the numbers in their own order.
  const ids = allIds.sort();
  const ranks = new Map(ids.map((id, index) => [id, String(index + 1).padStart(8, '0')]));
  for (const { id, position } of tokens) out.write(ranks.get(id)!, position, 'latin1');
  return out;
}

/**
 * Rename the keys of a one-leaf name tree by `ranks` and sort its pairs by the new key. Each pair's
 * text (key string, then the value up to the next key) is moved as a whole; the whitespace between
 * pairs stays where it was, so the array keeps its length. Also rewrites the leaf's /Limits.
 */
function reorderLeaf(out: Buffer, source: string, names: Value, ranks: Map<string, string>): void {
  if (names.kind !== 'array') return;
  const keys = names.items.filter((_, index) => index % 2 === 0);
  if (keys.some((key) => key.kind !== 'string')) return;
  const starts = keys.map((key) => (key as { start: number }).start - 1);
  const close = source.indexOf(']', (keys.at(-1) as { end: number }).end);
  const pairs = starts.map((start, index) => {
    const raw = source.slice(start, index + 1 < starts.length ? starts[index + 1] : close);
    const core = raw.replace(/[\x00\t\n\f\r ]+$/, '');
    const id = NODE_ID.exec(source.slice(start + 1, (keys[index] as { end: number }).end))?.[1];
    return { start, core, gap: raw.slice(core.length), rank: id ? ranks.get(id) : undefined };
  });
  if (pairs.some((pair) => !pair.rank)) return;
  const sorted = [...pairs].sort((a, b) => a.rank!.localeCompare(b.rank!));
  let at = starts[0]!;
  sorted.forEach((pair, index) => {
    const text = `(node${pair.rank})${pair.core.slice(14)}`;
    out.write(text, at, 'latin1');
    at += text.length + pairs[index]!.gap.length;
  });
}
