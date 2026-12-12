import path from 'node:path';

/** A relative DATA_DIR is relative to the repo root, not to whatever cwd the server was started from. */
export function resolveDataDir(envValue: string | undefined, repoRoot: string): string {
  return path.resolve(repoRoot, envValue && envValue.length > 0 ? envValue : 'data');
}

/** Document owner printed on every PDF when SNAPDOC_OWNER is unset or blank. */
export const DEFAULT_OWNER = 'Local workspace';
const OWNER_MAX = 80;

/** SNAPDOC_OWNER (whitespace collapsed, at most 80 characters), else "Local workspace". */
export function resolveOwner(envValue: string | undefined): string {
  const owner = [...(envValue ?? '').replace(/\s+/g, ' ').trim()].slice(0, OWNER_MAX).join('').trim();
  return owner.length > 0 ? owner : DEFAULT_OWNER;
}

/** The owner of exports in this process. Read when an export is accepted, then frozen with the job. */
export function configuredOwner(env: NodeJS.ProcessEnv = process.env): string {
  return resolveOwner(env['SNAPDOC_OWNER']);
}
