import React from 'react';
import { Button } from '@/components/ui/button';

interface State {
  error: Error | null;
}

export class AppErrorBoundary extends React.Component<
  React.PropsWithChildren,
  State
> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[AppErrorBoundary] Unhandled application error:', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <section className="w-full max-w-lg rounded-xl border bg-white p-8 shadow-sm">
          <h1 className="text-xl font-semibold text-slate-900">
            Forecast Alchemy could not display this screen
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Refresh the application to recover. The technical error has been logged.
          </p>
          <pre className="mt-4 overflow-auto rounded bg-slate-100 p-3 text-xs text-slate-700">
            {this.state.error.message}
          </pre>
          <Button className="mt-5" onClick={() => window.location.reload()}>
            Reload application
          </Button>
        </section>
      </main>
    );
  }
}
