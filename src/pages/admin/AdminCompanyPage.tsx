import React, { useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Ban, CheckCircle2, Copy, Database,
  FileClock, KeyRound, LockKeyholeOpen, PlayCircle, Plus, RefreshCw,
  ShieldCheck, UserCog, UserMinus, UserPlus, Users, Waypoints,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { AdminActionDialog } from '@/components/admin/AdminActionDialog';
import { CompanyForecastOperations, CompanyRecentActivity } from '@/components/admin/CompanyForecastOperations';
import { apiJson, setSupportSession } from '@/lib/apiClient';
import type { AdminCompany, AdminUser, RoleAssignment, SupportSession } from '@/types/admin';

interface CompanyDetailResponse {
  company: AdminCompany;
  counts: Record<string, number>;
  recentJobs: Array<Record<string, any>>;
  recentActivity: Array<{
    id: number; action: string; outcome: string; reason?: string | null;
    actor_username?: string | null; created_at: string;
  }>;
}
interface UserResponse {
  users: AdminUser[];
  invitations: Array<Record<string, any>>;
  scopes: { divisions: Array<{ id: number; name: string }>; salesZones: Array<{ id: number; name: string }> };
}

const roleLabels: Record<string, string> = {
  company_admin: 'Company admin', division_admin: 'Division admin',
  sales_zone_admin: 'Sales-zone admin', analyst: 'Analyst', viewer: 'Viewer',
};

const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleString() : 'Never';

const ScopeFields: React.FC<{
  role: RoleAssignment;
  scopes: UserResponse['scopes'];
  onChange: (next: RoleAssignment) => void;
}> = ({ role, scopes, onChange }) => {
  if (role.roleType === 'division_admin') {
    return <Select value={role.divisionId ? String(role.divisionId) : ''} onValueChange={value => onChange({ ...role, divisionId: Number(value), salesZoneId: null })}><SelectTrigger aria-label="Division scope"><SelectValue placeholder="Choose division" /></SelectTrigger><SelectContent>{scopes.divisions.map(scope => <SelectItem key={scope.id} value={String(scope.id)}>{scope.name}</SelectItem>)}</SelectContent></Select>;
  }
  if (role.roleType === 'sales_zone_admin') {
    return <Select value={role.salesZoneId ? String(role.salesZoneId) : ''} onValueChange={value => onChange({ ...role, salesZoneId: Number(value), divisionId: null })}><SelectTrigger aria-label="Sales-zone scope"><SelectValue placeholder="Choose sales zone" /></SelectTrigger><SelectContent>{scopes.salesZones.map(scope => <SelectItem key={scope.id} value={String(scope.id)}>{scope.name}</SelectItem>)}</SelectContent></Select>;
  }
  if (role.roleType === 'analyst' || role.roleType === 'viewer') {
    const value = role.divisionId ? `division:${role.divisionId}` : role.salesZoneId ? `zone:${role.salesZoneId}` : 'company';
    return <Select value={value} onValueChange={next => {
      if (next === 'company') onChange({ ...role, divisionId: null, salesZoneId: null });
      else if (next.startsWith('division:')) onChange({ ...role, divisionId: Number(next.split(':')[1]), salesZoneId: null });
      else onChange({ ...role, salesZoneId: Number(next.split(':')[1]), divisionId: null });
    }}><SelectTrigger aria-label="Role scope"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="company">Whole company</SelectItem>{scopes.divisions.map(scope => <SelectItem key={`d-${scope.id}`} value={`division:${scope.id}`}>Division · {scope.name}</SelectItem>)}{scopes.salesZones.map(scope => <SelectItem key={`z-${scope.id}`} value={`zone:${scope.id}`}>Sales zone · {scope.name}</SelectItem>)}</SelectContent></Select>;
  }
  return <div className="rounded-md border bg-slate-50 px-3 py-2 text-sm text-slate-500">Whole company</div>;
};

const RolesDialog: React.FC<{
  user: AdminUser | null;
  scopes: UserResponse['scopes'];
  onClose: () => void;
  onSaved: () => void;
}> = ({ user, scopes, onClose, onSaved }) => {
  const [roles, setRoles] = useState<RoleAssignment[]>([]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setRoles(user?.roles?.map(role => ({ ...role })) || []);
    setReason(''); setError('');
  }, [user]);
  const save = async () => {
    if (!user || reason.trim().length < 10 || roles.length === 0) return;
    setSaving(true); setError('');
    try {
      await apiJson(`/api/admin/users/${user.id}/roles`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roles, reason: reason.trim() }),
      });
      onSaved(); onClose();
    } catch (saveError) { setError(saveError instanceof Error ? saveError.message : 'Role update failed.'); }
    finally { setSaving(false); }
  };
  return <Dialog open={Boolean(user)} onOpenChange={open => !open && onClose()}><DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>Edit roles · {user?.username}</DialogTitle><DialogDescription>Each assignment is independently scoped and enforced by the tenant API.</DialogDescription></DialogHeader><div className="max-h-[55vh] space-y-3 overflow-y-auto py-2">{roles.map((role, index) => <div key={index} className="grid gap-2 rounded-lg border p-3 md:grid-cols-[190px_1fr_auto]"><Select value={role.roleType} onValueChange={value => setRoles(current => current.map((item, itemIndex) => itemIndex === index ? { roleType: value as RoleAssignment['roleType'], divisionId: null, salesZoneId: null } : item))}><SelectTrigger aria-label={`Role ${index + 1}`}><SelectValue /></SelectTrigger><SelectContent>{Object.entries(roleLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select><ScopeFields role={role} scopes={scopes} onChange={next => setRoles(current => current.map((item, itemIndex) => itemIndex === index ? next : item))} /><Button variant="ghost" size="sm" onClick={() => setRoles(current => current.filter((_, itemIndex) => itemIndex !== index))}>Remove</Button></div>)}<Button variant="outline" size="sm" onClick={() => setRoles(current => [...current, { roleType: 'viewer', divisionId: null, salesZoneId: null }])}><Plus className="mr-2 h-4 w-4" /> Add assignment</Button><div className="space-y-2"><Label htmlFor="role-reason">Reason</Label><Textarea id="role-reason" value={reason} onChange={event => setReason(event.target.value)} placeholder="Why is this access change required?" />{error && <p className="text-sm text-red-600">{error}</p>}</div></div><DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving || roles.length === 0 || reason.trim().length < 10}>{saving ? 'Saving…' : 'Update roles'}</Button></DialogFooter></DialogContent></Dialog>;
};

