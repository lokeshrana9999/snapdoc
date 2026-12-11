import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig({
  test: {
    projects: [
      {
        // The codec: pure Node, no DOM. This is `npm run test:roundtrip`.
        test: {
          name: 'codec',
          environment: 'node',
          include: ['test/**/*.test.ts'],
          exclude: ['test/**/*.browser.test.ts', '**/node_modules/**'],
        },
      },
      {
        // The same documents through a real Tiptap editor in Chromium (`npm run test:editor`).
        server: { fs: { allow: [repoRoot] } },
        test: {
          name: 'editor',
          include: ['test/**/*.browser.test.ts'],
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
