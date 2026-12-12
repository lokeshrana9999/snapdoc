/**
 * Side panel for the selected item: colour, stroke width, text size and plate, blur mode
 * and block size. Every change is an immutable item update through the store; repeated
 * changes of one control (a slider drag) coalesce into one undo step.
 */
import type { ReactNode } from 'react';
import { DEFAULT_COLOR, defaultsForImage, getTool, minMosaicBlock, PRESET_LIST } from '@snapdoc/annotate';
import type { EditItem } from '@snapdoc/contracts';
import { Icon } from '../shell/Icon';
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
    <section className="snap-an-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Slider(props: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange(v: number): void }) {
  const { label, value, min, max, step, unit = 'px', onChange } = props;
  return (
    <label className="snap-an-slider">
      <span className="snap-an-slider-row">
        <span>{label}</span>
        <span>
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
      />
    </label>
  );
}

function Swatches({ value, onPick }: { value: string | undefined; onPick(color: string): void }) {
  return (
    <div className="snap-an-swatches" role="radiogroup" aria-label="Colour">
      {SWATCHES.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value?.toLowerCase() === c}
          aria-label={c}
          onClick={() => onPick(c)}
          className="snap-an-swatch"
          style={{ background: c }}
        />
      ))}
    </div>
  );
}

/** Preset buttons: pick the style for new shapes; with a shape selected, restyle it too. */
function Presets({ active, onPick, applies }: { active: string; onPick(id: string): void; applies: boolean }) {
  return (
    <div className="snap-an-presets" role="radiogroup" aria-label="Style preset">
      {PRESET_LIST.map((p) => (
        <button
          key={p.id}
          type="button"
          role="radio"
          aria-checked={active === p.id}
          title={applies ? `Apply ${p.label} to the selection and new shapes` : `${p.label} for new shapes`}
          onClick={() => onPick(p.id)}
          className="t-btn snap-an-preset"
        >
          <span className="block w-8 rounded-full" style={{ background: p.color, height: Math.max(2, 3 * p.strokeScale) }} />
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
    <aside aria-label="Inspector" className="snap-an-inspector t-rise">
      <div className="snap-an-inspector-head">
        <h2>{toolDef ? toolDef.label : 'Properties'}</h2>
        {!item && <p className="snap-an-hint">Pick a tool and drag on the image, or select a shape to change its style.</p>}
        {item?.type === 'text' && <p className="snap-an-hint">Double-click the text to edit it.</p>}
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
          <label className="snap-an-check">
            <input
              type="checkbox"
              checked={Boolean(item.plate)}
              onChange={(e) =>
                change('plate', (it) => {
                  const { plate: _drop, ...rest } = it;
                  return e.target.checked ? { ...rest, plate: plateFor(it.color as string) } : rest;
                })
              }
            />
            Background plate
          </label>
        </Section>
      )}

      {item?.type === 'blur' && (
        <Section title="Blur">
          <div className="snap-an-segment" role="radiogroup" aria-label="Blur mode">
            {(['mosaic', 'solid'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={item.mode === mode}
                onClick={() => change('mode', (it) => ({ ...it, mode }))}
                className="t-btn"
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
              <p className="snap-an-note">
                Cells never go below {minMosaicBlock(width, height)} px: fine pixelation of text can be reversed.
              </p>
            </>
          )}
        </Section>
      )}

      {item && (
        <div className="snap-an-section">
          <button type="button" onClick={() => store.getState().removeItem(item.id)} className="t-btn t-danger snap-an-delete">
            <span>Delete</span>
            <kbd className="snap-kbd">Del</kbd>
          </button>
        </div>
      )}

      <div className="snap-an-footer">
        <p className="tabular-nums">
          Image {width} x {height} px
          {layer.crop && ` | crop ${layer.crop.w} x ${layer.crop.h}`}
        </p>
        {preserved > 0 && (
          <p className="t-chip t-chip--caution">
            <Icon name="alert" size={14} />
            {preserved} {preserved === 1 ? 'item' : 'items'} from a newer version {preserved === 1 ? 'is' : 'are'} preserved
          </p>
        )}
      </div>
    </aside>
  );
}
