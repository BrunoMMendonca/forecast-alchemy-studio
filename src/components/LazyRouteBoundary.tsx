import React, { Suspense } from 'react';
import { Button } from '@/components/ui/button';

const RouteLoading = () => (
  <main
    className="flex min-h-screen items-center justify-center bg-slate-50"
    data-testid="route-loading"
  >
    <div className="text-center">
      <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-2 border-slate-200 border-b-primary" />
      <p className="text-sm text-slate-600">Loading screen…</p>
    </div>
  </main>
);

interface State {
  error: Error | null;
}

class RouteErrorBoundary extends React.Component<React.PropsWithChildren, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main
        className="flex min-h-screen items-center justify-center bg-slate-50 p-6"
        data-testid="route-load-error"
      >
        <section className="w-full max-w-lg rounded-xl border bg-white p-8 shadow-sm">
          <h1 className="text-xl font-semibold">This screen could not be loaded</h1>
          <p className="mt-2 text-sm text-slate-600">
            Check your connection and retry the route download.
          </p>
          <Button className="mt-5" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </section>
      </main>
    );
  }
}

export const LazyRouteBoundary = ({ children }: React.PropsWithChildren) => (
  <RouteErrorBoundary>
    <Suspense fallback={<RouteLoading />}>{children}</Suspense>
  </RouteErrorBoundary>
);
