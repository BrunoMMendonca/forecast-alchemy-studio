import React from 'react';
import { AlertTriangle, ArrowRight, Building2, CheckCircle2, Search } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiJson } from '@/lib/apiClient';
import type { AdminCompany } from '@/types/admin';

interface CompanyPage {
  items: AdminCompany[];
  nextCursor: number | null;
}

export const AdminCompaniesPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const search = params.get('search') || '';
  const status = params.get('status') || 'all';
  const setup = params.get('setup') || 'all';
  const exception = params.get('exception') || 'all';
  const cursor = params.get('cursor') || '';

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (!value || value === 'all') next.delete(key); else next.set(key, value);
    if (key !== 'cursor') next.delete('cursor');
    setParams(next, { replace: true });
  };

  const queryString = new URLSearchParams({
    ...(search ? { search } : {}),
    ...(status !== 'all' ? { status } : {}),
    ...(setup !== 'all' ? { setup } : {}),
    ...(exception !== 'all' ? { exception } : {}),
    ...(cursor ? { cursor } : {}),
  }).toString();
  const query = useQuery({
    queryKey: ['admin-companies', queryString],
    queryFn: () => apiJson<CompanyPage>(`/api/admin/companies?${queryString}`),
  });

  return (
    <main className="space-y-5 p-4 md:p-6">
      <div>
        <p className="text-sm font-medium text-blue-600">Tenants</p>
        <h1 className="text-2xl font-bold">Companies</h1>
        <p className="mt-1 text-sm text-slate-600">Find organizations that need setup, data, access, or forecast intervention.</p>
      </div>
      <Card>
        <CardContent className="grid gap-3 p-4 md:grid-cols-[minmax(240px,1fr)_180px_180px_220px]">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input aria-label="Search companies" value={search} onChange={event => update('search', event.target.value)} placeholder="Search company or country…" className="pl-9" />
          </div>
          <Select value={status} onValueChange={value => update('status', value)}><SelectTrigger aria-label="Company status"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem><SelectItem value="active">Active</SelectItem><SelectItem value="suspended">Suspended</SelectItem></SelectContent></Select>
          <Select value={setup} onValueChange={value => update('setup', value)}><SelectTrigger aria-label="Setup status"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All setup states</SelectItem><SelectItem value="complete">Setup complete</SelectItem><SelectItem value="incomplete">Setup incomplete</SelectItem></SelectContent></Select>
          <Select value={exception} onValueChange={value => update('exception', value)}><SelectTrigger aria-label="Exception type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All companies</SelectItem><SelectItem value="locked-users">Locked users</SelectItem><SelectItem value="missing-data">Missing dataset versions</SelectItem><SelectItem value="stale-zones">Stale cycle zones</SelectItem><SelectItem value="blocked-finalizations">Blocked finalizations</SelectItem><SelectItem value="failed-jobs">Failed jobs</SelectItem></SelectContent></Select>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {query.isLoading ? <div className="space-y-2 p-5"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div> : query.isError ? (
            <div className="p-6"><p className="font-medium text-red-700">Companies could not be loaded.</p><p className="mt-1 text-sm text-slate-600">{query.error instanceof Error ? query.error.message : 'Unknown error'}</p><Button className="mt-4" onClick={() => query.refetch()}>Retry</Button></div>
          ) : query.data?.items.length === 0 ? (
            <div className="flex flex-col items-center p-12 text-center"><Building2 className="h-10 w-10 text-slate-300" /><p className="mt-3 font-medium">No companies match these filters</p><Button variant="link" onClick={() => setParams({})}>Clear filters</Button></div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Company</TableHead><TableHead>Status</TableHead><TableHead>Setup</TableHead><TableHead>Structure</TableHead><TableHead>Exceptions</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>
                  {query.data?.items.map(company => (
                    <TableRow key={company.id}>
                      <TableCell><p className="font-medium">{company.name}</p><p className="text-xs text-slate-500">{company.country || 'No country'} · {company.user_count || 0} users</p></TableCell>
                      <TableCell><Badge variant={company.is_active ? 'secondary' : 'destructive'}>{company.is_active ? 'Active' : 'Suspended'}</Badge></TableCell>
                      <TableCell>{company.setup_completed ? <span className="flex items-center gap-1 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Complete</span> : <span className="flex items-center gap-1 text-sm text-amber-700"><AlertTriangle className="h-4 w-4" /> Incomplete</span>}</TableCell>
                      <TableCell className="text-sm text-slate-600">{company.division_count || 0} divisions · {company.sales_zone_count || 0} zones<br />{company.source_count || 0} data sources</TableCell>
                      <TableCell><Badge variant={company.exception_count ? 'destructive' : 'outline'}>{company.exception_count || 0}</Badge></TableCell>
                      <TableCell className="text-right"><Button asChild variant="ghost" size="sm"><Link to={`/admin/companies/${company.id}`}>Manage <ArrowRight className="ml-2 h-4 w-4" /></Link></Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
      <div className="flex justify-end">
        {query.data?.nextCursor && <Button variant="outline" onClick={() => update('cursor', String(query.data?.nextCursor))}>Next page</Button>}
      </div>
    </main>
  );
};
