/**
 * The block registry contract. Written by hand before any block exists; the codec core,
 * every block file and the editor are built against it.
 *
 * One parser for everything: markdown is parsed with unified + remark-parse + remark-gfm
 * into mdast. The editor (Tiptap/ProseMirror) and, later, the PDF print renderer both
 * start from that mdast, so they can never disagree about structure (eg the ordered
 * lists in sample 02 that restart at 2, 3, 4 around unindented code fences).
 *
 * ProseMirror content is exchanged as plain JSON (`PMNode`), not prosemirror-model
 * instances, so the codec runs in Node with no editor and no DOM.
 *
 * Adding a block = one file in src/blocks/ + one line in src/blocks/index.ts.
 */
import type { Nodes, Parents, RootContent, PhrasingContent } from 'mdast';
import type { AnyExtension } from '@tiptap/core';

/** ProseMirror JSON, the shape `editor.getJSON()` returns and `setContent()` accepts. */
export interface PMMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  marks?: PMMark[];
  text?: string;
}

export interface PMDoc extends PMNode {
  type: 'doc';
  content: PMNode[];
}

/** Given to toPM(): converts children with the registry, carrying active marks inward. */
export interface ToPMContext {
  /** Convert all children of an mdast parent. `marks` are applied to produced text nodes. */
  children(node: Parents, marks?: PMMark[]): PMNode[];
  /** The original markdown source; with node.position, lets a block keep a raw slice. */
  source: string;
}

/** Given to fromPM(): converts children back with the registry. */
export interface FromPMContext {
  /** Convert block-level children (eg listItem content, blockquote content). */
  blocks(node: PMNode): RootContent[];
  /** Convert inline children, rebuilding nested mdast mark nodes (strong, emphasis, link...). */
  inline(node: PMNode): PhrasingContent[];
}

/**
 * A node type (block or inline) understood by both sides of the codec and the editor.
 * Field names are part of the pairing-round surface: extend, do not rename.
 */
export interface BlockDef {
  /** ProseMirror node name, eg 'heading', 'orderedList', 'image'. Unique. */
  name: string;
  /** mdast node types this block converts from, eg ['heading'] or ['list'] (by predicate). */
  mdast: readonly string[];
  /**
   * Optional finer match when several blocks share an mdast type,
   * eg list with ordered=true -> orderedList, a checked != null item -> taskItem.
   */
  match?(node: Nodes): boolean;
  toPM(node: Nodes, ctx: ToPMContext): PMNode | PMNode[];
  fromPM(node: PMNode, ctx: FromPMContext): RootContent | RootContent[];
  /** Tiptap extensions giving the node its editor behaviour. Must be importable in Node. */
  tiptap?: AnyExtension[];
  /** Later phases add: printCss, toHast (PDF), slash (slash menu entry). */
}

/** An inline mark (bold, italic, strike, code, link). mdast models these as wrapper nodes. */
export interface MarkDef {
  /** ProseMirror mark name, eg 'bold', 'link'. */
  name: string;
  /** mdast wrapper node type, eg 'strong', 'emphasis', 'delete', 'link'; 'inlineCode' is a leaf. */
  mdast: string;
  /** mdast node -> PM mark (attrs from the node, eg link href/title). */
  toMark(node: Nodes): PMMark;
  /** PM mark + already-converted children -> mdast node. For leaf marks (inlineCode), `text` is used. */
  fromMark(mark: PMMark, children: PhrasingContent[], text: string): PhrasingContent;
  tiptap?: AnyExtension[];
}

export function defineBlock(def: BlockDef): BlockDef {
  return def;
}

export function defineMark(def: MarkDef): MarkDef {
  return def;
}
