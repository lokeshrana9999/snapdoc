import { defineConfig } from 'vitest/config';
import { E2E_TEST } from './vitest.e2e.config';

// `npm run test:redact`: the phase 6 done-when scenario in a real browser (built web app, real OCR).
export default defineConfig({
  test: {
    ...E2E_TEST,
    include: ['test/e2e/redact.e2e-suite.ts'],
  },
});
