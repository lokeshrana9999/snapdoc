/**
 * The slash menu's rows. Each row is one entry here: a label, search words, and what it does to
 * the block the `/query` sits in (the `/query` text itself is removed first).
 */
import type { ChainedCommands, Editor } from '@tiptap/core';
import { TextSelection, type EditorState } from '@tiptap/pm/state';
import { isWritingSiteAfterRemoval } from '../ai/writingContext';
import { slashKey, type SlashMeta } from './state';
import { perfCount } from '../../perf';
import type { IconName } from '../../shell/Icon';

export interface SlashContext {
  /** Opens the image picker; chosen files upload and insert at the caret. */
  pickImage(): void;
  /** Opens the process-map chooser for the (now empty) line at `pos`. */
  openFlow(pos: number): void;
  /** Offered only while the provider and the editor both support writing. */
  aiAvailable?(): boolean;
  openWriting?(): void;
}

/** Where a menu is open: the state and the `/query` run `[from, to)` it would remove. */
export interface SlashSite {
  state: EditorState;
  from: number;
  to: number;
  /** True when inline AI is available (a provider is ready); AI rows are offered only then. */
  ai?: boolean;
}

export interface SlashCommand {
  id: string;
  label: string;
  hint: string;
  /** Name of the Trace icon shown at the start of the row. */
  glyph: IconName;
  keywords: string[];
  /** Offered only where this returns true. Absent means everywhere. */
  available?(site: SlashSite): boolean;
  apply(chain: ChainedCommands, ctx: SlashContext): ChainedCommands;
  /** Runs after the chain (for things outside the document, like a file picker). `pos` is where the `/query` was. */
  after?(ctx: SlashContext, pos: number): void;
}

/**
 * True when removing the `/query` would leave an empty paragraph that is a direct child of the
 * document: not in a list, quote or table, and with no other text or content on the line.
 */
export function isEmptyRootParagraphAfterRemoval({ state, from, to }: SlashSite): boolean {
  if (from < 0 || to < from || to > state.doc.content.size) return false;
  const $from = state.doc.resolve(from);
  return $from.depth === 1 && $from.parent.type.name === 'paragraph' && from === $from.start() && to === $from.end();
}

const cachedSites = new WeakMap<EditorState, { from: number; to: number; allowed: boolean }>();

export function canWriteAtSlashSite({ state, from, to }: SlashSite): boolean {
  const cached = cachedSites.get(state);
  if (cached && cached.from === from && cached.to === to) return cached.allowed;
  perfCount('slash:writingSite');
  const allowed = isWritingSiteAfterRemoval(state, from, to);
  cachedSites.set(state, { from, to, allowed });
  return allowed;
}

const writeWithAi: SlashCommand = {
  id: 'ai-write',
  label: 'Write with AI',
  hint: 'Draft at the cursor',
  glyph: 'ai',
  keywords: ['ai'],
  available: (site) => site.ai === true && canWriteAtSlashSite(site),
  apply: (chain) => chain,
};

export const slashCommands: SlashCommand[] = [
  { id: 'text', label: 'Text', hint: 'Plain paragraph', glyph: 'text', keywords: ['paragraph', 'plain', 'p'], apply: (c) => c.setParagraph() },
  { id: 'h1', label: 'Heading 1', hint: 'Big section title', glyph: 'text', keywords: ['title', 'h1', '#'], apply: (c) => c.setHeading({ level: 1 }) },
  { id: 'h2', label: 'Heading 2', hint: 'Section', glyph: 'text', keywords: ['subtitle', 'h2', '##'], apply: (c) => c.setHeading({ level: 2 }) },
  { id: 'h3', label: 'Heading 3', hint: 'Subsection', glyph: 'text', keywords: ['h3', '###'], apply: (c) => c.setHeading({ level: 3 }) },
  { id: 'bullet', label: 'Bulleted list', hint: 'Simple list', glyph: 'outline', keywords: ['ul', 'unordered', 'bullet', 'list'], apply: (c) => c.toggleBulletList() },
  { id: 'ordered', label: 'Numbered list', hint: 'Steps in order', glyph: 'step', keywords: ['ol', 'ordered', 'steps', 'list'], apply: (c) => c.toggleOrderedList() },
  { id: 'task', label: 'Task list', hint: 'Checkboxes', glyph: 'check', keywords: ['todo', 'checkbox', 'check', 'list'], apply: (c) => c.toggleTaskList() },
  { id: 'quote', label: 'Quote', hint: 'Blockquote', glyph: 'edit', keywords: ['blockquote', 'callout'], apply: (c) => c.toggleBlockquote() },
  { id: 'code', label: 'Code block', hint: 'Fenced code', glyph: 'source', keywords: ['code', 'fence', 'snippet', 'pre'], apply: (c) => c.setCodeBlock() },
  { id: 'table', label: 'Table', hint: '3 × 3 with header', glyph: 'rect', keywords: ['grid', 'table'], apply: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { id: 'divider', label: 'Divider', hint: 'Horizontal rule', glyph: 'blur', keywords: ['hr', 'rule', 'line', 'separator'], apply: (c) => c.setHorizontalRule() },
  { id: 'image', label: 'Image', hint: 'Upload a screenshot', glyph: 'image', keywords: ['picture', 'screenshot', 'photo', 'img'], apply: (c) => c, after: (ctx) => ctx.pickImage() },
  {
    id: 'flow',
    label: 'Flow',
    hint: 'Process map',
    glyph: 'map',
    keywords: ['diagram', 'flow', 'map', 'process', 'chart'],
    available: isEmptyRootParagraphAfterRemoval,
    apply: (c) => c,
    after: (ctx, pos) => ctx.openFlow(pos),
  },
  writeWithAi,
];

/**
 * Rows matching `query`, best first: label prefix, then a word of the label or a keyword with
 * that prefix, then anywhere in the label. Case-insensitive; an empty query lists everything.
 * With a `site`, rows that are not available there are left out.
 */
export function filterCommands(query: string, commands: SlashCommand[] = slashCommands, site?: SlashSite): SlashCommand[] {  if (site) commands = commands.filter((c) => !c.available || c.available(site));
  const q = query.trim().toLowerCase();
  if (!q) return commands;
  const rank = (c: SlashCommand): number => {
    const label = c.label.toLowerCase();
    if (label.startsWith(q)) return 0;
    if (label.split(/\s+/).some((w) => w.startsWith(q)) || c.keywords.some((k) => k.startsWith(q))) return 1;
    if (label.includes(q)) return 2;
    return -1;
  };
  return commands
    .map((c, i) => ({ c, i, r: rank(c) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.c);
}

/** Remove the `/query` text in `[from, to)` and apply the command to the block it was in. */
export function runSlashCommand(editor: Editor, command: SlashCommand, range: { from: number; to: number }, ctx: SlashContext): void {
  if (command.id === writeWithAi.id) {
    const { state, view } = editor;
    const active = slashKey.getState(state);
    if (!ctx.openWriting || !ctx.aiAvailable?.() || !view.editable || view.composing || !active
      || active.from !== range.from || !state.selection.empty || state.selection.head !== range.to
      || !canWriteAtSlashSite({ state, ...range })) return;
    const tr = state.tr.delete(range.from, range.to);
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, range.from))
      .setMeta('addToHistory', false).setMeta(slashKey, { close: true } satisfies SlashMeta));
    ctx.openWriting();
    return;
  }
  command.apply(editor.chain().focus().deleteRange(range), ctx).run();
  command.after?.(ctx, range.from);
}
