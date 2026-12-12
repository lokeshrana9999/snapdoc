import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { enter, FOCUS_CLASS } from './motion';
import { applyDraft, summarise } from './sourceDraft';
import type { SourcePanelProps } from './types';
import './flow-source.css';

/**
 * Raw-source editing for a flow block. The draft lives here and nowhere else: typing never
 * touches the document, Cancel (or Escape) closes with zero edits, and Apply commits the draft
 * exactly as typed once `checkApply` passes. The shell wraps this in `[data-flow-interactive]`.
 */
export function SourcePanel({ source, onApply, onClose }: SourcePanelProps) {
  const [draft, setDraft] = useState(source);
  const [errors, setErrors] = useState<string[] | null>(null);
  const section = useRef<HTMLElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  // The textarea stays synchronous; the parse behind the hint runs at low priority, so a burst of
  // keystrokes parses the map once it pauses, not once per character. Apply never reads the hint:
  // it validates the immediate draft itself (`applyDraft`).
  const deferredDraft = useDeferredValue(draft);
  const hint = useMemo(() => summarise(deferredDraft), [deferredDraft]);

  function apply() {
    const outcome = applyDraft(draft, source);
    if (outcome.kind === 'unchanged') return onClose();
    if (outcome.kind === 'invalid') {
      setErrors(outcome.errors);
      textarea.current?.focus();
      return;
    }
    const result = onApply(outcome.source);
    if (result.ok) return onClose();
    setErrors([result.message]);
    textarea.current?.focus();
  }

  // The native listener below must always see this render's draft and props.
  const latest = useRef({ apply, onClose });
  latest.current = { apply, onClose };

  useEffect(() => {
    const root = section.current;
    if (!root) return;
    enter(root);
    textarea.current?.focus();
    // Native, not React's synthetic event: React listens at the root, which is above ProseMirror's
    // own listener, so only a native handler here can keep these keys from the editor.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        latest.current.onClose();
      } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.stopPropagation();
        latest.current.apply();
      }
    };
    root.addEventListener('keydown', onKeyDown);
    return () => root.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <section ref={section} className="flow-source-panel" aria-label="Diagram source">
      <textarea
        ref={textarea}
        className={`flow-source-input ${FOCUS_CLASS}`}
        aria-label="Diagram source"
        aria-describedby="flow-source-hint"
        aria-invalid={errors ? true : undefined}
        value={draft}
        rows={12}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onChange={(event) => {
          setDraft(event.target.value);
          setErrors(null);
        }}
      />
      {errors ? (
        <div className="flow-source-errors" role="alert">
          {errors.map((line, index) => <p key={index}>{line}</p>)}
        </div>
      ) : null}
      <p id="flow-source-hint" className="flow-source-hint" data-ok={hint.ok} aria-live="polite">{hint.text}</p>
      <div className="flow-source-actions">
        <button type="button" className={`t-btn t-primary ${FOCUS_CLASS}`} onClick={apply}>Apply</button>
        <button type="button" className={`t-btn t-line ${FOCUS_CLASS}`} onClick={onClose}>Cancel</button>
      </div>
    </section>
  );
}
