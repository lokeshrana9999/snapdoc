import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import type { TestProjectInlineConfiguration } from 'vitest/config';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

/**
 * `npm run test:roundtrip` (the `codec` project) must not need Playwright, so the browser
 * provider is imported only when the `editor` project is asked for (`--project editor`).
 * Without a `--project` flag both run, as before.
 *
 * Dev dependencies the editor project needs (declared in the root or this package, never
 * by hoisting luck): `@vitest/browser-playwright`, `playwright`.
 */
const args = process.argv.join(' ');
const asked = [...args.matchAll(/--project[= ]+(\w+)/g)].map((m) => m[1]);
const wantsEditor = asked.length === 0 || asked.includes('editor');

const codec: TestProjectInlineConfiguration = {
  // The codec: pure Node, no DOM.
  test: {
    name: 'codec',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    exclude: ['test/**/*.browser.test.ts', '**/node_modules/**'],
  },
};

async function editorProject(): Promise<TestProjectInlineConfiguration> {
  const { playwright } = await import('@vitest/browser-playwright');
  return {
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
  };
}

export default defineConfig({
  test: {
    projects: wantsEditor ? [codec, await editorProject()] : [codec],
  },
});
