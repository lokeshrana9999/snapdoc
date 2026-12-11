import path from 'node:path';

/** A relative DATA_DIR is relative to the repo root, not to whatever cwd the server was started from. */
export function resolveDataDir(envValue: string | undefined, repoRoot: string): string {
  return path.resolve(repoRoot, envValue && envValue.length > 0 ? envValue : 'data');
}
