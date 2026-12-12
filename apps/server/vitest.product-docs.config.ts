import { defineConfig } from 'vitest/config';
import { E2E_TEST } from './vitest.e2e.config';

// Part of `npm run test:product-docs`: the in-product docs open cleanly in the BUILT app.
export default defineConfig({
  test: { ...E2E_TEST, include: ['test/e2e/product-docs.e2e-suite.ts'] },
});
