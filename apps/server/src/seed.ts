/**
 * Boot-time seeding.
 * 0. Leftover `.<id>.seeding-*` folders from an interrupted copy are removed.
 * 1. Every folder in seedDir without a matching data/docs/<id> is copied byte for byte into a temp
 *    sibling and renamed into place, so a crash never leaves a half-copied document.
 * 2. Every folder in data/docs is reconciled with its docs row (see loadDoc): new folders get rev 1,
 *    hand-edited files get rev + 1. A folder without document.md is broken: logged and skipped.
 * A second boot with nothing changed does nothing.
 */
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DocIdSchema } from '@snapdoc/contracts';
import { loadDoc, type AppContext } from './context.js';

const SEEDING = /^\..+\.seeding-[a-f0-9]+$/;

export function seedAndReconcile(ctx: AppContext, seedDir: string, warn: (msg: string) => void = () => {}): void {
  mkdirSync(ctx.docsDir, { recursive: true });
  for (const entry of readdirSync(ctx.docsDir, { withFileTypes: true })) {
    if (entry.isDirectory() && SEEDING.test(entry.name)) {
      rmSync(path.join(ctx.docsDir, entry.name), { recursive: true, force: true });
    }
  }

  if (existsSync(seedDir)) {
    for (const entry of readdirSync(seedDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !DocIdSchema.safeParse(entry.name).success) continue;
      const from = path.join(seedDir, entry.name);
      if (!existsSync(path.join(from, 'document.md'))) continue;
      const to = path.join(ctx.docsDir, entry.name);
      if (existsSync(to)) continue;
      const tmp = path.join(ctx.docsDir, `.${entry.name}.seeding-${randomBytes(4).toString('hex')}`);
      try {
        cpSync(from, tmp, { recursive: true, errorOnExist: true });
        renameSync(tmp, to);
      } catch (err) {
        rmSync(tmp, { recursive: true, force: true });
        throw err;
      }
    }
  }

  for (const entry of readdirSync(ctx.docsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !DocIdSchema.safeParse(entry.name).success) continue;
    if (!loadDoc(ctx, entry.name)) warn(`docs/${entry.name} has no document.md; skipping it`);
  }
}
