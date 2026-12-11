import { describe, expect, it } from 'vitest';
import { loadSamples, roundtrip, schema, throughSchema } from './helpers';
import { Node } from '@tiptap/pm/model';
import { pmToMarkdown } from '../src';

describe('samples: md -> PM -> md', () => {
  const samples = loadSamples();

  it('finds the three samples', () => {
    expect(samples.map((s) => s.name)).toEqual([
      '01-sso-onboarding-guide',
      '02-webhook-delivery-runbook',
      '03-checkout-visual-audit',
    ]);
  });

  for (const sample of samples) {
    describe(sample.name, () => {
      const { pm, out, pm2, out2 } = roundtrip(sample.md);

      it('is byte-identical after a round trip', () => {
        expect(out).toBe(sample.md);
      });

      it('is a fixed point: md -> PM -> md -> PM gives the same tree', () => {
        expect(pm2).toEqual(pm);
        expect(out2).toBe(out);
      });

      it('produces PM JSON valid against the schema', () => {
        expect(() => Node.fromJSON(schema, pm).check()).not.toThrow();
      });

      it('survives the editor shape (all attributes filled in by the schema)', () => {
        expect(pmToMarkdown(throughSchema(pm))).toBe(sample.md);
      });
    });
  }
});