const InviteDialog: React.FC<{
  open: boolean; companyId: number; scopes: UserResponse['scopes'];
  onOpenChange: (open: boolean) => void; onCreated: (path: string) => void;
}> = ({ open, companyId, scopes, onOpenChange, onCreated }) => {
  const [form, setForm] = useState({ email: '', username: '', firstName: '', lastName: '', reason: '' });
  const [role, setRole] = useState<RoleAssignment>({ roleType: 'viewer', divisionId: null, salesZoneId: null });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setSaving(true); setError('');
    try {
      const result = await apiJson<{ acceptancePath: string }>(`/api/admin/companies/${companyId}/invitations`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, roles: [role] }),
      });
      onCreated(result.acceptancePath); onOpenChange(false);
      setForm({ email: '', username: '', firstName: '', lastName: '', reason: '' });
    } catch (saveError) { setError(saveError instanceof Error ? saveError.message : 'Invitation failed.'); }
    finally { setSaving(false); }
  };
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-xl"><DialogHeader><DialogTitle>Invite customer user</DialogTitle><DialogDescription>The acceptance link is shown once. No temporary password is created.</DialogDescription></DialogHeader><div className="grid gap-3 py-2 sm:grid-cols-2"><div className="space-y-1"><Label>Email</Label><Input value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} /></div><div className="space-y-1"><Label>Username</Label><Input value={form.username} onChange={event => setForm({ ...form, username: event.target.value })} /></div><div className="space-y-1"><Label>First name</Label><Input value={form.firstName} onChange={event => setForm({ ...form, firstName: event.target.value })} /></div><div className="space-y-1"><Label>Last name</Label><Input value={form.lastName} onChange={event => setForm({ ...form, lastName: event.target.value })} /></div><div className="space-y-1"><Label>Initial role</Label><Select value={role.roleType} onValueChange={value => setRole({ roleType: value as RoleAssignment['roleType'], divisionId: null, salesZoneId: null })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(roleLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></div><div className="space-y-1"><Label>Scope</Label><ScopeFields role={role} scopes={scopes} onChange={setRole} /></div><div className="space-y-1 sm:col-span-2"><Label>Reason</Label><Textarea value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} placeholder="Why is this user being invited?" /></div>{error && <p className="text-sm text-red-600 sm:col-span-2">{error}</p>}</div><DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={submit} disabled={saving || !form.email.includes('@') || form.username.length < 2 || form.reason.trim().length < 10}>{saving ? 'Creating…' : 'Create invitation'}</Button></DialogFooter></DialogContent></Dialog>;
};

