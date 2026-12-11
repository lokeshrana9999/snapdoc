import type { Link, PhrasingContent } from 'mdast';
import { defineMark } from '../define';
import { fidelityAttributes } from '../fidelity';
import { formOf, setForm } from '../parse';

function onlyText(children: PhrasingContent[]): string | null {
  const first = children[0];
  return children.length === 1 && first?.type === 'text' ? first.value : null;
}

/**
 * Does `text` still read as the url it came from? Only then may a `<url>` or bare-url form be
 * written back; once the link text is edited it becomes a normal `[text](url)`.
 */
function showsUrl(text: string, href: string, form: unknown): boolean {
  if (form === 'angle') return text === href || `mailto:${text}` === href;
  if (form === 'bare') return text === href || `http://${text}` === href || `mailto:${text}` === href;
  return false;
}

/**
 * Link. Attributes: `href`, `title`, and `form` (`angle` for `<https://x>`, `bare` for a
 * literal autolink) so those two spellings survive. Editor behaviour (Link) comes from
 * StarterKit; this adds the non-rendered `form`.
 */
export const link = defineMark({
  name: 'link',
  mdast: 'link',
  toMark(n) {
    const l = n as Link;
    return { type: 'link', attrs: { href: l.url, title: l.title ?? null, form: formOf(l).form ?? null } };
  },
  fromMark(mark, children) {
    const attrs = mark.attrs ?? {};
    const href = typeof attrs.href === 'string' ? attrs.href : '';
    const title = typeof attrs.title === 'string' && attrs.title ? attrs.title : null;
    const out: Link = { type: 'link', url: href, title, children };
    const text = onlyText(children);
    if (!title && text !== null && showsUrl(text, href, attrs.form)) {
      setForm(out, { form: attrs.form as 'angle' | 'bare' });
    }
    return out as PhrasingContent;
  },
  tiptap: [fidelityAttributes('link', ['link'], { form: null })],
});
