import { describe, expect, it } from 'vitest';
import { Node } from '@tiptap/pm/model';
import { pmToMarkdown } from '../src';
import { loadFixtures, roundtrip, schema, throughSchema } from './helpers';

/**
 * Every fixture is written in the codec's own house style, so each one must come back byte
 * for byte. Constructs whose source spelling cannot be kept are not fixtures; they live in
 * normalise.test.ts with their expected output.
 */
describe('fixtures: md -> PM -> md', () => {
  const fixtures = loadFixtures();

  it('has at least 40 fixtures', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(40);
  });

  for (const fixture of fixtures) {
    describe(fixture.name, () => {
      const { pm, out, pm2, out2 } = roundtrip(fixture.md);

      it('is byte-identical', () => {
        expect(out).toBe(fixture.md);
      });

      it('is a fixed point (md -> PM -> md -> PM)', () => {
        expect(pm2).toEqual(pm);
        expect(out2).toBe(out);
      });

      it('is valid against the schema', () => {
        expect(() => Node.fromJSON(schema, pm).check()).not.toThrow();
      });

      it('survives the editor shape (attributes filled in, marks in schema order)', () => {
        expect(pmToMarkdown(throughSchema(pm))).toBe(fixture.md);
      });
    });
  }
});
