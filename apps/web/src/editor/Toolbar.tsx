import { useRef, type ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { useEditorState } from '@tiptap/react';
import type { AiFeature } from '@snapdoc/contracts';
import { AiMenu } from './ai/AiMenu';
import { ACCEPTED_IMAGE_TYPES, imageFilesOf } from './imageInsert';
import { promptLink } from './link';

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

export interface BtnProps {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick(): void;
  children: ReactNode;
  testId?: string;
  /** Set on a button that opens a menu: it then reports expanded rather than pressed. */
  popup?: 'menu';
  expanded?: boolean;
}

function Btn({ label, active, disabled, onClick, children, testId, popup, expanded }: BtnProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={popup ? undefined : active}
      aria-haspopup={popup}
      aria-expanded={popup ? expanded : undefined}
      data-testid={testId}
      disabled={disabled}
      // Keep the editor selection: a toolbar click must not blur the document.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="grid h-8 min-w-7 shrink-0 place-content-center rounded-md px-1.5 text-[13px] font-semibold transition-colors hover:bg-black/5 disabled:opacity-35"
      style={active ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : { color: 'var(--ink-soft)' }}
    >
      {children}
    </button>
  );
}

const Sep = () => <span className="mx-1 h-5 w-px" style={{ background: 'var(--line)' }} aria-hidden />;

export interface ToolbarProps {
  editor: Editor;
  /** Files chosen with the picker; the parent uploads and inserts them at the caret. */
  onPickImages(files: File[]): void;
  /** Present only when AI is available: the AI menu is not rendered at all otherwise. */
  ai?: { onRun(feature: AiFeature): void } | null;
}

export function Toolbar({ editor, onPickImages, ai }: ToolbarProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      link: e.isActive('link'),
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      codeBlock: e.isActive('codeBlock'),
      table: e.isActive('table'),
    }),
  });
  const run = () => editor.chain().focus();

  return (
    <div role="toolbar" aria-label="Formatting" className="flex items-center gap-0.5 overflow-x-auto">
      <Btn label="Bold (Ctrl+B)" active={s.bold} onClick={() => run().toggleBold().run()}>B</Btn>
      <Btn label="Italic (Ctrl+I)" active={s.italic} onClick={() => run().toggleItalic().run()}><span className="italic">I</span></Btn>
      <Btn label="Strikethrough" active={s.strike} onClick={() => run().toggleStrike().run()}><span className="line-through">S</span></Btn>
      <Btn label="Inline code" active={s.code} onClick={() => run().toggleCode().run()}>
        <Icon><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></Icon>
      </Btn>
      <Sep />
      <Btn label="Heading 1" active={s.h1} onClick={() => run().toggleHeading({ level: 1 }).run()}>H1</Btn>
      <Btn label="Heading 2" active={s.h2} onClick={() => run().toggleHeading({ level: 2 }).run()}>H2</Btn>
      <Btn label="Heading 3" active={s.h3} onClick={() => run().toggleHeading({ level: 3 }).run()}>H3</Btn>
      <Sep />
      <Btn label="Bulleted list" active={s.bullet} onClick={() => run().toggleBulletList().run()}>
        <Icon><path d="M9 6h12M9 12h12M9 18h12" /><circle cx="4" cy="6" r="1" /><circle cx="4" cy="12" r="1" /><circle cx="4" cy="18" r="1" /></Icon>
      </Btn>
      <Btn label="Numbered list" active={s.ordered} onClick={() => run().toggleOrderedList().run()}>
        <Icon><path d="M10 6h11M10 12h11M10 18h11" /><path d="M3 5h2v4M3 9h3M3 14h3l-3 4h3" /></Icon>
      </Btn>
      <Btn label="Task list" active={s.task} onClick={() => run().toggleTaskList().run()}>
        <Icon><rect x="3" y="4" width="6" height="6" rx="1" /><path d="m4.5 7 1.2 1.2L8 5.8M13 7h8M13 17h8" /><rect x="3" y="14" width="6" height="6" rx="1" /></Icon>
      </Btn>
      <Btn label="Quote" active={s.quote} onClick={() => run().toggleBlockquote().run()}>
        <Icon><path d="M4 5v14" /><path d="M9 8h11M9 12h11M9 16h7" /></Icon>
      </Btn>
      <Btn label="Code block" active={s.codeBlock} onClick={() => run().toggleCodeBlock().run()}>
        <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m9 10-2 2 2 2M15 10l2 2-2 2" /></Icon>
      </Btn>
      <Sep />
      <Btn label="Link (Ctrl+K)" active={s.link} onClick={() => promptLink(editor)}>
        <Icon><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></Icon>
      </Btn>
      <Btn
        label="Insert table"
        onClick={() =>
          run()
            // Never replace selected text: put the table after it.
            .command(({ tr }) => {
              tr.setSelection(Selection.near(tr.doc.resolve(tr.selection.to)));
              return true;
            })
            .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
            .run()
        }
      >
        <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 4v16M15 4v16" /></Icon>
      </Btn>
      <Btn label="Insert image" onClick={() => fileInput.current?.click()}>
        <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="m21 16-5-5-9 9" /></Icon>
      </Btn>
      <input
        ref={fileInput}
        type="file"
        accept={ACCEPTED_IMAGE_TYPES}
        multiple
        hidden
        data-testid="image-file-input"
        onChange={(e) => {
          const files = imageFilesOf(e.currentTarget.files);
          e.currentTarget.value = '';
          if (files.length) onPickImages(files);
        }}
      />
      {ai && (
        <>
          <Sep />
          <AiMenu editor={editor} onRun={ai.onRun} Button={Btn} />
        </>
      )}
      {s.table && (
        <>
          <Sep />
          <Btn label="Add row below" onClick={() => run().addRowAfter().run()}>+Row</Btn>
          <Btn label="Add column right" onClick={() => run().addColumnAfter().run()}>+Col</Btn>
          <Btn label="Delete row" onClick={() => run().deleteRow().run()}>-Row</Btn>
          <Btn label="Delete column" onClick={() => run().deleteColumn().run()}>-Col</Btn>
          <Btn label="Delete table" onClick={() => run().deleteTable().run()}>Del</Btn>
        </>
      )}
    </div>
  );
}
