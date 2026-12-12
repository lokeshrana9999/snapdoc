import { defineConfig } from 'vitest/config';
import { E2E_TEST } from './vitest.e2e.config';

// `npm run test:demo`: the section 9 demo script end to end (phase 7 done-when; built web app, real OCR).
export default defineConfig({
  test: {
    ...E2E_TEST,
    include: ['test/e2e/demo.e2e-suite.ts'],
  },
});
