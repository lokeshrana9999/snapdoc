import { defineConfig } from 'vitest/config';

// Browser end-to-end suites: serve the BUILT web app (npm run build first) and drive it with
// the playwright library. One suite file at a time; every suite boots its own server and
// data dir. Version history and smart redaction have their own verify suites
// (vitest.history.config.ts, vitest.redact.config.ts).
export const E2E_TEST = {
  environment: 'node',
  testTimeout: 180_000,
  hookTimeout: 120_000,
  maxWorkers: 1,
  fileParallelism: false,
} as const;

export default defineConfig({
  test: {
    ...E2E_TEST,
    include: ['test/e2e/*.e2e-suite.ts'],
    exclude: ['test/e2e/history.e2e-suite.ts', 'test/e2e/redact.e2e-suite.ts', 'test/e2e/demo.e2e-suite.ts', 'test/e2e/flow-editor.e2e-suite.ts', 'test/e2e/motion.e2e-suite.ts', 'test/e2e/refresh.e2e-suite.ts', 'test/e2e/privacy.e2e-suite.ts', 'test/e2e/product-shots.e2e-suite.ts', 'test/e2e/product-docs.e2e-suite.ts', '**/node_modules/**'],
  },
});
