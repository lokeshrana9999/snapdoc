import type { Element, ElementContent, Root } from 'hast';
import { toHtml } from 'hast-util-to-html';
import { defaultHandlers, toHast, type Handlers } from 'mdast-util-to-hast';
import type { Parents, Paragraph } from 'mdast';
import { imageNameFromSrc } from '@snapdoc/contracts';
import { splitFrontmatter } from '../frontmatter';
import { normalizeSource, parseMarkdown } from '../parse';
import { PRINT_CSS } from './css';

export interface PrintHtmlOptions {
  title: string;
  imageUrl(name: string): string | undefined;
  fontCssUrl?: string;
}

function element(tagName: string, children: ElementContent[] = [], properties: Element['properties'] = {}): Element {
  return { type: 'element', tagName, properties, children };
}

function imageParagraph(node: { type: string } | undefined): node is Paragraph {
  if (node?.type !== 'paragraph') return false;
  const { children } = node as Paragraph;
  return children.length === 1 && (children[0]?.type === 'image' || children[0]?.type === 'imageReference');
}

function printTree(markdown: string): Root {
  const source = normalizeSource(markdown);
  const tree = parseMarkdown(splitFrontmatter(source)?.body ?? source);
  const captions = new Map<Paragraph, Paragraph>();
  const moved = new Set<Paragraph>();

  function groupCaptions(parent: Parents): void {
    for (let index = 0; index < parent.children.length; index++) {
      const node = parent.children[index]!;
      const next = parent.children[index + 1];
      if (imageParagraph(node) && next?.type === 'paragraph' && isCaption(next)) {
        captions.set(node, next);
        moved.add(next);
      }
      if ('children' in node) groupCaptions(node);
    }
  }
  groupCaptions(tree);

  const handlers: Handlers = {
    paragraph(state, node: Paragraph) {
      if (moved.has(node)) return;
      if (imageParagraph(node)) {
        const children = state.all(node);
        const caption = captions.get(node);
        if (caption) children.push(element('figcaption', state.all(caption)));
        return element('figure', children);
      }
      return defaultHandlers.paragraph(state, node);
    },
    html: (_state, node) => ({ type: 'text', value: node.value }),
  };
  return toHast(tree, { handlers }) as Root;
}

function isCaption(node: Paragraph): boolean {
  return node.children.length === 1 && node.children[0]?.type === 'emphasis';
}

function* elements(tree: Root | Element): Generator<Element> {
  for (const child of tree.children) {
    if (child.type !== 'element') continue;
    yield child;
    yield* elements(child);
  }
}

function imageName(node: Element): string | null {
  const src = node.properties.src;
  if (typeof src !== 'string') return null;
  try {
    return imageNameFromSrc(src);
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}

export function referencedPrintImages(markdown: string): string[] {
  const names = new Set<string>();
  for (const node of elements(printTree(markdown))) {
    if (node.tagName !== 'img') continue;
    const name = imageName(node);
    if (name) names.add(name);
  }
  return [...names];
}

/** Render semantic HTML locally. The caller supplies URLs for document assets. */
export async function toPrintHtml(markdown: string, options: PrintHtmlOptions): Promise<string> {
  const tree = printTree(markdown);
  for (const node of elements(tree)) {
    if (node.tagName === 'img') {
      const name = imageName(node);
      const url = name ? options.imageUrl(name) : undefined;
      if (url) node.properties.src = url;
      else Object.assign(node, element('span', [{ type: 'text', value: String(node.properties.alt ?? '') }]));
    } else if (node.tagName === 'input') {
      const checked = node.properties.checked === true;
      Object.assign(node, element('span', [], {
        className: checked ? ['task-glyph', 'checked'] : ['task-glyph'],
        role: 'img', ariaLabel: checked ? 'Completed' : 'Incomplete',
      }));
    } else if (node.tagName === 'a') {
      const href = String(node.properties.href);
      if (!/^(?:https?:|mailto:|#)/i.test(href)) delete node.properties.href;
    } else if (node.tagName === 'pre') {
      const code = node.children[0];
      const text = code?.type === 'element' ? code.children[0] : undefined;
      if (code?.type !== 'element' || text?.type !== 'text') continue;
      const source = text.value.replace(/\n$/, '');
      const language = String(code.properties.className ?? '').replace(/^language-/, '').toLowerCase();
      if (language) {
        const { bundledLanguages, codeToHast } = await import('shiki');
        if (Object.hasOwn(bundledLanguages, language)) {
          const highlighted = (await codeToHast(source, { lang: language, theme: 'github-light' })).children[0];
          if (highlighted?.type === 'element') {
            node.children = highlighted.children;
            node.properties.className = ['shiki', 'github-light'];
          }
        }
      }
      if (source.split('\n').length <= 12) {
        node.properties.className = [...(node.properties.className as string[] ?? []), 'short-code'];
      }
    }
  }
  const head = [
    element('meta', [], { charSet: 'utf-8' }),
    element('title', [{ type: 'text', value: options.title }]),
    element('style', [{ type: 'text', value: PRINT_CSS }]),
  ];
  if (options.fontCssUrl) head.push(element('link', [], { rel: ['stylesheet'], href: options.fontCssUrl }));
  const body = element('body');
  body.children = tree.children.filter((child): child is ElementContent => child.type !== 'doctype');
  return '<!doctype html>' + toHtml(element('html', [element('head', head), body], { lang: 'en' }));
}
