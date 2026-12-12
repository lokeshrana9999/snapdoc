import type { Element, ElementContent, Root } from 'hast';
import { toHtml } from 'hast-util-to-html';
import { defaultHandlers, toHast, type Handlers } from 'mdast-util-to-hast';
import type { Code, Parents, Paragraph } from 'mdast';
import { imageNameFromSrc } from '@snapdoc/contracts';
import { FLOW_LANG, SCENE_ATTRS, SCENE_TAGS, parse, scene, type SceneElement } from '@snapdoc/flow';
import { splitFrontmatter } from '../frontmatter';
import { normalizeSource, parseMarkdown } from '../parse';
import { printCss, type PrintMeta } from './css';

export { footerText, type PrintMeta } from './css';

export interface PrintHtmlOptions {
  title: string;
  imageUrl(name: string): string | undefined;
  fontCssUrl?: string;
  /**
   * Paper metadata frozen with an export job. With it the page gets a brand line, a title block
   * (owner, version, date) and a footer "<brand> · <title> · <revision> · <date> — Page X of Y";
   * without it the footer is "Page X of Y" alone.
   */
  meta?: PrintMeta;
}

function element(tagName: string, children: ElementContent[] = [], properties: Element['properties'] = {}): Element {
  return { type: 'element', tagName, properties, children };
}

const SCENE_TAG_SET: ReadonlySet<string> = new Set(SCENE_TAGS);
const SCENE_ATTR_SET: ReadonlySet<string> = new Set(SCENE_ATTRS);

/**
 * Map a flow scene tree to HAST, one node for one node. Only allowlisted tags and attributes
 * get through (anything else is a bug in the scene, so it throws); text is always a text node,
 * which the serializer escapes. Attribute names keep their SVG spelling (`stroke-width`,
 * `viewBox`): hast-util-to-html looks properties up by name or attribute and writes the
 * attribute form, so no camelCase translation is needed.
 */
export function sceneToHast(node: SceneElement): Element {
  if (!SCENE_TAG_SET.has(node.tag)) throw new Error(`flow scene: tag "${node.tag}" is not allowed`);
  const properties: Element['properties'] = {};
  for (const [name, value] of Object.entries(node.attrs)) {
    if (!SCENE_ATTR_SET.has(name)) throw new Error(`flow scene: attribute "${name}" is not allowed`);
    if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`flow scene: attribute "${name}" is not a string or number`);
    properties[name] = value;
  }
  const children = node.children.map((child): ElementContent =>
    child.tag === '#text' ? { type: 'text', value: child.value } : sceneToHast(child));
  return element(node.tag, children, properties);
}

/** The paper-palette diagram figure for a `snapdoc-flow` body, or null when it is not a valid version 1 diagram. */
function flowFigure(source: string): Element | null {
  try {
    const parsed = parse(source);
    if (!parsed.ok) return null;
    return element('figure', [sceneToHast(scene(parsed.graph, { palette: 'paper', title: 'Process map' }))], { className: ['flow'] });
  } catch {
    // A layout or scene failure must never fail the export: the source prints as code instead.
    return null;
  }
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
    // Before Shiki: a valid diagram becomes vector SVG; everything else (invalid, future version,
    // fence metadata, ordinary code) takes the default handler. `snapdoc-flow` is not a bundled
    // Shiki language, so a fallback block stays escaped plain code.
    code(state, node: Code) {
      const figure = node.lang === FLOW_LANG && !node.meta ? flowFigure(node.value) : null;
      return figure ?? defaultHandlers.code(state, node);
    },
    html: (_state, node) => ({ type: 'text', value: node.value }),
  };
  return toHast(tree, { handlers }) as Root;
}

function isCaption(node: Paragraph): boolean {
  return node.children.length === 1 && node.children[0]?.type === 'emphasis';
}

const textNode = (value: string): ElementContent => ({ type: 'text', value });

/**
 * The brand line, then the title block. The block sits under the document's own title when that
 * is its first element; otherwise it carries the title itself (a plain paragraph, so it never
 * becomes a heading or a bookmark).
 */
function paperBlocks(children: ElementContent[], meta: PrintMeta): ElementContent[] {
  const field = (label: string, value: string) => element('div', [element('small', [textNode(label)]), textNode(value)]);
  const details = element('div', [
    field('Owner', meta.owner), field('Version', meta.revision), field('Updated', meta.date),
  ], { className: ['doc-meta'] });
  const brand = element('p', [textNode(meta.brand)], { className: ['brand-line'] });
  const first = children.findIndex((child) => child.type === 'element');
  const top = first === -1 ? undefined : children[first];
  if (top?.type === 'element' && top.tagName === 'h1') {
    return [brand, ...children.slice(0, first + 1), details, ...children.slice(first + 1)];
  }
  return [brand, element('p', [textNode(meta.title)], { className: ['doc-title'] }), details, ...children];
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
    element('style', [{ type: 'text', value: printCss(options.meta) }]),
  ];
  if (options.fontCssUrl) head.push(element('link', [], { rel: ['stylesheet'], href: options.fontCssUrl }));
  const body = element('body');
  body.children = tree.children.filter((child): child is ElementContent => child.type !== 'doctype');
  if (options.meta) body.children = paperBlocks(body.children, options.meta);
  return '<!doctype html>' + toHtml(element('html', [element('head', head), body], { lang: 'en' }));
}
