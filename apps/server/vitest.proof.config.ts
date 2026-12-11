import { defineConfig } from 'vitest/config';

/** Real-Chromium proof suites: determinism, load and chaos. One at a time, generous timeouts. */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/proof/*.proof-suite.ts'],
    testTimeout: 360_000,
    hookTimeout: 120_000,
    maxWorkers: 1,
    fileParallelism: false,
  },
});
