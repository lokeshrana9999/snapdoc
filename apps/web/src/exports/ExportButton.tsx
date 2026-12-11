import type { Exporter } from './useExporter';

/** Top-bar button. Queues an export and returns at once; the editor is never blocked. */
export function ExportButton({ exporter }: { exporter: Exporter }) {
  return (
    <button
      type="button"
      data-testid="export-button"
      disabled={exporter.disabled || exporter.busy}
      onClick={() => void exporter.run()}
      className="rounded-md border px-3 py-1 text-xs font-medium disabled:opacity-50"
      style={{ borderColor: 'var(--line-strong)', color: 'var(--ink)', background: 'var(--paper)' }}
    >
      {exporter.busy ? 'Exporting…' : 'Export PDF'}
    </button>
  );
}
