import { defineConfig } from 'vitest/config';
import { E2E_TEST } from './vitest.e2e.config';

// `npm run test:flow-editor`: the process-map acceptance story in the BUILT web app, under both
// reduced-motion preferences, at 1440 and 390 px. Fake AI is injected inside the suite only.
export default defineConfig({
  test: { ...E2E_TEST, include: ['test/e2e/flow-editor.e2e-suite.ts'] },
});
