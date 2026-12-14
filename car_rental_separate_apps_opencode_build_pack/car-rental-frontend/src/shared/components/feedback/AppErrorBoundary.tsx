import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { error: Error | null };

/**
 * Last line of defence for the whole app. A single page that throws must not
 * leave the user with a blank screen: show a friendly message, the technical
 * detail in a collapsible block, and a way to recover.
 */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep the detail in the console for support; never block the UI.
    // eslint-disable-next-line no-console
    console.error('Page failed to render', error, info.componentStack);
  }

  private reload = () => {
    this.setState({ error: null });
    window.location.reload();
  };

  private goHome = () => {
    this.setState({ error: null });
    window.location.assign('/admin/dashboard');
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="flex min-h-screen items-center justify-center bg-brand-50/40 p-6">
        <div className="w-full max-w-lg rounded-xl border border-line bg-surface p-6 shadow-pop">
          <h1 className="text-lg font-bold text-ink">This page could not load</h1>
          <p className="mt-2 text-sm text-ink-soft">
            Something went wrong while showing this screen. Your data is safe. Try again, or go back to the dashboard and
            open the page once more.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={this.reload}
              className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={this.goHome}
              className="rounded-md border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink hover:border-brand-500"
            >
              Back to dashboard
            </button>
          </div>
          <details className="mt-4 rounded-lg border border-line bg-brand-50/40 p-3 text-xs text-ink-soft">
            <summary className="cursor-pointer font-semibold text-ink">Technical details for support</summary>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words">{this.state.error.message}</pre>
          </details>
        </div>
      </div>
    );
  }
}
