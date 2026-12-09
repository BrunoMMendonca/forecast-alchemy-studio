import React from 'react';
import { AlertTriangle, CheckCircle2, Clock3, Database, HardDrive, Server, Users, XCircle, type LucideIcon } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { apiJson } from '@/lib/apiClient';
import type { AdminOverview } from '@/types/admin';

const bytes = (value: number) => {
  if (!value) return '0 MB';
  return `${(value / (1024 * 1024)).toFixed(value > 1024 ** 3 ? 1 : 0)} MB`;
};

const severityStyle = {
  critical: 'border-red-200 bg-red-50 text-red-900',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  info: 'border-blue-200 bg-blue-50 text-blue-900',
};

export const AdminOverviewPage: React.FC = () => {
  const query = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => apiJson<AdminOverview>('/api/admin/overview'),
    refetchInterval: 10_000,
  });

  if (query.isLoading) {
    return <div className="space-y-5 p-6"><Skeleton className="h-16 w-2/3" /><Skeleton className="h-36 w-full" /><Skeleton className="h-72 w-full" /></div>;
  }
  if (query.isError || !query.data) {
    return (
      <div className="m-6 rounded-xl border border-red-200 bg-white p-6">
        <h1 className="text-xl font-semibold">Admin overview could not be loaded</h1>
        <p className="mt-2 text-sm text-slate-600">{query.error instanceof Error ? query.error.message : 'Unknown error'}</p>
        <Button className="mt-4" onClick={() => query.refetch()}>Retry</Button>
      </div>
    );
  }
  const data = query.data;
  const queue = data.metrics.queueDepth;

  return (
    <main className="space-y-6 p-4 md:p-6" data-testid="admin-overview">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-blue-600">Platform operations</p>
          <h1 className="text-2xl font-bold text-slate-950">Admin overview</h1>
          <p className="mt-1 text-sm text-slate-600">The ordinary is quiet. Items below need attention.</p>
        </div>
        <p className="text-xs text-slate-500">Updated {new Date(data.collectedAt).toLocaleTimeString()}</p>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="System health">
        <Card className={data.system.ready ? 'border-emerald-200' : 'border-red-300'}>
          <CardContent className="flex items-center gap-3 p-4">
            {data.system.ready ? <CheckCircle2 className="h-8 w-8 text-emerald-600" /> : <XCircle className="h-8 w-8 text-red-600" />}
            <div><p className="text-xs text-slate-500">Service</p><p className="font-semibold">{data.system.ready ? 'Ready' : 'Not ready'}</p></div>
          </CardContent>
        </Card>
        <Card><CardContent className="flex items-center gap-3 p-4"><Database className="h-8 w-8 text-blue-600" /><div><p className="text-xs text-slate-500">Database</p><p className="font-semibold capitalize">{data.system.database}</p></div></CardContent></Card>
        <Card><CardContent className="flex items-center gap-3 p-4"><Server className="h-8 w-8 text-violet-600" /><div><p className="text-xs text-slate-500">Workers</p><p className="font-semibold">{data.metrics.workers.fresh} fresh · {data.metrics.workers.stale} stale</p></div></CardContent></Card>
        <Card><CardContent className="flex items-center gap-3 p-4"><HardDrive className="h-8 w-8 text-cyan-700" /><div><p className="text-xs text-slate-500">Artifacts</p><p className="font-semibold capitalize">{data.system.artifactStorage.driver}</p></div></CardContent></Card>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="Operational totals">
        {([
          ['Companies', data.counts.companies || 0, Users],
          ['Pending', queue.pending || 0, Clock3],
          ['Running', queue.running || 0, Server],
          ['Failed', queue.failed || 0, XCircle],
          ['API memory', bytes(data.metrics.apiMemoryRssBytes), HardDrive],
        ] as Array<[string, string | number, LucideIcon]>).map(([label, value, Icon]) => (
          <Card key={String(label)}><CardContent className="p-4"><div className="flex items-center justify-between"><p className="text-sm text-slate-500">{label}</p><Icon className="h-4 w-4 text-slate-400" /></div><p className="mt-2 text-2xl font-semibold">{value}</p></CardContent></Card>
        ))}
      </section>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div><CardTitle>Exception inbox</CardTitle><p className="mt-1 text-sm text-slate-500">Ordered by operational severity.</p></div>
          <Badge variant={data.exceptions.length ? 'destructive' : 'secondary'}>{data.exceptions.length}</Badge>
        </CardHeader>
        <CardContent>
          {data.exceptions.length === 0 ? (
            <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-5 text-emerald-800">
              <CheckCircle2 className="h-6 w-6" />
              <div><p className="font-medium">No platform exceptions</p><p className="text-sm">Services, workers, companies, and active forecasting work look healthy.</p></div>
            </div>
          ) : (
            <div className="space-y-3">
              {data.exceptions.map(exception => (
                <Link key={exception.id} to={exception.href} className={`flex items-start justify-between gap-4 rounded-lg border p-4 transition hover:shadow-sm ${severityStyle[exception.severity]}`}>
                  <div className="flex gap-3">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                    <div><p className="font-semibold">{exception.title}</p><p className="mt-1 text-sm opacity-80">{exception.description}</p></div>
                  </div>
                  <Badge variant="outline" className="capitalize">{exception.severity}</Badge>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
};
