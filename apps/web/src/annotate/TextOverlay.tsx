/**
 * Inline text editing: a textarea laid over the text item, in the same font, size and
 * position as the drawn text (the shape is hidden meanwhile). Enter or blur commits,
 * Shift+Enter inserts a line break, Escape also commits; empty text removes the item.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { effectiveSize, LINE_HEIGHT, PLATE_PAD, type DrawEnv } from '@snapdoc/annotate';
import type { EditItem, Pt } from '@snapdoc/contracts';
import { useEditorStore } from './useEditor';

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
  const size = effectiveSize(item.size as number);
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
  // Measured when the text or font changes, not on every render (a pan or zoom re-renders this with the same text).
  const { lineCount, textWidth } = useMemo(() => {
    const lines = value.split('\n');
    return { lineCount: lines.length, textWidth: Math.max(size * 0.5, ...lines.map((l) => env.measureText(l, font))) };
  }, [value, font, size, env]);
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
      className="snap-an-text absolute m-0 resize-none overflow-hidden whitespace-pre border-0"
      style={{
        left: stagePos.x + (at.x - pad) * scale,
        top: stagePos.y + (at.y - pad) * scale,
        width: (textWidth + pad * 2) * scale + 4,
        height: size * LINE_HEIGHT * lineCount * scale + pad * 2 * scale,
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
