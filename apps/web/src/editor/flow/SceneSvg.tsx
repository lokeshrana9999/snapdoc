import { createElement, type ReactNode } from 'react';
import { SCENE_ATTRS, SCENE_TAGS, type SceneElement, type SceneText } from '@snapdoc/flow';

const TAGS: readonly string[] = SCENE_TAGS;
const ATTRS: readonly string[] = SCENE_ATTRS;

/** SVG attribute spelling to React prop name: `stroke-width` -> `strokeWidth`; `aria-*`, `data-*` and `viewBox` stay. */
function propName(attr: string): string {
  if (attr.startsWith('aria-') || attr.startsWith('data-')) return attr;
  return attr.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

/**
 * The scene tree as React elements. Only allowlisted tags and attributes get through, and text
 * goes in as React text children (escaped by React), never as markup. `extra` adds props to the
 * root `svg` only (eg a ref or `data-flow-canvas`), so interactive layers can sit on top without
 * the scene itself ever carrying handlers.
 */
export function SceneSvg({ node, extra }: { node: SceneElement | SceneText; extra?: Record<string, unknown> }): ReactNode {
  if (node.tag === '#text') return node.value;
  if (!TAGS.includes(node.tag)) throw new Error(`scene tag not allowed: ${String(node.tag)}`);
  const props: Record<string, unknown> = {};
  for (const [attr, value] of Object.entries(node.attrs)) {
    if (!ATTRS.includes(attr)) throw new Error(`scene attribute not allowed: ${attr}`);
    props[propName(attr)] = value;
  }
  if (node.tag === 'svg' && extra) Object.assign(props, extra);
  return createElement(
    node.tag,
    props,
    ...node.children.map((child, index) => createElement(SceneSvg, { key: index, node: child })),
  );
}
