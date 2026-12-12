import { defineConfig } from 'vitest/config';
import { E2E_TEST } from './vitest.e2e.config';

// `npm run test:perf:budgets` (verify suite `perf`): pass/fail perf limits against the BUILT web app.
export default defineConfig({
  test: { ...E2E_TEST, include: ['test/perf/perf-budgets.e2e-suite.ts'] },
});
