import React from 'react';
import { AlertTriangle, CheckCircle2, Clock3, Database, FileStack, Waypoints } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiJson } from '@/lib/apiClient';

interface DatasetVersion {
  id: number;
  versionNumber?: number | null;
  status: string;
  uploadedAt: string;
  approvedAt?: string | null;
  fileHash?: string | null;
}

interface DatasetSource {
  id: number;
  name: string;
  status: string;
  division_name: string;
  sales_zone_name: string;
  latest_version_id?: number | null;
  version_number?: number | null;
  versions: DatasetVersion[];
}

interface ImportBatch {
  id: number;
  original_file_name: string;
  import_mode: string;
  status: string;
  error_summary?: string | null;
  created_at: string;
  completed_at?: string | null;
}

interface CycleZone {
  id: number;
  salesZoneName: string;
  status: string;
  datasetSourceName?: string | null;
  datasetVersionId?: number | null;
  datasetVersionNumber?: number | null;
  cleaningRevision: number;
  staleSkuCount: number;
  exclusionReason?: string | null;
  finalizedVersion: number;
  finalizedAt?: string | null;
  jobCounts: { pending: number; running: number; failed: number; notRun: number };
}

interface ForecastCycle {
  id: number;
  name: string;
  status: string;
  division_name?: string | null;
  is_completed: boolean;
  zone_count: number;
  finalized_zones: number;
  excluded_zones: number;
  stale_zones: number;
  missing_versions: number;
  zones: CycleZone[];
}

const dateLabel = (value?: string | null) => value
  ? new Date(value).toLocaleString()
  : '—';

const statusVariant = (status: string) => {
  if (['failed', 'stale'].includes(status)) return 'destructive' as const;
  if (['completed', 'finalized', 'active'].includes(status)) return 'secondary' as const;
  return 'outline' as const;
};