const ActiveSessionsCell: React.FC<{ user: AdminUser }> = ({ user }) => {
  const sessions = user.sessions || [];
  if (sessions.length === 0) return <span>0</span>;
  return (
    <details className="min-w-32">
      <summary className="cursor-pointer text-sm font-medium text-blue-700">
        {sessions.length} active
      </summary>
      <div className="mt-2 space-y-2">
        {sessions.map(session => (
          <div key={session.id} className="rounded border bg-slate-50 p-2 text-xs text-slate-600">
            <p className="font-mono">Session {session.id}</p>
            <p>{session.ipAddress || 'IP unavailable'}</p>
            <p className="max-w-52 truncate" title={session.userAgent || ''}>{session.userAgent || 'Unknown client'}</p>
            <p>Last used {dateLabel(session.lastUsedAt)}</p>
          </div>
        ))}
      </div>
    </details>
  );
};

const UsersPanel: React.FC<{ companyId: number }> = ({ companyId }) => {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['admin-company-users', companyId], queryFn: () => apiJson<UserResponse>(`/api/admin/companies/${companyId}/users`) });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [acceptancePath, setAcceptancePath] = useState('');
  const [roleUser, setRoleUser] = useState<AdminUser | null>(null);
  const [userAction, setUserAction] = useState<{ user: AdminUser; action: string } | null>(null);
  const [invitationAction, setInvitationAction] = useState<any>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ['admin-company-users', companyId] });
  if (query.isLoading) return <Skeleton className="h-72 w-full" />;
  if (!query.data) return <p className="text-sm text-red-600">Users could not be loaded.</p>;
  return <div className="space-y-5"><div className="flex justify-between"><div><h2 className="text-lg font-semibold">Users & access</h2><p className="text-sm text-slate-500">Roles, sessions, lockouts, and invitations.</p></div><Button onClick={() => setInviteOpen(true)}><UserPlus className="mr-2 h-4 w-4" /> Invite user</Button></div>{acceptancePath && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 p-4"><div><p className="font-medium text-blue-900">Invitation link created</p><p className="break-all text-sm text-blue-700">{window.location.origin}{acceptancePath}</p></div><Button variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(`${window.location.origin}${acceptancePath}`)}><Copy className="mr-2 h-4 w-4" /> Copy</Button></div>}<Card><CardContent className="overflow-x-auto p-0"><Table><TableHeader><TableRow><TableHead>User</TableHead><TableHead>Roles</TableHead><TableHead>Last login</TableHead><TableHead>Sessions</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader><TableBody>{query.data.users.map(user => <TableRow key={user.id}><TableCell><p className="font-medium">{user.username}</p><p className="text-xs text-slate-500">{user.email}</p></TableCell><TableCell><div className="flex max-w-sm flex-wrap gap-1">{user.roles.map((role, index) => <Badge key={index} variant="outline">{roleLabels[role.roleType]}{role.divisionName ? ` · ${role.divisionName}` : role.salesZoneName ? ` · ${role.salesZoneName}` : ''}</Badge>)}</div></TableCell><TableCell className="text-sm">{dateLabel(user.last_login)}</TableCell><TableCell><ActiveSessionsCell user={user} /></TableCell><TableCell>{user.locked_until && new Date(user.locked_until) > new Date() ? <Badge variant="destructive">Locked</Badge> : <Badge variant={user.is_active ? 'secondary' : 'outline'}>{user.is_active ? 'Active' : 'Inactive'}</Badge>}</TableCell><TableCell><div className="flex justify-end gap-1"><Button title="Edit roles" variant="ghost" size="icon" onClick={() => setRoleUser(user)}><UserCog className="h-4 w-4" /></Button>{user.locked_until && <Button title="Unlock" variant="ghost" size="icon" onClick={() => setUserAction({ user, action: 'unlock' })}><LockKeyholeOpen className="h-4 w-4" /></Button>}<Button title="Revoke sessions" variant="ghost" size="icon" onClick={() => setUserAction({ user, action: 'revoke-sessions' })}><KeyRound className="h-4 w-4" /></Button><Button title={user.is_active ? 'Deactivate' : 'Reactivate'} variant="ghost" size="icon" onClick={() => setUserAction({ user, action: user.is_active ? 'deactivate' : 'reactivate' })}>{user.is_active ? <UserMinus className="h-4 w-4 text-red-600" /> : <RefreshCw className="h-4 w-4 text-emerald-600" />}</Button></div></TableCell></TableRow>)}</TableBody></Table></CardContent></Card><Card><CardHeader><CardTitle className="text-base">Invitations</CardTitle></CardHeader><CardContent>{query.data.invitations.length === 0 ? <p className="text-sm text-slate-500">No invitations.</p> : <div className="space-y-2">{query.data.invitations.map(invitation => <div key={invitation.id} className="flex items-center justify-between rounded-lg border p-3"><div><p className="font-medium">{invitation.email}</p><p className="text-xs text-slate-500">{invitation.status} · expires {dateLabel(invitation.expires_at)}</p></div>{invitation.status === 'pending' && <Button variant="outline" size="sm" onClick={() => setInvitationAction(invitation)}>Cancel</Button>}</div>)}</div>}</CardContent></Card><InviteDialog open={inviteOpen} companyId={companyId} scopes={query.data.scopes} onOpenChange={setInviteOpen} onCreated={path => { setAcceptancePath(path); refresh(); }} /><RolesDialog user={roleUser} scopes={query.data.scopes} onClose={() => setRoleUser(null)} onSaved={refresh} /><AdminActionDialog open={Boolean(userAction)} onOpenChange={open => !open && setUserAction(null)} title={`${userAction?.action.replace('-', ' ')} user`} description={`Apply this audited access action to ${userAction?.user.username}.`} actionLabel={userAction?.action || 'Confirm'} destructive={userAction?.action === 'deactivate' || userAction?.action === 'revoke-sessions'} onConfirm={async reason => { await apiJson(`/api/admin/users/${userAction?.user.id}/${userAction?.action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) }); refresh(); }} /><AdminActionDialog open={Boolean(invitationAction)} onOpenChange={open => !open && setInvitationAction(null)} title="Cancel invitation" description={`Invalidate the pending invitation for ${invitationAction?.email}.`} actionLabel="Cancel invitation" destructive onConfirm={async reason => { await apiJson(`/api/admin/invitations/${invitationAction?.id}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) }); refresh(); }} /></div>;
};

