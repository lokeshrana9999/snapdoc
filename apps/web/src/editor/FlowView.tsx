import { createElement, useMemo, type ReactNode } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { SCENE_ATTRS, SCENE_TAGS, parse, scene, type SceneElement, type SceneText } from '@snapdoc/flow';

const TAGS: readonly string[] = SCENE_TAGS;
const ATTRS: readonly string[] = SCENE_ATTRS;

/** SVG attribute spelling to React prop name: `stroke-width` -> `strokeWidth`; `aria-*`, `data-*` and `viewBox` stay. */
function propName(attr: string): string {
  if (attr.startsWith('aria-') || attr.startsWith('data-')) return attr;
  return attr.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

/**
 * The scene tree as React elements. Only allowlisted tags and attributes get through, and text
 * goes in as React text children (escaped by React), never as markup.
 */
function SceneSvg({ node }: { node: SceneElement | SceneText }): ReactNode {
  if (node.tag === '#text') return node.value;
  if (!TAGS.includes(node.tag)) throw new Error(`scene tag not allowed: ${String(node.tag)}`);
  const props: Record<string, unknown> = {};
  for (const [attr, value] of Object.entries(node.attrs)) {
    if (!ATTRS.includes(attr)) throw new Error(`scene attribute not allowed: ${attr}`);
    props[propName(attr)] = value;
  }
  return createElement(
    node.tag,
    props,
    ...node.children.map((child, index) => createElement(SceneSvg, { key: index, node: child })),
  );
}

type Shown = { kind: 'scene'; root: SceneElement } | { kind: 'raw'; message: string };

/** Never throws: anything that is not a drawable diagram falls back to the source as written. */
function show(source: string): Shown {
  try {
    const result = parse(source);
    if (!result.ok) {
      const first = result.errors[0] ?? 'not a valid diagram';
      return { kind: 'raw', message: result.reason === 'version' ? 'needs a newer Snapdoc' : first };
    }
    return { kind: 'scene', root: scene(result.graph, { palette: 'screen' }) };
  } catch (error) {
    return { kind: 'raw', message: error instanceof Error ? error.message : 'could not draw this diagram' };
  }
}

/** A `snapdoc-flow` fence: a read-only preview of the process map, or the source kept as written. */
export function FlowBlockView({ node, selected }: ReactNodeViewProps) {
  const source = String(node.attrs.source ?? '');
  const shown = useMemo(() => show(source), [source]);
  return (
    <NodeViewWrapper
      className={`flow-view${selected ? ' ProseMirror-selectednode' : ''}`}
      contentEditable={false}
      data-flow={shown.kind}
    >
      {shown.kind === 'scene' ? (
        <SceneSvg node={shown.root} />
      ) : (
        <>
          <span className="flow-tag">Process map (kept as written): {shown.message}</span>
          <pre className="flow-source">{source}</pre>
        </>
      )}
    </NodeViewWrapper>
  );
}
