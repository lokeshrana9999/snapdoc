import { defineConfig } from 'vitest/config';
import { E2E_TEST } from './vitest.e2e.config';

// `npm run test:maintenance`: phase 7.5d follow-up contracts in the BUILT web app (screenshot swap
// with mark reprojection, opaque privacy masks), under both reduced-motion preferences.
export default defineConfig({
  test: { ...E2E_TEST, include: ['test/e2e/refresh.e2e-suite.ts', 'test/e2e/privacy.e2e-suite.ts'] },
});
