import React from 'react';
import { BarChart3, CheckCircle2, Layers3, ShieldCheck } from 'lucide-react';

interface AuthenticationShellProps {
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const proofPoints = [
  { icon: BarChart3, label: 'Forecast evidence' },
  { icon: Layers3, label: 'Scoped workflows' },
  { icon: ShieldCheck, label: 'Auditable decisions' },
];

export const AuthenticationShell: React.FC<AuthenticationShellProps> = ({ children, footer }) => (
  <div className="grid min-h-svh bg-slate-50 lg:grid-cols-[minmax(0,1.05fr)_minmax(520px,0.95fr)]">
    <aside className="relative hidden overflow-hidden bg-slate-950 px-12 py-10 text-white lg:flex lg:flex-col">
      <div className="absolute -right-40 -top-40 h-96 w-96 rounded-full bg-blue-600/20 blur-3xl" />
      <div className="absolute -bottom-48 -left-32 h-96 w-96 rounded-full bg-violet-600/15 blur-3xl" />
      <a href="/" className="relative flex items-center gap-3" aria-label="Forecast Alchemy home">
        <img src="/forecast_alchemy_logo.svg" alt="" className="h-10 w-10" />
        <div>
          <p className="font-semibold tracking-tight">Forecast Alchemy</p>
          <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">Demand planning</p>
        </div>
      </a>
      <div className="relative my-auto max-w-xl">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">Planning by exception</p>
        <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-[-0.035em]">Turn demand history into decisions your teams can trust.</h1>
        <p className="mt-5 max-w-lg text-base leading-7 text-slate-300">One controlled workflow for data quality, model evaluation, forecast review, and auditable finalization.</p>
        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          {proofPoints.map(({ icon: Icon, label }) => (
            <div key={label} className="rounded-xl border border-white/10 bg-white/[0.04] p-4">
              <Icon className="h-5 w-5 text-blue-300" />
              <p className="mt-3 text-sm font-medium text-slate-100">{label}</p>
            </div>
          ))}
        </div>
      </div>
      <p className="relative flex items-center gap-2 text-xs text-slate-500">
        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
        Secure, tenant-isolated planning workspace
      </p>
    </aside>
    <main className="flex min-h-svh flex-col px-5 py-6 sm:px-10 lg:items-center lg:justify-center lg:px-12">
      <a href="/" className="mb-10 flex items-center gap-2 lg:hidden" aria-label="Forecast Alchemy home">
        <img src="/forecast_alchemy_logo.svg" alt="" className="h-9 w-9" />
        <span className="text-sm font-semibold text-slate-950">Forecast Alchemy</span>
      </a>
      {children}
      <div className="mt-6 text-center text-xs text-slate-400">
        {footer ?? 'Forecast Alchemy · Controlled demand planning'}
      </div>
    </main>
  </div>
);
