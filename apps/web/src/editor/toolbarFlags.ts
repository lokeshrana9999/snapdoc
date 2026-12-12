/**
 * Which toolbar buttons show as pressed, worked out in one pass over the selection.
 *
 * The answers are exactly Tiptap's `editor.isActive(name, attrs)` (the 14 calls the toolbar used
 * to make, each walking the selection on its own): a mark is active when it covers the whole
 * selection (a caret reads the stored marks), a node when nodes of that type cover the whole
 * selection (a caret reads its ancestors). `toolbarFlags.test.ts` checks them against `isActive`.
 */
import type { MarkType, Node as PMNode } from '@tiptap/pm/model';
import type { EditorState } from '@tiptap/pm/state';

export interface ToolbarFlags {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  link: boolean;
  h1: boolean;
  h2: boolean;
  h3: boolean;
  bullet: boolean;
  ordered: boolean;
  task: boolean;
  quote: boolean;
  codeBlock: boolean;
  table: boolean;
}

export const NO_FLAGS: ToolbarFlags = {
  bold: false, italic: false, strike: false, code: false, link: false,
  h1: false, h2: false, h3: false,
  bullet: false, ordered: false, task: false, quote: false, codeBlock: false, table: false,
};

const MARKS = [
  ['bold', 'bold'],
  ['italic', 'italic'],
  ['strike', 'strike'],
  ['code', 'code'],
  ['link', 'link'],
] as const;

const NODES = [
  ['bulletList', 'bullet'],
  ['orderedList', 'ordered'],
  ['taskList', 'task'],
  ['blockquote', 'quote'],
  ['codeBlock', 'codeBlock'],
  ['table', 'table'],
] as const;

type MarkFlag = (typeof MARKS)[number][1];
type NodeFlag = (typeof NODES)[number][1];

export function flagsEqual(a: ToolbarFlags, b: ToolbarFlags): boolean {
  return (
    Object.is(a.bold, b.bold) && Object.is(a.italic, b.italic) && Object.is(a.strike, b.strike) && Object.is(a.code, b.code) &&
    Object.is(a.link, b.link) && Object.is(a.h1, b.h1) && Object.is(a.h2, b.h2) && Object.is(a.h3, b.h3) &&
    Object.is(a.bullet, b.bullet) && Object.is(a.ordered, b.ordered) && Object.is(a.task, b.task) && Object.is(a.quote, b.quote) &&
    Object.is(a.codeBlock, b.codeBlock) && Object.is(a.table, b.table)
  );
}

/**
 * The flags for `state`. When `previous` has the same values it is returned itself, so the
 * caller can compare with `Object.is` and skip a render.
 */
export function toolbarFlags(state: EditorState, previous?: ToolbarFlags | null): ToolbarFlags {
  const next = compute(state);
  return previous && flagsEqual(previous, next) ? previous : next;
}

function compute(state: EditorState): ToolbarFlags {
  const { selection, doc, schema } = state;
  const { from, to, empty } = selection;
  const flags: ToolbarFlags = { ...NO_FLAGS };

  // Nodes: one walk. Per type, the length of selection each node of that type covers.
  const nodeCover: Record<NodeFlag | 'h1' | 'h2' | 'h3', number> = { bullet: 0, ordered: 0, task: 0, quote: 0, codeBlock: 0, table: 0, h1: 0, h2: 0, h3: 0 };
  const nodeSeen: Record<NodeFlag | 'h1' | 'h2' | 'h3', boolean> = { bullet: false, ordered: false, task: false, quote: false, codeBlock: false, table: false, h1: false, h2: false, h3: false };
  const nodeFlagOf = new Map<string, NodeFlag>();
  for (const [name, flag] of NODES) if (schema.nodes[name]) nodeFlagOf.set(name, flag);
  const hasHeading = Boolean(schema.nodes.heading);
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isText) return;
    const covered = Math.min(to, pos + node.nodeSize) - Math.max(from, pos);
    const flag = nodeFlagOf.get(node.type.name);
    if (flag) {
      nodeCover[flag] += covered;
      nodeSeen[flag] = true;
    } else if (hasHeading && node.type.name === 'heading') {
      const level = headingKey(node);
      if (level) {
        nodeCover[level] += covered;
        nodeSeen[level] = true;
      }
    }
  });
  const selected = to - from;
  for (const key of Object.keys(nodeCover) as Array<keyof typeof nodeCover>) {
    flags[key] = empty ? nodeSeen[key] : nodeCover[key] >= selected;
  }

  // Marks.
  if (empty) {
    const marks = state.storedMarks || selection.$from.marks();
    for (const [name, flag] of MARKS) {
      const type = schema.marks[name];
      flags[flag] = Boolean(type) && marks.some((mark) => mark.type.name === name);
    }
    return flags;
  }

  const types: Array<{ flag: MarkFlag; type: MarkType; selection: number; matched: number; excluded: number }> = [];
  for (const [name, flag] of MARKS) {
    const type = schema.marks[name];
    if (type) types.push({ flag, type, selection: 0, matched: 0, excluded: 0 });
  }
  for (const { $from, $to } of selection.ranges) {
    const rangeFrom = $from.pos;
    const rangeTo = $to.pos;
    doc.nodesBetween(rangeFrom, rangeTo, (node, pos, parent) => {
      if (!node.isText && !node.marks.length) return;
      const range = Math.min(rangeTo, pos + node.nodeSize) - Math.max(rangeFrom, pos);
      for (const t of types) {
        // Text inside a node whose schema disallows this mark does not count for it.
        if ((parent?.inlineContent && !parent.type.allowsMarkType(t.type)) || (node.inlineContent && !node.type.allowsMarkType(t.type))) continue;
        t.selection += range;
        for (const mark of node.marks) {
          if (mark.type === t.type) t.matched += range;
          else if (mark.type.excludes(t.type)) t.excluded += range;
        }
      }
    });
  }
  for (const t of types) {
    if (t.selection === 0) continue;
    const range = t.matched > 0 ? t.matched + t.excluded : t.matched;
    flags[t.flag] = range >= t.selection;
  }
  return flags;
}

function headingKey(node: PMNode): 'h1' | 'h2' | 'h3' | null {
  const level: unknown = node.attrs.level;
  return level === 1 ? 'h1' : level === 2 ? 'h2' : level === 3 ? 'h3' : null;
}
