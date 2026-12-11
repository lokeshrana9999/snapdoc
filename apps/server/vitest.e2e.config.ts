import { defineConfig } from 'vitest/config';

// Browser end-to-end suites: serve the BUILT web app (npm run build first) and drive it with
// the playwright library. One suite file at a time; every suite boots its own server and
// data dir.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/e2e/*.e2e-suite.ts'],
    testTimeout: 180_000,
    hookTimeout: 120_000,
    maxWorkers: 1,
    fileParallelism: false,
  },
});
