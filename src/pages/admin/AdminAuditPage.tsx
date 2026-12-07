import React, { useState } from 'react';
import { Download, Search, ShieldCheck } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch, apiJson } from '@/lib/apiClient';

interface AuditEvent {
  id: number; actor_username?: string; company_name?: string; action: string;
  resource_type?: string; resource_id?: string; reason?: string;
  outcome: 'success' | 'denied' | 'failed'; request_id?: string;
  ip_address?: string; user_agent?: string;
  before_values?: unknown; after_values?: unknown; details?: unknown; created_at: string;
}

const outcomeVariant = (outcome: string) => outcome === 'success' ? 'secondary' : outcome === 'denied' ? 'outline' : 'destructive';

export const AdminAuditPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<AuditEvent | null>(null);
  const search = params.get('search') || '';
  const outcome = params.get('outcome') || 'all';
  const companyId = params.get('companyId') || '';
  const cursor = params.get('cursor') || '';
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (!value || value === 'all') next.delete(key); else next.set(key, value);
    if (key !== 'cursor') next.delete('cursor');
    setParams(next, { replace: true });
  };
  const queryString = new URLSearchParams({
    ...(search ? { search } : {}), ...(outcome !== 'all' ? { outcome } : {}),
    ...(companyId ? { companyId } : {}), ...(cursor ? { cursor } : {}),
  }).toString();
  const query = useQuery({
    queryKey: ['admin-audit', queryString],
    queryFn: () => apiJson<{ items: AuditEvent[]; nextCursor: number | null }>(`/api/admin/audit?${queryString}`),
  });
  const exportAudit = async () => {
    const response = await apiFetch(`/api/admin/audit/export?${queryString}`);
    if (!response.ok) return;
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'forecast-alchemy-admin-audit.csv'; anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm font-medium text-blue-600">Governance</p><h1 className="text-2xl font-bold">Admin audit trail</h1><p className="mt-1 text-sm text-slate-600">Platform and support actions are append-only and sanitized.</p></div><Button variant="outline" onClick={exportAudit}><Download className="mr-2 h-4 w-4" /> Export filtered CSV</Button></div>
      <Card><CardContent className="grid gap-3 p-4 md:grid-cols-[1fr_180px_160px]"><div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input aria-label="Search audit trail" value={search} onChange={event => update('search', event.target.value)} placeholder="Action, actor, company, or reason…" className="pl-9" /></div><Select value={outcome} onValueChange={value => update('outcome', value)}><SelectTrigger aria-label="Audit outcome"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All outcomes</SelectItem><SelectItem value="success">Success</SelectItem><SelectItem value="denied">Denied</SelectItem><SelectItem value="failed">Failed</SelectItem></SelectContent></Select><Input aria-label="Audit company ID" inputMode="numeric" value={companyId} onChange={event => update('companyId', event.target.value.replace(/\D/g, ''))} placeholder="Company ID" /></CardContent></Card>
      <Card><CardContent className="overflow-x-auto p-0">{query.isLoading ? <div className="space-y-2 p-5"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div> : query.data?.items.length === 0 ? <div className="flex flex-col items-center p-12"><ShieldCheck className="h-10 w-10 text-slate-300" /><p className="mt-3 font-medium">No audit events match these filters</p></div> : <Table><TableHeader><TableRow><TableHead>Timestamp</TableHead><TableHead>Outcome</TableHead><TableHead>Action</TableHead><TableHead>Company / actor</TableHead><TableHead>Reason</TableHead><TableHead>Request</TableHead></TableRow></TableHeader><TableBody>{query.data?.items.map(event => <TableRow key={event.id} className="cursor-pointer" onClick={() => setSelected(event)}><TableCell className="whitespace-nowrap text-xs">{new Date(event.created_at).toLocaleString()}</TableCell><TableCell><Badge variant={outcomeVariant(event.outcome)}>{event.outcome}</Badge></TableCell><TableCell><p className="font-mono text-xs">{event.action}</p><p className="text-xs text-slate-500">{[event.resource_type, event.resource_id].filter(Boolean).join(':')}</p></TableCell><TableCell><p className="text-sm">{event.company_name || 'Platform'}</p><p className="text-xs text-slate-500">{event.actor_username || 'System'}</p></TableCell><TableCell className="max-w-sm truncate text-sm">{event.reason || '—'}</TableCell><TableCell className="max-w-[130px] truncate font-mono text-xs text-slate-500">{event.request_id || '—'}</TableCell></TableRow>)}</TableBody></Table>}</CardContent></Card>
      <div className="flex justify-end">{query.data?.nextCursor && <Button variant="outline" onClick={() => update('cursor', String(query.data?.nextCursor))}>Next page</Button>}</div>
      <Dialog open={Boolean(selected)} onOpenChange={open => !open && setSelected(null)}><DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>{selected?.action}</DialogTitle><DialogDescription>{selected?.company_name || 'Platform'} · {selected?.actor_username || 'System'} · {selected && new Date(selected.created_at).toLocaleString()}</DialogDescription></DialogHeader><div className="max-h-[65vh] space-y-4 overflow-y-auto text-sm"><div><p className="font-medium">Reason</p><p className="mt-1 rounded-md bg-slate-50 p-3 text-slate-700">{selected?.reason || 'No reason recorded.'}</p></div>{selected?.before_values != null && <div><p className="font-medium">Before</p><pre className="mt-1 overflow-x-auto rounded-md bg-slate-950 p-3 text-xs text-slate-100">{JSON.stringify(selected.before_values, null, 2)}</pre></div>}{selected?.after_values != null && <div><p className="font-medium">After</p><pre className="mt-1 overflow-x-auto rounded-md bg-slate-950 p-3 text-xs text-slate-100">{JSON.stringify(selected.after_values, null, 2)}</pre></div>}<div><p className="font-medium">Request context</p><p className="mt-1 rounded-md bg-slate-50 p-3 font-mono text-xs text-slate-700">{selected?.request_id || "No request ID"} · {selected?.ip_address || "IP unavailable"}</p><p className="mt-1 break-all text-xs text-slate-500">{selected?.user_agent || "User agent unavailable"}</p></div><div><p className="font-medium">Details</p><pre className="mt-1 overflow-x-auto rounded-md bg-slate-950 p-3 text-xs text-slate-100">{JSON.stringify(selected?.details || {}, null, 2)}</pre></div></div></DialogContent></Dialog>
    </main>
  );
};
