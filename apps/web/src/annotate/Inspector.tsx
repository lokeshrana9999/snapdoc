/**
 * Side panel for the selected item: colour, stroke width, text size and plate, blur mode
 * and block size. Every change is an immutable item update through the store; repeated
 * changes of one control (a slider drag) coalesce into one undo step.
 */
import type { ReactNode } from 'react';
import { DEFAULT_COLOR, defaultsForImage, getTool, minMosaicBlock, PRESET_LIST } from '@snapdoc/annotate';
import type { EditItem } from '@snapdoc/contracts';
import { RedactionSection } from './RedactionPanel';
import { SELECT } from './store';
import { useEditor, useEditorStore, useLayer } from './useEditor';

export const SWATCHES = [DEFAULT_COLOR, '#f5a524', '#30a46c', '#0091ff', '#8e4ec6', '#111111'] as const;

type Rec = Record<string, unknown>;
const style = (item: EditItem): { color: string; width: number } | undefined =>
  (item as Rec).style as { color: string; width: number } | undefined;

/**
 * An item's colour by convention, so a new tool needs no Inspector edit: `style.color` (stroked
 * shapes) or a top-level `color` (text, step). Text keeps its plate in step via withColor.
 */
export function colorOf(item: EditItem): string | undefined {
  const s = style(item)?.color;
  if (s !== undefined) return s;
  const c = (item as Rec).color;
  return typeof c === 'string' ? c : undefined;
}

/** White plate for dark text, dark plate for light text, so the text stays readable. */
export function plateFor(color: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return '#ffffff';
  const n = parseInt(m[1] as string, 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? '#111111' : '#ffffff';
}

export function withColor(item: EditItem, color: string): EditItem {
  if (item.type === 'text') return { ...item, color, ...(item.plate ? { plate: plateFor(color) } : {}) };
  const s = style(item);
  if (s) return { ...item, style: { ...s, color } };
  return typeof (item as Rec).color === 'string' ? { ...item, color } : item;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-neutral-800 px-4 py-3">
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-400">{title}</h3>
      {children}
    </section>
  );
}

function Slider(props: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange(v: number): void }) {
  const { label, value, min, max, step, unit = 'px', onChange } = props;
  return (
    <label className="block">
      <span className="mb-1 flex justify-between text-sm text-neutral-200">
        {label}
        <span className="tabular-nums text-neutral-400">
          {Math.round(value * 10) / 10} {unit}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-blue-500"
      />
    </label>
  );
}

function Swatches({ value, onPick }: { value: string | undefined; onPick(color: string): void }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
      {SWATCHES.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value?.toLowerCase() === c}
          aria-label={c}
          onClick={() => onPick(c)}
          className={`h-7 w-7 rounded-full border-2 transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
            value?.toLowerCase() === c ? 'border-white' : 'border-neutral-600'
          }`}
          style={{ background: c }}
        />
      ))}
    </div>
  );
}

/** Preset buttons: pick the style for new shapes; with a shape selected, restyle it too. */
function Presets({ active, onPick, applies }: { active: string; onPick(id: string): void; applies: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Style preset">
      {PRESET_LIST.map((p) => (
        <button
          key={p.id}
          type="button"
          role="radio"
          aria-checked={active === p.id}
          title={applies ? `Apply ${p.label} to the selection and new shapes` : `${p.label} for new shapes`}
          onClick={() => onPick(p.id)}
          className={`flex flex-col items-center gap-1 rounded-md border px-1 py-1.5 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
            active === p.id ? 'border-white text-white' : 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
          }`}
        >
          <span className="block h-1 w-8 rounded-full" style={{ background: p.color, height: Math.max(2, 3 * p.strokeScale) }} />
          {p.label}
        </button>
      ))}
    </div>
  );
}

