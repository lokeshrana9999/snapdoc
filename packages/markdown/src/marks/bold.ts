import { defineMark } from '../define';

/** `**bold**`. Editor behaviour (Bold) comes from StarterKit, see ../extensions.ts. */
export const bold = defineMark({
  name: 'bold',
  mdast: 'strong',
  toMark: () => ({ type: 'bold' }),
  fromMark: (_mark, children) => ({ type: 'strong', children }),
});
