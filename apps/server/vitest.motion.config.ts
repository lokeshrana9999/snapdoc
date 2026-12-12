import { defineConfig } from 'vitest/config';
import { E2E_TEST } from './vitest.e2e.config';

// `npm run test:motion`: the Trace motion, reduced-motion, keyboard, layout and 60 Hz frame-time
// gate in the BUILT web app (phase 7.5c). It also writes the restyled-app stills to test/out/.
export default defineConfig({
  test: { ...E2E_TEST, include: ['test/e2e/motion.e2e-suite.ts'] },
});
