import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { Renderer } from '../src/ports.js';
import type { ExportQueueOptions } from '../src/services/export-queue.js';

export const SEED_DIR = fileURLToPath(new URL('../../../assignment/samples/', import.meta.url));
export const DOC1 = '01-sso-onboarding-guide';
export const DOC2 = '02-webhook-delivery-runbook';
export const DOC3 = '03-checkout-visual-audit';

export const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');

export interface TestEnv {
  app: FastifyInstance;
  dataDir: string;
  /** Boot a second app on the same data dir (closes the first). */
  reboot: () => Promise<FastifyInstance>;
  docFile: (id: string) => string;
  /** Read-only view of the database for assertions. */
  query: <T>(sql: string, ...params: unknown[]) => T[];
  close: () => Promise<void>;
}

export async function makeEnv(
  opts: { webDist?: string; renderer?: Renderer; queue?: ExportQueueOptions; extraSeedDirs?: string[] } = {},
): Promise<TestEnv> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-test-'));
  const env: TestEnv = {
    app: buildApp({
      dataDir, seedDir: SEED_DIR, extraSeedDirs: opts.extraSeedDirs, webDist: opts.webDist, renderer: opts.renderer, queue: opts.queue,
    }),
    dataDir,
    reboot: async () => {
      await env.app.close();
      env.app = buildApp({
        dataDir, seedDir: SEED_DIR, extraSeedDirs: opts.extraSeedDirs, webDist: opts.webDist, renderer: opts.renderer, queue: opts.queue,
      });
      await env.app.ready();
      return env.app;
    },
    docFile: (id) => path.join(dataDir, 'docs', id, 'document.md'),
    query: <T>(sql: string, ...params: unknown[]): T[] => {
      const db = new Database(path.join(dataDir, 'app.db'), { readonly: true });
      try {
        return db.prepare(sql).all(...params) as T[];
      } finally {
        db.close();
      }
    },
    close: async () => {
      await env.app.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
  await env.app.ready();
  return env;
}

/** path -> sha256 for every file under a folder, for before/after comparisons. */
export function hashTree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(root, p).replaceAll('\\', '/')] = sha(readFileSync(p));
    }
  };
  walk(root);
  return out;
}

export function mtimeMs(file: string): number {
  return statSync(file).mtimeMs;
}

export function sampleImage(docId: string, name: string): Buffer {
  return readFileSync(path.join(SEED_DIR, docId, 'images', name));
}

/** 1x1 PNG and GIF. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
export const TINY_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

export const ifMatch = (rev: number): Record<string, string> => ({ 'if-match': `"${rev}"` });
