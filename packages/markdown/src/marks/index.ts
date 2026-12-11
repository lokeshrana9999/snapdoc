/** The mark registry. Adding a mark = one file in this folder + one line here. */
import type { MarkDef } from '../define';
import { bold } from './bold';
import { italic } from './italic';
import { strike } from './strike';
import { code } from './code';
import { link } from './link';

export const marks: readonly MarkDef[] = [bold, italic, strike, code, link];
