import { Icon } from '../shell/Icon';
import type { Exporter } from './useExporter';

/** Top-bar button. Queues an export and returns at once; the editor is never blocked. */
export function ExportButton({ exporter }: { exporter: Exporter }) {
  return (
    <button
      type="button"
      data-testid="export-button"
      disabled={exporter.disabled || exporter.busy}
      onClick={() => void exporter.run()}
      className="t-btn t-primary"
    >
      <Icon name="export" />
      {exporter.busy ? 'Exporting…' : 'Export PDF'}
    </button>
  );
}
