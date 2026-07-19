import React from 'react';
import { Loader2 } from 'lucide-react';

export const LoadingScreen = ({ message = 'Loading workspace…' }: { message?: string }) => (
  <main className="flex min-h-svh items-center justify-center bg-slate-50 p-6" aria-busy="true">
    <div className="text-center">
      <img src="/forecast_alchemy_logo.svg" alt="" className="mx-auto h-10 w-10" />
      <div className="mt-5 flex items-center justify-center gap-2 text-sm font-medium text-slate-600">
        <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
        {message}
      </div>
    </div>
  </main>
);