export const CompanyForecastOperations: React.FC<{ companyId: number }> = ({ companyId }) => {
  const query = useQuery({
    queryKey: ['admin-company-forecast-operations', companyId],
    queryFn: async () => {
      const [dataHealth, cycles, jobs] = await Promise.all([
        apiJson<{ sources: DatasetSource[]; importBatches: ImportBatch[] }>(
          `/api/admin/companies/${companyId}/data-health`
        ),
        apiJson<{ cycles: ForecastCycle[] }>(`/api/admin/companies/${companyId}/cycles`),
        apiJson<{ items: Array<Record<string, any>> }>(
          `/api/admin/jobs?companyId=${companyId}&limit=12`
        ),
      ]);
      return { dataHealth, cycles, jobs: jobs.items };
    },
  });

  if (query.isLoading) {
    return <div className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-72" /><Skeleton className="h-72" /></div>;
  }
  if (!query.data) {
    return <p className="text-sm text-red-600">Forecast operations could not be loaded.</p>;
  }

  const { dataHealth, cycles, jobs } = query.data;
  const missingSources = dataHealth.sources.filter(source => !source.latest_version_id);
  const staleZones = cycles.cycles.reduce((total, cycle) => total + Number(cycle.stale_zones || 0), 0);
  const blockedCycles = cycles.cycles.filter(cycle => cycle.status === 'locked'
    && cycle.finalized_zones + cycle.excluded_zones < cycle.zone_count);
  const failedJobs = jobs.filter(job => job.status === 'failed');
  const exceptions = [
    missingSources.length && `${missingSources.length} dataset source(s) need a version`,
    staleZones && `${staleZones} cycle-zone input(s) are stale`,
    blockedCycles.length && `${blockedCycles.length} locked cycle(s) cannot complete`,
    failedJobs.length && `${failedJobs.length} recent optimization job(s) failed`,
  ].filter(Boolean) as string[];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Forecast operations</h2>
          <p className="text-sm text-slate-500">Source lineage, import health, zone progress, and finalization coverage.</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link to={`/admin/operations?companyId=${companyId}`}>Open global job queue</Link>
        </Button>
      </div>

      {exceptions.length > 0 ? (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-700" />
              <div><p className="font-medium text-amber-950">Items requiring attention</p><ul className="mt-1 space-y-1 text-sm text-amber-900">{exceptions.map(item => <li key={item}>• {item}</li>)}</ul></div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <CheckCircle2 className="h-5 w-5" /> No company forecast exceptions are open.
        </div>
      )}

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Database className="h-4 w-4" /> Dataset sources and immutable versions</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {dataHealth.sources.length === 0 && <p className="text-sm text-slate-500">No dataset sources have been configured.</p>}
          {dataHealth.sources.map(source => (
            <details key={source.id} className="rounded-lg border bg-white p-3" open={!source.latest_version_id}>
              <summary className="cursor-pointer list-none">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><p className="font-medium">{source.division_name} × {source.sales_zone_name}</p><p className="text-xs text-slate-500">{source.name} · {source.versions.length} immutable version(s)</p></div>
                  <Badge variant={source.latest_version_id ? 'secondary' : 'destructive'}>{source.latest_version_id ? `Latest v${source.version_number || '?'}` : 'Missing version'}</Badge>
                </div>
              </summary>
              <div className="mt-3 overflow-x-auto border-t pt-3">
                {source.versions.length === 0 ? <p className="text-sm text-red-700">Import an approved dataset version before including this scope in a cycle.</p> : (
                  <Table><TableHeader><TableRow><TableHead>Version</TableHead><TableHead>Status</TableHead><TableHead>Imported</TableHead><TableHead>Approved</TableHead><TableHead>Hash</TableHead></TableRow></TableHeader><TableBody>{source.versions.map(version => <TableRow key={version.id}><TableCell>v{version.versionNumber || '?'}</TableCell><TableCell><Badge variant={statusVariant(version.status)}>{version.status}</Badge></TableCell><TableCell>{dateLabel(version.uploadedAt)}</TableCell><TableCell>{dateLabel(version.approvedAt)}</TableCell><TableCell className="max-w-40 truncate font-mono text-xs">{version.fileHash || '—'}</TableCell></TableRow>)}</TableBody></Table>
                )}
              </div>
            </details>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><FileStack className="h-4 w-4" /> Recent import batches</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {dataHealth.importBatches.length === 0 ? <p className="p-5 text-sm text-slate-500">No import batches have been recorded.</p> : <Table><TableHeader><TableRow><TableHead>File</TableHead><TableHead>Mode</TableHead><TableHead>Status</TableHead><TableHead>Started</TableHead><TableHead>Completed / error</TableHead></TableRow></TableHeader><TableBody>{dataHealth.importBatches.map(batch => <TableRow key={batch.id}><TableCell className="font-medium">{batch.original_file_name}</TableCell><TableCell>{batch.import_mode}</TableCell><TableCell><Badge variant={statusVariant(batch.status)}>{batch.status}</Badge></TableCell><TableCell>{dateLabel(batch.created_at)}</TableCell><TableCell>{batch.error_summary || dateLabel(batch.completed_at)}</TableCell></TableRow>)}</TableBody></Table>}
        </CardContent>
      </Card>

      <div className="space-y-3">
        <div><h3 className="flex items-center gap-2 font-semibold"><Waypoints className="h-4 w-4" /> Cycle and sales-zone progress</h3><p className="text-sm text-slate-500">Each included zone finalizes independently. Finalized versions are view-only.</p></div>
        {cycles.cycles.length === 0 && <Card><CardContent className="p-5 text-sm text-slate-500">No forecast cycles have been created.</CardContent></Card>}
        {cycles.cycles.map(cycle => (
          <Card key={cycle.id} className={cycle.status === 'locked' && !cycle.is_completed ? 'border-amber-300' : ''}>
            <CardHeader className="pb-3"><div className="flex flex-wrap items-center justify-between gap-3"><div><CardTitle className="text-base">{cycle.division_name || 'No division'} · {cycle.name}</CardTitle><p className="mt-1 text-xs text-slate-500">Cycle {cycle.id} · {cycle.status}</p></div><div className="flex flex-wrap gap-2"><Badge variant="outline">{cycle.finalized_zones}/{cycle.zone_count} finalized</Badge>{cycle.excluded_zones > 0 && <Badge variant="outline">{cycle.excluded_zones} excluded</Badge>}{cycle.stale_zones > 0 && <Badge variant="destructive">{cycle.stale_zones} stale</Badge>}{cycle.missing_versions > 0 && <Badge className="bg-amber-100 text-amber-900">{cycle.missing_versions} missing versions</Badge>}</div></div></CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <Table><TableHeader><TableRow><TableHead>Sales zone</TableHead><TableHead>Input version</TableHead><TableHead>Cleaning</TableHead><TableHead>Workflow</TableHead><TableHead>Jobs requiring attention</TableHead><TableHead>Finalization</TableHead></TableRow></TableHeader><TableBody>{cycle.zones.map(zone => <TableRow key={zone.id}><TableCell><p className="font-medium">{zone.salesZoneName}</p><p className="text-xs text-slate-500">{zone.datasetSourceName || 'No source selected'}</p></TableCell><TableCell>{zone.datasetVersionId ? `v${zone.datasetVersionNumber || '?'} · #${zone.datasetVersionId}` : <span className="text-red-700">Missing</span>}</TableCell><TableCell>Revision {zone.cleaningRevision}{zone.staleSkuCount > 0 && <p className="text-xs text-red-700">{zone.staleSkuCount} stale SKU(s)</p>}</TableCell><TableCell><Badge variant={statusVariant(zone.status)}>{zone.status}</Badge>{zone.exclusionReason && <p className="mt-1 max-w-56 text-xs text-slate-500">{zone.exclusionReason}</p>}</TableCell><TableCell className="text-xs">{zone.jobCounts.pending > 0 && <p>{zone.jobCounts.pending} pending</p>}{zone.jobCounts.running > 0 && <p>{zone.jobCounts.running} running</p>}{zone.jobCounts.failed > 0 && <p className="text-red-700">{zone.jobCounts.failed} failed</p>}{zone.jobCounts.notRun > 0 && <p className="text-amber-700">{zone.jobCounts.notRun} not run</p>}{Object.values(zone.jobCounts).every(value => Number(value) === 0) && '—'}</TableCell><TableCell>{zone.finalizedVersion > 0 ? <div><Badge variant="secondary">Final v{zone.finalizedVersion}</Badge><p className="mt-1 text-xs text-slate-500">{dateLabel(zone.finalizedAt)}</p></div> : 'Not finalized'}</TableCell></TableRow>)}</TableBody></Table>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Clock3 className="h-4 w-4" /> Recent optimization work</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0">{jobs.length === 0 ? <p className="p-5 text-sm text-slate-500">No optimization work has been queued.</p> : <Table><TableHeader><TableRow><TableHead>Cycle / zone</TableHead><TableHead>SKU / model</TableHead><TableHead>Status</TableHead><TableHead>Explanation</TableHead><TableHead>Updated</TableHead></TableRow></TableHeader><TableBody>{jobs.map(job => <TableRow key={job.id}><TableCell>{job.cycle_name || 'No cycle'} · {job.sales_zone_name || 'No zone'}</TableCell><TableCell><p className="font-mono text-xs">{job.sku_code}</p><p className="text-xs text-slate-500">{job.method}</p></TableCell><TableCell><Badge variant={statusVariant(job.status)}>{job.status === 'skipped' ? 'Not run' : job.status}</Badge></TableCell><TableCell className="max-w-80 text-xs">{job.error || job.reason || '—'}</TableCell><TableCell>{dateLabel(job.updated_at)}</TableCell></TableRow>)}</TableBody></Table>}</CardContent>
      </Card>
    </div>
  );
};

export const CompanyRecentActivity: React.FC<{
  companyId: number;
  events: Array<{
    id: number;
    action: string;
    outcome: string;
    reason?: string | null;
    actor_username?: string | null;
    created_at: string;
  }>;
}> = ({ companyId, events }) => (
  <Card>
    <CardHeader className="flex-row items-center justify-between space-y-0">
      <div><CardTitle className="text-base">Recent platform and support activity</CardTitle><p className="mt-1 text-sm text-slate-500">Routine customer workflow activity remains collapsed.</p></div>
      <Button asChild variant="outline" size="sm"><Link to={`/admin/audit?companyId=${companyId}`}>Open audit trail</Link></Button>
    </CardHeader>
    <CardContent>
      {events.length === 0 ? <p className="text-sm text-slate-500">No platform actions have been recorded for this company.</p> : <div className="divide-y rounded-lg border">{events.map(event => <div key={event.id} className="flex flex-wrap items-start justify-between gap-3 p-3"><div><p className="font-mono text-xs font-medium">{event.action}</p><p className="mt-1 text-sm text-slate-600">{event.reason || 'No reason recorded.'}</p></div><div className="text-right"><Badge variant={statusVariant(event.outcome)}>{event.outcome}</Badge><p className="mt-1 text-xs text-slate-500">{event.actor_username || 'System'} · {dateLabel(event.created_at)}</p></div></div>)}</div>}
    </CardContent>
  </Card>
);
