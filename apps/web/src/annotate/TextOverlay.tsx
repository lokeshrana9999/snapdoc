/**
 * Inline text editing: a textarea laid over the text item, in the same font, size and
 * position as the drawn text (the shape is hidden meanwhile). Enter or blur commits,
 * Shift+Enter inserts a line break, Escape also commits; empty text removes the item.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import type { DrawEnv } from '@snapdoc/annotate';
import type { EditItem, Pt } from '@snapdoc/contracts';
import { useEditorStore } from './useEditor';

/** Line height and plate padding of the text tool (packages/annotate/src/tools/text.ts). */
const LINE_HEIGHT = 1.25;
const PLATE_PAD = 0.25;

interface Props {
  item: EditItem;
  env: DrawEnv;
  scale: number;
  stagePos: Pt;
}

export function TextOverlay({ item, env, scale, stagePos }: Props) {
  const store = useEditorStore();
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const size = item.size as number;
  const [value, setValue] = useState(String(item.text ?? ''));

  useLayoutEffect(() => {
    const el = ref.current;
    el?.focus();
    el?.select();
  }, []);

  const commit = () => {
    if (done.current) return;
    done.current = true;
    store.getState().commitText(value);
  };

  const font = `${size}px ${env.fontFamily}`;
  const lines = value.split('\n');
  const textWidth = Math.max(size * 0.5, ...lines.map((l) => env.measureText(l, font)));
  const pad = item.plate ? size * PLATE_PAD : 0;
  const at = item.at as Pt;

  return (
    <textarea
      ref={ref}
      value={value}
      wrap="off"
      spellCheck={false}
      aria-label="Edit text"
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          commit();
        }
      }}
      className="absolute m-0 resize-none overflow-hidden whitespace-pre border-0 outline-2 outline-offset-2 outline-blue-500"
      style={{
        left: stagePos.x + (at.x - pad) * scale,
        top: stagePos.y + (at.y - pad) * scale,
        width: (textWidth + pad * 2) * scale + 4,
        height: size * LINE_HEIGHT * lines.length * scale + pad * 2 * scale,
        padding: pad * scale,
        boxSizing: 'border-box',
        font: `${size * scale}px ${env.fontFamily}`,
        lineHeight: LINE_HEIGHT,
        color: item.color as string,
        background: (item.plate as string | undefined) ?? 'transparent',
      }}
    />
  );
}
