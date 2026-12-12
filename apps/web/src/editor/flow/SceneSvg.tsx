import { createElement, Fragment, memo, type ReactNode } from 'react';
import { SCENE_ATTRS, SCENE_TAGS, type SceneElement, type SceneText } from '@snapdoc/flow';

const TAGS: ReadonlySet<string> = new Set(SCENE_TAGS);
const ATTRS: ReadonlySet<string> = new Set(SCENE_ATTRS);

const propNames = new Map<string, string>();

/** SVG attribute spelling to React prop name: `stroke-width` -> `strokeWidth`; `aria-*`, `data-*` and `viewBox` stay. */
function propName(attr: string): string {
  let name = propNames.get(attr);
  if (name === undefined) {
    name = attr.startsWith('aria-') || attr.startsWith('data-') ? attr : attr.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    propNames.set(attr, name);
  }
  return name;
}

function propsOf(node: SceneElement): Record<string, unknown> {
  if (!TAGS.has(node.tag)) throw new Error(`scene tag not allowed: ${String(node.tag)}`);
  const props: Record<string, unknown> = {};
  for (const [attr, value] of Object.entries(node.attrs)) {
    if (!ATTRS.has(attr)) throw new Error(`scene attribute not allowed: ${attr}`);
    props[propName(attr)] = value;
  }
  return props;
}

/** One element and everything under it, as plain function calls: one React component for the whole drawing, not one per tag. */
function renderNode(node: SceneElement | SceneText): ReactNode {
  if (node.tag === '#text') return node.value;
  return createElement(node.tag, propsOf(node), ...node.children.map(renderNode));
}

/** The immutable children of the root: a scene tree is built once per layout, so this renders once per tree. */
const SceneChildren = memo(function SceneChildren({ nodes }: { nodes: readonly (SceneElement | SceneText)[] }) {
  // Spread, not an array: static children need no keys.
  return createElement(Fragment, null, ...nodes.map(renderNode));
});

/**
 * The scene tree as React elements. Only allowlisted tags and attributes get through, and text
 * goes in as React text children (escaped by React), never as markup. `extra` adds props to the
 * root `svg` only (eg a ref or `data-flow-canvas`), so interactive layers can sit on top without
 * the scene itself ever carrying handlers.
 *
 * Memoised on (node, extra): callers keep both stable (the tree per layout, `extra` per
 * dragging / connecting flag), so selecting, pressing or reporting status never walks the scene
 * again, and a flag change re-renders only the root `svg`, not its children.
 */
export const SceneSvg = memo(function SceneSvg({ node, extra }: { node: SceneElement | SceneText; extra?: Record<string, unknown> }): ReactNode {
  if (node.tag === '#text') return node.value;
  const props = propsOf(node);
  if (node.tag === 'svg' && extra) Object.assign(props, extra);
  return createElement(node.tag, props, createElement(SceneChildren, { nodes: node.children }));
});
