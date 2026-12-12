/**
 * Privacy UI: the header button, the inspector section that lists suggestions (mask one, mask a
 * ticked selection, mask all, dismiss), and the dashed boxes drawn over the image while suggestions
 * are pending. Masking turns suggestions into opaque mask items in one undo step
 * (store.acceptSuggestions). Candidates, ticks and dismissals are UI state: never in the layer.
 *
 * Three marks must stay apart with every animation off, by shape, fill and label:
 * a candidate is a translucent caution box with a dashed border and a "Candidate" chip; an accepted
 * mask is an opaque dark box; a step pin is a filled action circle with a white numeral.
 */
import { memo, useMemo, useState } from 'react';
import { Group, Label, Rect, Tag, Text } from 'react-konva';
import type { RedactionSuggestion } from '@snapdoc/contracts';
import { Icon } from '../shell/Icon';
import { traceToken } from './Handles';
import { pendingSuggestions } from './store';
import { useEditor, useEditorStore, useLayer } from './useEditor';
import { KIND_LABEL } from './useRedactions';

export const SuggestButton = memo(function SuggestButton({ onSuggest }: { onSuggest(): void }) {
  const scanning = useEditor((s) => s.redaction.status === 'scanning');
  return (
    <button
      type="button"
      onClick={onSuggest}
      disabled={scanning}
      title="Find emails, IBANs, card numbers, tax IDs and keys in the image (local OCR)"
      className="t-btn t-line"
    >
      <Icon name="shield" />
      {scanning ? 'Scanning…' : 'Suggest redactions'}
    </button>
  );
});

export function RedactionSection({ onRetry }: { onRetry(): void }) {
  const store = useEditorStore();
  const redaction = useEditor((s) => s.redaction);
  const layer = useLayer();
  const pending = useMemo(() => pendingSuggestions(redaction, layer), [redaction, layer]);
  // Ticked rows: UI state. Only ids still pending count (an undo or a dismissal drops the rest).
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const chosen = useMemo(() => pending.filter((s) => ticked.has(s.id)).map((s) => s.id), [pending, ticked]);
  if (redaction.status === 'idle') return null;
  const tick = (id: string, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  let body;
  if (redaction.status === 'scanning') {
    body = <p>Reading the image for emails, IBANs, card numbers, tax IDs and keys…</p>;
  } else if (redaction.status === 'error') {
    body = (
      <div role="alert">
        <p className="snap-an-error">{redaction.message}</p>
        <button type="button" onClick={onRetry} className="t-btn t-line snap-an-small">
          Try again
        </button>
      </div>
    );
  } else if (redaction.found === 0) {
    body = <p>No sensitive text found. Mask anything else by hand with the Mask tool (M).</p>;
  } else if (pending.length === 0) {
    body = <p>All {redaction.found} suggestions handled.</p>;
  } else {
    const ids = pending.map((s) => s.id);
    body = (
      <>
        <p>
          {pending.length} of {redaction.found} left. Check each box on the image, then mask it.
        </p>
        <ul className="snap-an-key" aria-label="Key">
          <li>
            <span className="snap-an-swatch-candidate" aria-hidden="true" />
            Candidate
          </li>
          <li>
            <span className="snap-an-swatch-mask" aria-hidden="true" />
            Masked
          </li>
        </ul>
        <ul aria-label="Suggested redactions" className="snap-an-list">
          {pending.map((s) => (
            <li key={s.id} data-kind={s.kind} className="snap-an-row">
              <input
                type="checkbox"
                aria-label={`Select ${KIND_LABEL[s.kind]}`}
                checked={ticked.has(s.id)}
                onChange={(e) => tick(s.id, e.currentTarget.checked)}
                style={{ flex: 'none', width: 16, height: 16, margin: 0, accentColor: 'var(--t-action)' }}
              />
              <span className="snap-an-swatch-candidate" aria-hidden="true" />
              <span className="snap-an-row-label">{KIND_LABEL[s.kind]}</span>
              <button
                type="button"
                aria-label={`Mask ${KIND_LABEL[s.kind]}`}
                onClick={() => store.getState().acceptSuggestions([s.id])}
                className="t-btn t-soft snap-an-small"
              >
                Mask
              </button>
              <button
                type="button"
                aria-label={`Dismiss ${KIND_LABEL[s.kind]}`}
                onClick={() => store.getState().dismissSuggestion(s.id)}
                className="t-btn snap-an-small"
              >
                Dismiss
              </button>
            </li>
          ))}
        </ul>
        {chosen.length > 0 && (
          <button
            type="button"
            onClick={() => store.getState().acceptSuggestions(chosen)}
            className="t-btn t-soft snap-an-wide"
            style={{ marginBottom: 8 }}
          >
            Mask selected {chosen.length}
          </button>
        )}
        <button type="button" onClick={() => store.getState().acceptSuggestions(ids)} className="t-btn t-primary snap-an-wide">
          Mask all {ids.length}
        </button>
      </>
    );
  }
  return (
    <section aria-label="Redaction suggestions" className="snap-an-redact t-rise">
      <h3>
        <span>Suggested redactions</span>
        {redaction.status !== 'scanning' && (
          <button
            type="button"
            aria-label="Close suggestions"
            onClick={() => store.getState().setRedaction({ status: 'idle' })}
            className="t-btn snap-an-small"
          >
            Close
          </button>
        )}
      </h3>
      {body}
    </section>
  );
}

/** Konva nodes for the overlay layer (props only: no React context inside <Stage>). */
export function SuggestionNodes({ suggestions, scale }: { suggestions: RedactionSuggestion[]; scale: number }) {
  const caution = traceToken('--t-caution', '#946120');
  const tint = traceToken('--t-caution-tint', '#fff9ef');
  const font = 10 / scale;
  const chipPad = 4 / scale;
  const chipHeight = font + chipPad * 2;
  // Zoomed far out the boxes are specks and their chips would pile up: the name goes first, then
  // the chip (the "Candidate" key in the inspector still names the mark).
  const showChip = scale >= 0.2;
  const withKind = scale >= 0.5;
  return (
    <>
      {suggestions.map((s) => {
        // The chip sits above the box; a box at the top edge gets it underneath instead.
        const above = s.box.y - chipHeight >= 0;
        return (
          <Group key={s.id} listening={false} name="redaction-suggestion">
            <Rect
              x={s.box.x}
              y={s.box.y}
              width={s.box.w}
              height={s.box.h}
              fill="rgba(148,97,32,.12)"
              stroke={caution}
              strokeWidth={1.5 / scale}
              dash={[6 / scale, 4 / scale]}
              cornerRadius={3 / scale}
            />
            {showChip && (
              <Label x={s.box.x} y={above ? s.box.y - chipHeight : s.box.y + s.box.h}>
                <Tag fill={tint} stroke={caution} strokeWidth={1 / scale} cornerRadius={3 / scale} />
                <Text
                  text={withKind ? `Candidate: ${KIND_LABEL[s.kind]}` : 'Candidate'}
                  fontSize={font}
                  fontFamily="Inter, sans-serif"
                  fontStyle="bold"
                  fill={caution}
                  padding={chipPad}
                />
              </Label>
            )}
          </Group>
        );
      })}
    </>
  );
}
