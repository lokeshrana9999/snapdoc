import { defineConfig } from 'vitest/config';
import { E2E_TEST } from './vitest.e2e.config';

// `npm run test:perf`: frontend work per user action on generated datasets, against the BUILT web
// app (npm run build first). Measures only; writes test/out/perf-results.json.
export default defineConfig({
  test: { ...E2E_TEST, testTimeout: 300_000, include: ['test/perf/perf.e2e-suite.ts'] },
});
