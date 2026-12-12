/** Boot: DATA_DIR (default <repo>/data), PORT (default 3000), samples seeded from <repo>/assignment/samples and the in-product docs from <repo>/docs/product. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { resolveDataDir } from './config.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

const dataDir = resolveDataDir(process.env.DATA_DIR, repoRoot);
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';

const app = buildApp({
  dataDir,
  seedDir: path.join(repoRoot, 'assignment', 'samples'),
  // snapdoc documents itself: the in-product docs ship as documents beside the samples.
  extraSeedDirs: [path.join(repoRoot, 'docs', 'product')],
  webDist: path.join(repoRoot, 'apps', 'web', 'dist'),
  logger: true,
  warmRenderer: process.env.SNAPDOC_WARM_RENDERER !== '0',
});

const shutdown = (): void => {
  void app.close().then(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// Started with an IPC channel (child_process.fork, eg by the load suite): a 'shutdown' message or
// a closed channel stops gracefully, closing Chromium too. Windows has no catchable SIGTERM for children.
if (process.send) {
  process.on('message', (message) => {
    if (message === 'shutdown') shutdown();
  });
  process.on('disconnect', shutdown);
}

app.listen({ port, host }).catch((err: unknown) => {
  app.log.error(err);
  process.exit(1);
});
