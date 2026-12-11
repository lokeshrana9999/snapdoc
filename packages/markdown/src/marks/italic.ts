import { defineMark } from '../define';

/** `*italic*` (written with asterisks). Editor behaviour (Italic) comes from StarterKit. */
export const italic = defineMark({
  name: 'italic',
  mdast: 'emphasis',
  toMark: () => ({ type: 'italic' }),
  fromMark: (_mark, children) => ({ type: 'emphasis', children }),
});
