import { defineConfig } from 'vitest/config';
import { E2E_TEST } from './vitest.e2e.config';

// `npm run docs:shots`: regenerates the annotated screenshots of the in-product tour
// (docs/product/10-how-snapdoc-works/images and edits) from the BUILT web app. It is a tool, not a
// gate: it is not part of verify.
export default defineConfig({
  test: { ...E2E_TEST, include: ['test/e2e/product-shots.e2e-suite.ts'] },
});
