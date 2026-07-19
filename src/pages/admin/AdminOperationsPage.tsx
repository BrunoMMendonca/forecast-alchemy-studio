import React, { useState } from 'react';
import { Ban, Clock3, Play, Search, Server, SkipForward, XCircle } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AdminActionDialog } from '@/components/admin/AdminActionDialog';
import { apiJson } from '@/lib/apiClient';

interface AdminJob {
  id: number; company_id: number; company_name: string; cycle_name?: string;
  sales_zone_name?: string; sku_code: string; method: string; status: string;
  progress: number; error?: string; created_at: string; runtime_seconds: number;
  reason?: string; protected: boolean;
}

const bytes = (value: number) => `${(Number(value || 0) / (1024 * 1024)).toFixed(0)} MB`;
const runtime = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s` : `${Math.round(seconds || 0)}s`;

const statusVariant = (status: string) => status === 'failed' ? 'destructive' : status === 'completed' ? 'secondary' : 'outline';

export const AdminOperationsPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const tab = params.get('tab') || 'jobs';
  const status = params.get('status') || 'all';
  const search = params.get('search') || '';
  const companyId = params.get('companyId') || '';
  const cycleId = params.get('cycleId') || '';
  const salesZoneId = params.get('salesZoneId') || '';
  const cursor = params.get('cursor') || '';
  const [jobAction, setJobAction] = useState<{ job: AdminJob; action: 'retry' | 'cancel' | 'dismiss' } | null>(null);
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (!value || value === 'all') next.delete(key); else next.set(key, value);
    if (key !== 'cursor') next.delete('cursor');
    setParams(next, { replace: true });
  };
  const jobQueryString = new URLSearchParams({
    ...(status !== 'all' ? { status } : {}), ...(search ? { search } : {}),
    ...(companyId ? { companyId } : {}), ...(cycleId ? { cycleId } : {}),
    ...(salesZoneId ? { salesZoneId } : {}), ...(cursor ? { cursor } : {}),
  }).toString();
  const jobs = useQuery({
    queryKey: ['admin-jobs', jobQueryString],
    queryFn: () => apiJson<{ items: AdminJob[]; nextCursor: number | null }>(`/api/admin/jobs?${jobQueryString}`),
    enabled: tab === 'jobs', refetchInterval: 5000,
  });
  const workers = useQuery({
    queryKey: ['admin-workers'], queryFn: () => apiJson<any>('/api/admin/workers'),
    enabled: tab === 'workers', refetchInterval: 5000,
  });

  return (
    <main className="space-y-5 p-4 md:p-6">
      <div><p className="text-sm font-medium text-blue-600">Forecast operations</p><h1 className="text-2xl font-bold">Jobs & workers</h1><p className="mt-1 text-sm text-slate-600">Recover eligible work without changing finalized forecast history.</p></div>
      <Tabs value={tab} onValueChange={value => update('tab', value)}>
        <TabsList><TabsTrigger value="jobs">Optimization jobs</TabsTrigger><TabsTrigger value="workers">Workers</TabsTrigger></TabsList>
        <TabsContent value="jobs" className="space-y-4 pt-3">
          <Card><CardContent className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-[minmax(280px,1fr)_170px_130px_130px_130px]"><div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input aria-label="Search optimization jobs" value={search} onChange={event => update('search', event.target.value)} placeholder="SKU, model, company, or failure…" className="pl-9" /></div><Select value={status} onValueChange={value => update('status', value)}><SelectTrigger aria-label="Job status"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem><SelectItem value="pending">Pending</SelectItem><SelectItem value="running">Running</SelectItem><SelectItem value="completed">Completed</SelectItem><SelectItem value="failed">Failed</SelectItem><SelectItem value="cancelled">Cancelled</SelectItem><SelectItem value="skipped">Not run</SelectItem></SelectContent></Select><Input aria-label="Company ID" inputMode="numeric" value={companyId} onChange={event => update('companyId', event.target.value.replace(/\D/g, ''))} placeholder="Company ID" /><Input aria-label="Cycle ID" inputMode="numeric" value={cycleId} onChange={event => update('cycleId', event.target.value.replace(/\D/g, ''))} placeholder="Cycle ID" /><Input aria-label="Sales zone ID" inputMode="numeric" value={salesZoneId} onChange={event => update('salesZoneId', event.target.value.replace(/\D/g, ''))} placeholder="Zone ID" /></CardContent></Card>
          <Card><CardContent className="overflow-x-auto p-0">{jobs.isLoading ? <div className="space-y-2 p-5"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div> : jobs.data?.items.length === 0 ? <div className="p-12 text-center"><Clock3 className="mx-auto h-9 w-9 text-slate-300" /><p className="mt-3 font-medium">No jobs match these filters</p></div> : <Table><TableHeader><TableRow><TableHead>Company / cycle</TableHead><TableHead>SKU / model</TableHead><TableHead>Status</TableHead><TableHead>Runtime</TableHead><TableHead>Explanation</TableHead><TableHead /></TableRow></TableHeader><TableBody>{jobs.data?.items.map(job => <TableRow key={job.id}><TableCell><Button asChild variant="link" className="h-auto p-0 font-medium"><Link to={`/admin/companies/${job.company_id}`}>{job.company_name}</Link></Button><p className="text-xs text-slate-500">{job.cycle_name || 'No cycle'} · {job.sales_zone_name || 'No zone'}</p></TableCell><TableCell><p className="font-mono text-xs">{job.sku_code}</p><p className="text-xs text-slate-500">{job.method}</p></TableCell><TableCell><Badge variant={statusVariant(job.status)}>{job.status === 'skipped' ? 'Not run' : job.status}</Badge>{job.protected && <p className="mt-1 text-xs text-emerald-700">Finalized history protected</p>}</TableCell><TableCell className="text-sm">{runtime(job.runtime_seconds)}</TableCell><TableCell className="max-w-xs text-xs text-slate-600">{job.error || job.reason || '—'}</TableCell><TableCell><div className="flex justify-end gap-1">{['failed', 'cancelled'].includes(job.status) && !job.protected && <Button title="Retry" variant="ghost" size="icon" onClick={() => setJobAction({ job, action: 'retry' })}><Play className="h-4 w-4 text-emerald-600" /></Button>}{['pending', 'running'].includes(job.status) && !job.protected && <Button title="Cancel" variant="ghost" size="icon" onClick={() => setJobAction({ job, action: 'cancel' })}><Ban className="h-4 w-4 text-red-600" /></Button>}{['completed', 'failed', 'cancelled', 'skipped'].includes(job.status) && <Button title="Dismiss" variant="ghost" size="icon" onClick={() => setJobAction({ job, action: 'dismiss' })}><SkipForward className="h-4 w-4" /></Button>}</div></TableCell></TableRow>)}</TableBody></Table>}</CardContent></Card>
          <div className="flex justify-end">{jobs.data?.nextCursor && <Button variant="outline" onClick={() => update('cursor', String(jobs.data?.nextCursor))}>Next page</Button>}</div>
        </TabsContent>
        <TabsContent value="workers" className="space-y-4 pt-3">
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">Workers recover stale leases automatically. Infrastructure restarts remain outside this portal.</div>
          {workers.isLoading ? <Skeleton className="h-72" /> : <div className="grid gap-4 lg:grid-cols-2">{workers.data?.workers.map((worker: any) => <Card key={worker.worker_id} className={worker.fresh ? 'border-emerald-200' : 'border-red-200'}><CardContent className="p-5"><div className="flex items-start justify-between"><div className="flex gap-3"><Server className={`h-7 w-7 ${worker.fresh ? 'text-emerald-600' : 'text-red-600'}`} /><div><p className="font-semibold">{worker.hostname}</p><p className="font-mono text-xs text-slate-500">{worker.worker_id}</p></div></div><Badge variant={worker.fresh ? 'secondary' : 'destructive'}>{worker.fresh ? 'Fresh' : 'Stale'}</Badge></div><div className="mt-5 grid grid-cols-3 gap-3 text-sm"><div><p className="text-slate-500">Capacity</p><p className="font-semibold">{worker.active_jobs}/{worker.concurrency_limit}</p></div><div><p className="text-slate-500">Memory</p><p className="font-semibold">{bytes(worker.memory_rss_bytes)}</p></div><div><p className="text-slate-500">Last seen</p><p className="font-semibold">{new Date(worker.last_seen_at).toLocaleTimeString()}</p></div></div></CardContent></Card>)}</div>}
          {!workers.isLoading && workers.data?.workers.length === 0 && <Card><CardContent className="flex items-center gap-3 p-6 text-amber-800"><XCircle className="h-6 w-6" /> No worker heartbeat has been recorded.</CardContent></Card>}
        </TabsContent>
      </Tabs>
      <AdminActionDialog open={Boolean(jobAction)} onOpenChange={open => !open && setJobAction(null)} title={`${jobAction?.action} optimization job ${jobAction?.job.id}`} description={jobAction?.action === 'retry' ? 'The existing job will return to the pending queue. No finalized values are copied or changed.' : jobAction?.action === 'cancel' ? 'Pending or running work will be cancelled cooperatively.' : 'The terminal entry will be hidden from queue views; its audit history remains.'} actionLabel={jobAction?.action || 'Confirm'} destructive={jobAction?.action === 'cancel'} onConfirm={async reason => { await apiJson(`/api/admin/jobs/${jobAction?.job.id}/${jobAction?.action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) }); client.invalidateQueries({ queryKey: ['admin-jobs'] }); }} />
    </main>
  );
};
