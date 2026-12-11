/**
 * The mark registry. Adding a mark = one file in this folder + one line here.
 *
 * ORDER MATTERS: ProseMirror keeps a node's marks in schema order and `Node.check()` rejects
 * any other order. The codec sorts marks by position in this list, so it must match
 * `Object.keys(getSchema(extensions).marks)`; `test/extensions.test.ts` fails if it drifts.
 * (Link comes first because Tiptap's Link has priority 1000; the rest follow StarterKit,
 * then our own `code` mark, which is added after StarterKit.)
 */
import type { MarkDef } from '../define';
import { link } from './link';
import { bold } from './bold';
import { italic } from './italic';
import { strike } from './strike';
import { code } from './code';

export const marks: readonly MarkDef[] = [link, bold, italic, strike, code];
