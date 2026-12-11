import { defineMark } from '../define';

/** `~~strike~~` (GFM). Editor behaviour (Strike) comes from StarterKit. */
export const strike = defineMark({
  name: 'strike',
  mdast: 'delete',
  toMark: () => ({ type: 'strike' }),
  fromMark: (_mark, children) => ({ type: 'delete', children }),
});
