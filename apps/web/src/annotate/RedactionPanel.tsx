/**
 * Smart redaction UI: the header button, the inspector section that lists suggestions (accept one,
 * accept all, dismiss), and the dashed boxes drawn over the image while suggestions are pending.
 * Accepting turns a suggestion into an ordinary blur item (store.acceptSuggestions).
 */
import { useMemo } from 'react';
import { Group, Rect, Text } from 'react-konva';
import type { RedactionSuggestion } from '@snapdoc/contracts';
import { pendingSuggestions } from './store';
import { useEditor, useEditorStore, useLayer } from './useEditor';
import { KIND_LABEL } from './useRedactions';

const SUGGEST = '#f5a524';

export function SuggestButton({ onSuggest }: { onSuggest(): void }) {
  const scanning = useEditor((s) => s.redaction.status === 'scanning');
  return (
    <button
      type="button"
      onClick={onSuggest}
      disabled={scanning}
      title="Find emails, IBANs, card numbers, tax IDs and keys in the image (local OCR)"
      className="flex items-center gap-1.5 rounded-md border border-amber-500/60 px-3 py-1.5 text-sm text-amber-200 hover:bg-amber-950/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 disabled:opacity-60"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
        <path d="M4 4h6M4 4v6M20 4h-6M20 4v6M4 20h6M4 20v-6M20 20h-6M20 20v-6M8 12h8" />
      </svg>
      {scanning ? 'Scanning…' : 'Suggest redactions'}
    </button>
  );
}

const btn =
  'rounded-md px-2 py-1 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400';

export function RedactionSection({ onRetry }: { onRetry(): void }) {
  const store = useEditorStore();
  const redaction = useEditor((s) => s.redaction);
  const layer = useLayer();
  const pending = useMemo(() => pendingSuggestions(redaction, layer), [redaction, layer]);
  if (redaction.status === 'idle') return null;

  let body;
  if (redaction.status === 'scanning') {
    body = <p className="text-xs leading-relaxed text-neutral-300">Reading the image for emails, IBANs, card numbers, tax IDs and keys…</p>;
  } else if (redaction.status === 'error') {
    body = (
      <div role="alert" className="space-y-2">
        <p className="text-xs leading-relaxed text-red-300">{redaction.message}</p>
        <button type="button" onClick={onRetry} className={`${btn} border border-neutral-600 text-neutral-100 hover:bg-neutral-800`}>Try again</button>
      </div>
    );
  } else if (redaction.found === 0) {
    body = <p className="text-xs leading-relaxed text-neutral-300">No sensitive text found. Blur anything else by hand with the Blur tool (B).</p>;
  } else if (pending.length === 0) {
    body = <p className="text-xs leading-relaxed text-neutral-300">All {redaction.found} suggestions handled.</p>;
  } else {
    const ids = pending.map((s) => s.id);
    body = (
      <>
        <p className="mb-2 text-xs leading-relaxed text-neutral-300">
          {pending.length} of {redaction.found} left. Check each box on the image, then blur it.
        </p>
        <ul aria-label="Suggested redactions" className="mb-3 space-y-1">
          {pending.map((s) => (
            <li key={s.id} data-kind={s.kind} className="flex items-center gap-2 rounded-md bg-neutral-800 px-2 py-1.5 text-sm">
              <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: SUGGEST }} />
              <span className="min-w-0 flex-1 truncate">{KIND_LABEL[s.kind]}</span>
              <button type="button" aria-label={`Blur ${KIND_LABEL[s.kind]}`} onClick={() => store.getState().acceptSuggestions([s.id])} className={`${btn} bg-blue-600 text-white hover:bg-blue-500`}>
                Blur
              </button>
              <button type="button" aria-label={`Dismiss ${KIND_LABEL[s.kind]}`} onClick={() => store.getState().dismissSuggestion(s.id)} className={`${btn} text-neutral-300 hover:bg-neutral-700`}>
                Dismiss
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => store.getState().acceptSuggestions(ids)}
          className="w-full rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
        >
          Blur all {ids.length}
        </button>
      </>
    );
  }
  return (
    <section aria-label="Redaction suggestions" className="border-b border-neutral-800 px-4 py-3">
      <h3 className="mb-2 flex items-center justify-between text-xs font-medium uppercase tracking-wide text-amber-300">
        Suggested redactions
        {redaction.status !== 'scanning' && (
          <button type="button" aria-label="Close suggestions" onClick={() => store.getState().setRedaction({ status: 'idle' })} className={`${btn} normal-case text-neutral-400 hover:bg-neutral-800`}>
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
  const label = 12 / scale;
  return (
    <>
      {suggestions.map((s) => (
        <Group key={s.id} listening={false} name="redaction-suggestion">
          <Rect
            x={s.box.x}
            y={s.box.y}
            width={s.box.w}
            height={s.box.h}
            fill="rgba(245,165,36,0.18)"
            stroke={SUGGEST}
            strokeWidth={2 / scale}
            dash={[6 / scale, 4 / scale]}
          />
          <Text x={s.box.x} y={s.box.y - label * 1.4} text={KIND_LABEL[s.kind]} fontSize={label} fill={SUGGEST} fontStyle="bold" />
        </Group>
      ))}
    </>
  );
}
