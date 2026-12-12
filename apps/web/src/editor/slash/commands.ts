/**
 * The slash menu's rows. Each row is one entry here: a label, search words, and what it does to
 * the block the `/query` sits in (the `/query` text itself is removed first).
 */
import type { ChainedCommands, Editor } from '@tiptap/core';
import { TextSelection, type EditorState } from '@tiptap/pm/state';
import type { AiTransformFeature } from '@snapdoc/contracts';
import { ineligibleReason } from '../ai/selection';
import { perfCount } from '../../perf';
import type { IconName } from '../../shell/Icon';

export interface SlashContext {
  /** Opens the image picker; chosen files upload and insert at the caret. */
  pickImage(): void;
  /** Opens the process-map chooser for the (now empty) line at `pos`. */
  openFlow(pos: number): void;
  /** Runs an inline AI action on the current selection (the toolbar AI menu's path). Absent: AI is off. */
  runAi?(feature: AiTransformFeature): void;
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

/**
 * Select the whole text of the block the caret is in (the `/query` already removed). The space
 * typed before the `/` to open the menu after a word is removed with it, so the block keeps the
 * text it had and the selection covers the complete paragraph (Turn into steps needs that).
 */
function selectBlockText(tr: import('@tiptap/pm/state').Transaction): void {
  let at = tr.selection.from;
  const $at = tr.doc.resolve(at);
  if (at === $at.end() && at > $at.start() && /\s/.test(tr.doc.textBetween(at - 1, at, undefined, '￼'))) {
    tr.delete(at - 1, at);
    at -= 1;
  }
  const $block = tr.doc.resolve(at);
  tr.setSelection(TextSelection.create(tr.doc, $block.start(), $block.end()));
}

/**
 * The state an AI row would act on: the `/query` removed and the rest of its block selected.
 * The row is offered only when the AI menu would enable that action on that selection.
 */
export function aiTargetState({ state, from, to }: SlashSite): EditorState {
  const tr = state.tr.delete(from, to);
  tr.setSelection(TextSelection.create(tr.doc, from));
  selectBlockText(tr);
  return state.apply(tr);
}

/**
 * Whether the AI menu would enable `feature` on the site's target, computed once per editor state
 * and site: the four AI rows share one target state (one `state.apply`, which runs every plugin
 * over the whole document) and each feature's capture runs at most once. Filtering the menu on
 * every keystroke used to do both four times.
 */
const aiReasons = new WeakMap<EditorState, { from: number; to: number; target: EditorState; reasons: Map<AiTransformFeature, string | null> }>();
export function aiRowReason(site: SlashSite, feature: AiTransformFeature): string | null {
  let entry = aiReasons.get(site.state);
  if (!entry || entry.from !== site.from || entry.to !== site.to) {
    entry = { from: site.from, to: site.to, target: aiTargetState(site), reasons: new Map() };
    aiReasons.set(site.state, entry);
  }
  if (!entry.reasons.has(feature)) {
    perfCount('slash:aiEligibility');
    entry.reasons.set(feature, ineligibleReason(entry.target, feature));
  }
  return entry.reasons.get(feature)!;
}

const AI_ROWS: ReadonlyArray<{ feature: AiTransformFeature; label: string; hint: string }> = [
  { feature: 'rewrite', label: 'Rewrite', hint: 'AI: this paragraph' },
  { feature: 'shorten', label: 'Shorten', hint: 'AI: this paragraph' },
  { feature: 'fix_grammar', label: 'Fix grammar', hint: 'AI: this paragraph' },
  { feature: 'steps', label: 'Turn into steps', hint: 'AI: this paragraph' },
];

/** `/ai` rows: same actions, same eligibility and the same review card as the toolbar AI menu (Ctrl+J). */
export const aiSlashCommands: SlashCommand[] = AI_ROWS.map(({ feature, label, hint }) => ({
  id: `ai-${feature}`,
  label,
  hint,
  glyph: 'ai',
  keywords: ['ai', 'ask', 'claude', 'rewrite'],
  available: (site) => site.ai === true && site.from < site.to && aiRowReason(site, feature) === null,
  apply: (c) => c.command(({ tr }) => (selectBlockText(tr), true)),
  after: (ctx) => ctx.runAi?.(feature),
}));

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
  ...aiSlashCommands,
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
  command.apply(editor.chain().focus().deleteRange(range), ctx).run();
  command.after?.(ctx, range.from);
}
