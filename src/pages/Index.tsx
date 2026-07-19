import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Check,
  Database,
  FileCheck2,
  Search,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { Button } from '@/components/ui/button';

const workflow = [
  { number: '01', title: 'Bring your structure', copy: 'Map one CSV into divisions, sales zones, products, and reusable attributes.' },
  { number: '02', title: 'Evaluate the evidence', copy: 'Clean demand history and compare models with backtests and diagnostics.' },
  { number: '03', title: 'Review the exceptions', copy: 'Focus planners on material risks, overrides, and decisions that need attention.' },
  { number: '04', title: 'Finalize with control', copy: 'Approve each sales-zone workstream with a complete, versioned audit trail.' },
];

const Index = () => {
  const navigate = useNavigate();

  return (
    <div className="min-h-svh bg-white text-slate-950">
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8">
          <a href="/" className="flex items-center gap-3" aria-label="Forecast Alchemy home">
            <img src="/forecast_alchemy_logo.svg" alt="" className="h-9 w-9" />
            <div>
              <p className="text-sm font-semibold tracking-tight">Forecast Alchemy</p>
              <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-slate-400">Demand planning</p>
            </div>
          </a>
          <nav className="hidden items-center gap-7 text-sm text-slate-600 md:flex" aria-label="Main navigation">
            <a className="hover:text-slate-950" href="#workflow">Workflow</a>
            <a className="hover:text-slate-950" href="#exceptions">Planning by exception</a>
            <a className="hover:text-slate-950" href="#governance">Governance</a>
          </nav>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => navigate('/login')}>Log in</Button>
            <Button onClick={() => navigate('/onboarding')}>Get started <ArrowRight className="h-4 w-4" /></Button>
          </div>
        </div>
      </header>

      <main>
        <section className="overflow-hidden border-b border-slate-200 bg-slate-50">
          <div className="mx-auto grid max-w-7xl items-center gap-14 px-5 py-20 sm:px-8 lg:grid-cols-[0.92fr_1.08fr] lg:py-28">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700">
                <Sparkles className="h-3.5 w-3.5" /> Management by exception
              </div>
              <h1 className="mt-6 max-w-2xl text-5xl font-semibold leading-[1.05] tracking-[-0.045em] text-slate-950 sm:text-6xl">
                Make every forecast a controlled business decision.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-8 text-slate-600">
                Forecast Alchemy gives demand-planning teams one workflow for data quality, model evidence, exception review, and auditable finalization.
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                <Button size="lg" onClick={() => navigate('/onboarding')}>Create your workspace <ArrowRight className="h-4 w-4" /></Button>
                <Button size="lg" variant="outline" onClick={() => navigate('/login')}>Open an existing workspace</Button>
              </div>
              <div className="mt-8 flex flex-wrap gap-x-6 gap-y-3 text-sm text-slate-600">
                {['Scoped workspaces', 'Model diagnostics', 'Versioned approvals'].map(item => (
                  <span key={item} className="flex items-center gap-2"><Check className="h-4 w-4 text-emerald-600" />{item}</span>
                ))}
              </div>
            </div>

            <div className="relative">
              <div className="absolute -inset-14 -z-0 rounded-full bg-blue-200/40 blur-3xl" />
              <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_24px_80px_-32px_rgba(15,23,42,0.35)]">
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                  <div>
                    <p className="text-sm font-semibold">July demand plan</p>
                    <p className="mt-0.5 text-xs text-slate-500">Consumer Products · 3 sales zones</p>
                  </div>
                  <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">6 exceptions</span>
                </div>
                <div className="grid sm:grid-cols-[180px_1fr]">
                  <div className="border-b border-slate-200 bg-slate-50 p-4 sm:border-b-0 sm:border-r">
                    <p className="px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">Workflow</p>
                    <div className="mt-3 space-y-1.5">
                      {[
                        ['Data', Database, true],
                        ['Clean', Check, true],
                        ['Explore', BarChart3, true],
                        ['Optimize', Sparkles, true],
                        ['Review', Search, false],
                        ['Finalize', FileCheck2, false],
                      ].map(([label, Icon, done]) => {
                        const ItemIcon = Icon as typeof Database;
                        return (
                          <div key={String(label)} className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium ${label === 'Review' ? 'bg-blue-600 text-white' : 'text-slate-600'}`}>
                            <ItemIcon className="h-3.5 w-3.5" />
                            <span className="flex-1">{String(label)}</span>
                            {done ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="p-5">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">Review exceptions</p>
                        <h2 className="mt-1 text-lg font-semibold">Decisions requiring attention</h2>
                      </div>
                      <span className="rounded-md border px-2 py-1 text-[10px] font-medium text-slate-500">Portugal</span>
                    </div>
                    <div className="mt-5 space-y-3">
                      {[
                        ['High positive bias', 'SKU-ALPHA-001', '12.8%', 'high'],
                        ['Model changed', 'SKU-DELTA-004', 'Baseline → ETS', 'medium'],
                        ['Low interval coverage', 'SKU-HOTEL-008', '71%', 'medium'],
                      ].map(([title, sku, value, severity]) => (
                        <div key={sku} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3.5">
                          <div className={`rounded-lg p-2 ${severity === 'high' ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-600'}`}>
                            <AlertTriangle className="h-4 w-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">{title}</p>
                            <p className="mt-0.5 text-xs text-slate-500">{sku}</p>
                          </div>
                          <p className="text-xs font-semibold text-slate-700">{value}</p>
                        </div>
                      ))}
                    </div>
                    <div className="mt-5 flex items-center justify-between rounded-xl bg-slate-950 px-4 py-3 text-white">
                      <div><p className="text-xs font-medium">87 decisions ready</p><p className="mt-0.5 text-[10px] text-slate-400">Routine selections handled</p></div>
                      <span className="text-xs font-semibold text-blue-300">Review next →</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="exceptions" className="mx-auto grid max-w-7xl gap-10 px-5 py-20 sm:px-8 lg:grid-cols-[0.75fr_1.25fr] lg:py-24">
          <div>
            <p className="enterprise-kicker">Attention is scarce</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Manage the exceptions, not every line.</h2>
            <p className="mt-4 text-base leading-7 text-slate-600">Routine work stays visible but quiet. Material risks, stale inputs, model changes, and blocked approvals rise to the top with a reason and a clear next action.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              { icon: AlertTriangle, title: 'Prioritized work', copy: 'Severity, business impact, and workflow status guide planner attention.' },
              { icon: BarChart3, title: 'Evidence in context', copy: 'Backtests, bias, intervals, and baseline comparisons sit beside the decision.' },
              { icon: Workflow, title: 'Fewer handoffs', copy: 'Move from import to approval inside one scoped, stateful workflow.' },
            ].map(({ icon: Icon, title, copy }) => (
              <article key={title} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <div className="inline-flex rounded-lg bg-blue-50 p-2.5 text-blue-700"><Icon className="h-5 w-5" /></div>
                <h3 className="mt-5 font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">{copy}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="workflow" className="border-y border-slate-200 bg-slate-950 py-20 text-white lg:py-24">
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-300">One planning workflow</p>
            <h2 className="mt-3 max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl">From source data to a defensible forecast.</h2>
            <div className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 md:grid-cols-4">
              {workflow.map(item => (
                <article key={item.number} className="bg-slate-950 p-6">
                  <p className="text-xs font-semibold text-blue-300">{item.number}</p>
                  <h3 className="mt-8 font-semibold">{item.title}</h3>
                  <p className="mt-3 text-sm leading-6 text-slate-400">{item.copy}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="governance" className="mx-auto grid max-w-7xl items-center gap-12 px-5 py-20 sm:px-8 lg:grid-cols-2 lg:py-24">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-8">
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                ['Immutable inputs', 'Every imported version remains traceable.'],
                ['Scoped access', 'Roles follow company, division, and sales-zone boundaries.'],
                ['Recorded overrides', 'Decisions retain actor, reason, and before/after values.'],
                ['Independent approval', 'Finalize each included sales zone when it is ready.'],
              ].map(([title, copy]) => (
                <div key={title} className="rounded-xl border border-slate-200 bg-white p-5">
                  <ShieldCheck className="h-5 w-5 text-emerald-600" />
                  <p className="mt-4 text-sm font-semibold">{title}</p>
                  <p className="mt-1.5 text-xs leading-5 text-slate-500">{copy}</p>
                </div>
              ))}
            </div>
          </div>
          <div>
            <p className="enterprise-kicker">Governed by design</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Confidence comes from knowing what changed.</h2>
            <p className="mt-5 text-base leading-7 text-slate-600">Cycle-specific inputs, configurations, jobs, selections, overrides, and finalizations stay attached to the decision they produced—not hidden in mutable dataset history.</p>
            <Button className="mt-8" onClick={() => navigate('/onboarding')}>Set up your organization <ArrowRight className="h-4 w-4" /></Button>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-slate-50">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-5 py-8 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="flex items-center gap-2"><img src="/forecast_alchemy_logo.svg" alt="" className="h-6 w-6" /><span className="font-medium text-slate-700">Forecast Alchemy</span></div>
          <p>Controlled demand planning · © 2026</p>
        </div>
      </footer>
    </div>
  );
};

export default Index;
