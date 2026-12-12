import { defineConfig } from 'vitest/config';
import { E2E_TEST } from './vitest.e2e.config';

// `npm run test:history`: the phase 5 done-when scenario in a real browser (built web app).
export default defineConfig({
  test: {
    ...E2E_TEST,
    include: ['test/e2e/history.e2e-suite.ts'],
  },
});