export const AdminCompanyPage: React.FC = () => {
  const { companyId: rawCompanyId } = useParams();
  const companyId = Number(rawCompanyId);
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'overview';
  const [companyAction, setCompanyAction] = useState<'suspend' | 'restore' | null>(null);
  const [supportDestination, setSupportDestination] = useState<string | null>(null);
  const detail = useQuery({ queryKey: ['admin-company', companyId], queryFn: () => apiJson<CompanyDetailResponse>(`/api/admin/companies/${companyId}`), enabled: Number.isInteger(companyId) });
  const organization = useQuery({ queryKey: ['admin-company-organization', companyId], queryFn: () => apiJson<any>(`/api/admin/companies/${companyId}/organization`), enabled: tab === 'organization' });
  const dataHealth = useQuery({ queryKey: ['admin-company-data', companyId], queryFn: () => apiJson<any>(`/api/admin/companies/${companyId}/data-health`), enabled: tab === 'data' });
  const cycles = useQuery({ queryKey: ['admin-company-cycles', companyId], queryFn: () => apiJson<any>(`/api/admin/companies/${companyId}/cycles`), enabled: tab === 'cycles' });
  if (detail.isLoading) return <div className="p-6"><Skeleton className="h-16 w-2/3" /><Skeleton className="mt-5 h-96 w-full" /></div>;
  if (!detail.data) return <div className="p-6"><p className="text-red-600">Company details could not be loaded.</p><Button asChild variant="link"><Link to="/admin/companies">Back to companies</Link></Button></div>;
  const { company, counts } = detail.data;
  const updateAll = () => { client.invalidateQueries({ queryKey: ['admin-company', companyId] }); client.invalidateQueries({ queryKey: ['admin-companies'] }); };
  const startSupport = async (reason: string) => {
    const result = await apiJson<{ supportSession: SupportSession }>('/api/admin/support-sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, reason }) });
    setSupportSession(result.supportSession.id, companyId);
    navigate(supportDestination || '/forecast');
  };
  return <main className="space-y-5 p-4 md:p-6"><Button asChild variant="ghost" className="-ml-3"><Link to="/admin/companies"><ArrowLeft className="mr-2 h-4 w-4" /> Companies</Link></Button><div className="flex flex-wrap items-start justify-between gap-4"><div><div className="flex items-center gap-2"><h1 className="text-2xl font-bold">{company.name}</h1><Badge variant={company.is_active ? 'secondary' : 'destructive'}>{company.is_active ? 'Active' : 'Suspended'}</Badge>{!company.setup_completed && <Badge className="bg-amber-100 text-amber-800">Setup incomplete</Badge>}</div><p className="mt-1 text-sm text-slate-500">Company {company.id} · {company.country || 'No country configured'}</p>{company.suspension_reason && <p className="mt-2 text-sm text-red-700">Suspended: {company.suspension_reason}</p>}</div><div className="flex flex-wrap gap-2"><Button onClick={() => setSupportDestination('/forecast')}><Waypoints className="mr-2 h-4 w-4" /> Open support workspace</Button><Button variant="outline" onClick={() => setCompanyAction(company.is_active ? 'suspend' : 'restore')}>{company.is_active ? <><Ban className="mr-2 h-4 w-4" /> Suspend</> : <><PlayCircle className="mr-2 h-4 w-4" /> Restore</>}</Button></div></div><Tabs value={tab} onValueChange={value => setParams({ tab: value }, { replace: true })}><TabsList className="h-auto flex-wrap justify-start"><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="users">Users & access</TabsTrigger><TabsTrigger value="organization">Organization</TabsTrigger><TabsTrigger value="operations">Forecast operations</TabsTrigger><TabsTrigger value="data">Data health</TabsTrigger><TabsTrigger value="cycles">Forecast cycles</TabsTrigger></TabsList><TabsContent value="overview" className="space-y-4 pt-3"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{[['Users', counts.users, Users], ['Dataset sources', counts.dataset_sources, Database], ['Cycles', counts.cycles, FileClock], ['Stale zones', counts.stale_zones, AlertTriangle], ['Finalizations', counts.finalizations, CheckCircle2]].map(([label, value, Icon]: any) => <Card key={label}><CardContent className="p-4"><Icon className="h-5 w-5 text-slate-400" /><p className="mt-3 text-2xl font-semibold">{value || 0}</p><p className="text-sm text-slate-500">{label}</p></CardContent></Card>)}</div><Card><CardHeader><CardTitle className="text-base">Current configuration</CardTitle></CardHeader><CardContent className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4"><div><p className="text-slate-500">Setup</p><p className="font-medium">{company.setup_completed ? 'Complete' : 'Incomplete'}</p></div><div><p className="text-slate-500">Divisions</p><p className="font-medium">{counts.divisions || 0}</p></div><div><p className="text-slate-500">Sales zones</p><p className="font-medium">{counts.sales_zones || 0}</p></div><div><p className="text-slate-500">Dataset versions</p><p className="font-medium">{counts.dataset_versions || 0}</p></div></CardContent></Card><CompanyRecentActivity companyId={companyId} events={detail.data.recentActivity || []} /></TabsContent><TabsContent value="users" className="pt-4"><UsersPanel companyId={companyId} /></TabsContent><TabsContent value="organization" className="space-y-4 pt-4"><div className="flex justify-between"><div><h2 className="text-lg font-semibold">Organization structure</h2><p className="text-sm text-slate-500">Read-only platform summary. Use audited support mode to edit setup.</p></div><Button variant="outline" onClick={() => setSupportDestination('/setup')}><ShieldCheck className="mr-2 h-4 w-4" /> Edit through support</Button></div>{organization.isLoading ? <Skeleton className="h-72" /> : <div className="grid gap-4 lg:grid-cols-2"><Card><CardHeader><CardTitle className="text-base">Divisions</CardTitle></CardHeader><CardContent className="space-y-2">{organization.data?.divisions.map((division: any) => <div key={division.id} className="rounded-lg border p-3"><p className="font-medium">{division.name}</p><p className="text-xs text-slate-500">{division.is_active ? 'Active' : 'Inactive'}</p></div>)}</CardContent></Card><Card><CardHeader><CardTitle className="text-base">Sales zones</CardTitle></CardHeader><CardContent className="space-y-2">{organization.data?.salesZones.map((zone: any) => <div key={zone.id} className="rounded-lg border p-3"><p className="font-medium">{zone.name}</p><p className="text-xs text-slate-500">{zone.divisions.map((division: any) => division.name).join(', ') || 'Unassigned'}</p></div>)}</CardContent></Card></div>}</TabsContent><TabsContent value="operations" className="pt-4"><CompanyForecastOperations companyId={companyId} /></TabsContent><TabsContent value="data" className="pt-4"><h2 className="text-lg font-semibold">Dataset source coverage</h2><p className="mb-4 text-sm text-slate-500">Stable Division × Sales Zone sources and their latest immutable version.</p>{dataHealth.isLoading ? <Skeleton className="h-72" /> : <Card><CardContent className="overflow-x-auto p-0"><Table><TableHeader><TableRow><TableHead>Scope</TableHead><TableHead>Source</TableHead><TableHead>Latest version</TableHead><TableHead>Imported</TableHead><TableHead>Status</TableHead></TableRow></TableHeader><TableBody>{dataHealth.data?.sources.map((source: any) => <TableRow key={source.id}><TableCell>{source.division_name} × {source.sales_zone_name}</TableCell><TableCell>{source.name}</TableCell><TableCell>{source.latest_version_id ? `v${source.version_number || '?'}` : 'Missing'}</TableCell><TableCell>{dateLabel(source.uploaded_at)}</TableCell><TableCell>{source.latest_version_id ? <Badge variant="secondary">Covered</Badge> : <Badge variant="destructive">Needs version</Badge>}</TableCell></TableRow>)}</TableBody></Table></CardContent></Card>}</TabsContent><TabsContent value="cycles" className="pt-4"><h2 className="text-lg font-semibold">Forecast cycle progress</h2><p className="mb-4 text-sm text-slate-500">Finalizations are immutable and view-only from the control plane.</p>{cycles.isLoading ? <Skeleton className="h-72" /> : <div className="space-y-3">{cycles.data?.cycles.map((cycle: any) => <Card key={cycle.id}><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="font-medium">{cycle.division_name} · {cycle.name}</p><p className="text-xs text-slate-500">{cycle.status} · updated {dateLabel(cycle.updated_at)}</p></div><div className="flex gap-2 text-sm"><Badge variant="outline">{cycle.finalized_zones}/{cycle.zone_count} finalized</Badge>{cycle.stale_zones > 0 && <Badge variant="destructive">{cycle.stale_zones} stale</Badge>}{cycle.missing_versions > 0 && <Badge className="bg-amber-100 text-amber-800">{cycle.missing_versions} missing versions</Badge>}</div></CardContent></Card>)}</div>}</TabsContent></Tabs><AdminActionDialog open={Boolean(companyAction)} onOpenChange={open => !open && setCompanyAction(null)} title={`${companyAction === 'suspend' ? 'Suspend' : 'Restore'} ${company.name}`} description={companyAction === 'suspend' ? 'Customer sessions will be revoked and active optimization work cancelled. Finalized forecasts remain immutable.' : 'Access will be restored. Previously cancelled jobs will not restart automatically.'} actionLabel={companyAction === 'suspend' ? 'Suspend company' : 'Restore company'} destructive={companyAction === 'suspend'} onConfirm={async reason => { await apiJson(`/api/admin/companies/${companyId}/${companyAction}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) }); updateAll(); }} /><AdminActionDialog open={Boolean(supportDestination)} onOpenChange={open => !open && setSupportDestination(null)} title={`Open ${company.name} in support mode`} description="The session starts read-only and expires after 30 minutes. A persistent banner identifies the effective company." actionLabel="Start read-only support" onConfirm={startSupport} /></main>;
};
