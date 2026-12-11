import type { Image as MdastImage } from 'mdast';
import Image from '@tiptap/extension-image';
import { defineBlock } from '../define';
import { node } from '../util';

/**
 * Image, an inline node (`inline: true`) that stays inside its paragraph so mdast
 * `paragraph > image` maps one to one. `src` is kept exactly as written (`./images/x.png`).
 */
export const image = defineBlock({
  name: 'image',
  mdast: ['image'],
  toPM(n) {
    const img = n as MdastImage;
    return node('image', { src: img.url, alt: img.alt ?? null, title: img.title ?? null });
  },
  fromPM(n) {
    const attrs = n.attrs ?? {};
    return {
      type: 'image',
      url: typeof attrs.src === 'string' ? attrs.src : '',
      alt: typeof attrs.alt === 'string' ? attrs.alt : '',
      title: typeof attrs.title === 'string' && attrs.title ? attrs.title : null,
    };
  },
  tiptap: [Image.configure({ inline: true, allowBase64: false })],
});
