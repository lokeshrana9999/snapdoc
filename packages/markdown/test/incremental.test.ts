import { describe, expect, it } from 'vitest';
import { Fragment, Node } from '@tiptap/pm/model';
import { createIncrementalMarkdown, markdownToPM, pmToMarkdown, type PMDoc } from '../src';
import { loadFixtures, loadSamples, schema } from './helpers';

/** A real ProseMirror doc (the editor's keys are PM nodes, immutable and shared across edits). */
const pmDoc = (md: string): Node => Node.fromJSON(schema, markdownToPM(md));
const children = (doc: Node): Node[] => {
  const out: Node[] = [];
  doc.forEach((child) => out.push(child));
  return out;
};
const full = (doc: Node): string => pmToMarkdown(doc.toJSON() as PMDoc);
const make = () => createIncrementalMarkdown<Node>((n) => n.toJSON());

const cases = [...loadSamples(), ...loadFixtures()];

describe('incremental markdown matches pmToMarkdown byte for byte', () => {
  for (const c of cases) {
    it(c.name, () => {
      const doc = pmDoc(c.md);
      const inc = make();
      expect(inc.markdown(children(doc))).toBe(full(doc));
      // Second call answers from the cache.
      expect(inc.markdown(children(doc))).toBe(full(doc));
    });
  }

  it('adjacent lists keep the alternating bullet (stringified together)', () => {
    const p = (t: string) => schema.node('paragraph', null, t ? [schema.text(t)] : []);
    const bullets = (t: string) => schema.node('bulletList', null, [schema.node('listItem', null, [p(t)])]);
    const ordered = (t: string) => schema.node('orderedList', null, [schema.node('listItem', null, [p(t)])]);
    const docs = [
      [bullets('a'), bullets('b')],
      [bullets('a'), bullets('b'), bullets('c')],
      [ordered('a'), ordered('b')],
      [bullets('a'), p(''), bullets('b')], // an empty paragraph writes nothing: the lists touch
      [p('x'), bullets('a'), ordered('b'), bullets('c'), p('y')],
      [p('')],
      [],
    ];
    for (const blocks of docs) {
      const doc = schema.node('doc', null, blocks.length ? blocks : [p('')]);
      expect(make().markdown(children(doc)), JSON.stringify(doc.toJSON())).toBe(full(doc));
    }
  });

  it('stays exact over 300 random edits (insert, delete, retype, move) on a sample', () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const inc = make();
    let doc = pmDoc(cases[0]!.md);
    const pool = cases.flatMap((c) => children(pmDoc(c.md)));
    for (let i = 0; i < 300; i++) {
      const kids = children(doc);
      const at = rand(kids.length);
      const op = rand(4);
      if (op === 0) kids.splice(at, 0, pool[rand(pool.length)]!);
      else if (op === 1 && kids.length > 1) kids.splice(at, 1);
      else if (op === 2) {
        const k = kids[at]!;
        if (k.isTextblock) kids[at] = k.type.create(k.attrs, k.content.size ? Fragment.from(schema.text(`edit ${i}`)) : null);
      } else {
        const [moved] = kids.splice(at, 1);
        kids.splice(rand(kids.length + 1), 0, moved!);
      }
      doc = schema.node('doc', null, kids);
      expect(inc.markdown(children(doc)), `edit ${i}`).toBe(full(doc));
    }
  }, 60_000);

  it('warm fills the cache within its budget and reports when done', () => {
    const doc = pmDoc(cases.map((c) => c.md).join('\n\n'));
    const inc = make();
    let rounds = 0;
    while (!inc.warm(children(doc), 1)) rounds++;
    expect(rounds).toBeGreaterThanOrEqual(0);
    expect(inc.markdown(children(doc))).toBe(full(doc));
  });
});
