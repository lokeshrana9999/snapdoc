import { defineConfig } from 'vitest/config';

// Unit tests (default include: *.test.ts). Most build a real Fastify app on SQLite; they take
// under 1 s alone but can pass 5 s while every file imports at once on a loaded machine.
export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