export function Inspector({ preserved, onSuggest }: { preserved: number; onSuggest(): void }) {
  const store = useEditorStore();
  const layer = useLayer();
  const tool = useEditor((s) => s.tool);
  const selectedId = useEditor((s) => s.selectedId);
  const drawColor = useEditor((s) => s.drawColor);
  const preset = useEditor((s) => s.preset);
  const item = tool === SELECT ? layer.items.find((i) => i.id === selectedId) : undefined;
  const toolDef = item ? getTool(item.type) : undefined;
  const { width, height } = layer.source;
  const base = defaultsForImage(width);

  const change = (field: string, fn: (item: EditItem) => EditItem) => {
    if (item) store.getState().updateItem(item.id, fn, { coalesce: `insp:${item.id}:${field}` });
  };
  const pickColor = (color: string) => {
    store.getState().setDrawColor(color);
    if (item) change('color', (it) => withColor(it, color));
  };

  const s = item ? style(item) : undefined;
  const color = item ? colorOf(item) : drawColor;
  const showColor = !item || color !== undefined;

  return (
    <aside aria-label="Inspector" className="flex w-64 shrink-0 flex-col overflow-y-auto border-l border-neutral-700 bg-neutral-900 text-neutral-100">
      <div className="border-b border-neutral-800 px-4 py-3">
        <h2 className="text-sm font-semibold">{toolDef ? toolDef.label : 'Properties'}</h2>
        {!item && <p className="mt-1 text-xs leading-relaxed text-neutral-400">Pick a tool and drag on the image, or select a shape to change its style.</p>}
        {item?.type === 'text' && <p className="mt-1 text-xs text-neutral-400">Double-click the text to edit it.</p>}
      </div>

      <RedactionSection onRetry={onSuggest} />

      {(!item || toolDef?.restyle) && (
        <Section title={item ? 'Style' : 'Style for new shapes'}>
          <Presets active={preset} applies={Boolean(item)} onPick={(id) => store.getState().applyPresetById(id)} />
        </Section>
      )}

      {showColor && (
        <Section title={item ? 'Colour' : 'Colour for new shapes'}>
          <Swatches value={color} onPick={pickColor} />
        </Section>
      )}

      {item && s && (
        <Section title="Stroke">
          <Slider
            label="Width"
            value={s.width}
            min={1}
            max={Math.max(24, base.strokeWidth * 8)}
            step={0.5}
            onChange={(w) => change('width', (it) => ({ ...it, style: { ...style(it)!, width: w } }))}
          />
        </Section>
      )}

      {item?.type === 'text' && (
        <Section title="Text">
          <Slider
            label="Size"
            value={item.size as number}
            min={8}
            max={Math.max(120, base.fontSize * 6)}
            step={1}
            onChange={(size) => change('size', (it) => ({ ...it, size }))}
          />
          <label className="mt-3 flex items-center gap-2 text-sm text-neutral-200">
            <input
              type="checkbox"
              checked={Boolean(item.plate)}
              onChange={(e) =>
                change('plate', (it) => {
                  const { plate: _drop, ...rest } = it;
                  return e.target.checked ? { ...rest, plate: plateFor(it.color as string) } : rest;
                })
              }
              className="h-4 w-4 accent-blue-500"
            />
            Background plate
          </label>
        </Section>
      )}

      {item?.type === 'blur' && (
        <Section title="Blur">
          <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-neutral-800 p-1" role="radiogroup" aria-label="Blur mode">
            {(['mosaic', 'solid'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={item.mode === mode}
                onClick={() => change('mode', (it) => ({ ...it, mode }))}
                className={`rounded-md px-2 py-1 text-sm capitalize ${item.mode === mode ? 'bg-neutral-600 text-white' : 'text-neutral-300 hover:bg-neutral-700'}`}
              >
                {mode}
              </button>
            ))}
          </div>
          {item.mode === 'mosaic' && (
            <>
              <Slider
                label="Block size"
                value={Math.max((item.block as number | undefined) ?? 0, minMosaicBlock(width, height))}
                min={minMosaicBlock(width, height)}
                max={Math.max(160, minMosaicBlock(width, height) * 8)}
                step={1}
                onChange={(block) => change('block', (it) => ({ ...it, block }))}
              />
              <p className="mt-2 text-xs leading-relaxed text-neutral-400">
                Cells never go below {minMosaicBlock(width, height)} px: fine pixelation of text can be reversed.
              </p>
            </>
          )}
        </Section>
      )}

      {item && (
        <div className="px-4 py-3">
          <button
            type="button"
            onClick={() => store.getState().removeItem(item.id)}
            className="w-full rounded-md border border-neutral-600 px-3 py-1.5 text-sm text-red-300 hover:bg-red-950/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
          >
            Delete <kbd className="ml-1 font-mono text-[10px] text-neutral-400">Del</kbd>
          </button>
        </div>
      )}

      <div className="mt-auto space-y-1 px-4 py-3 text-xs text-neutral-500">
        <p className="tabular-nums">
          Image {width} x {height} px
          {layer.crop && ` | crop ${layer.crop.w} x ${layer.crop.h}`}
        </p>
        {preserved > 0 && (
          <p className="text-amber-300/90">
            {preserved} {preserved === 1 ? 'item' : 'items'} from a newer version {preserved === 1 ? 'is' : 'are'} preserved
          </p>
        )}
      </div>
    </aside>
  );
}
