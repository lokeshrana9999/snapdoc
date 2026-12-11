import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/** Last line of defence: a render crash shows a message and a reload button instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[app] render crashed', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" style={{ maxWidth: 480, margin: '15vh auto', padding: 24, fontFamily: 'var(--font-sans)' }}>
        <h1 style={{ fontSize: 18, fontWeight: 600, margin: '0 0 8px' }}>Something went wrong</h1>
        <p style={{ margin: '0 0 16px', color: 'var(--ink-soft)', lineHeight: 1.5 }}>
          Your edits are saved as you type, so reloading is safe. {this.state.error.message}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--line-strong)', background: 'var(--paper)', cursor: 'pointer' }}
        >
          Reload
        </button>
      </div>
    );
  }
}
