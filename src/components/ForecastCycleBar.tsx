import { apiFetch } from '@/lib/apiClient';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, CheckCircle2, Copy, Loader2, MinusCircle, Plus, RefreshCw, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { ForecastCycle, ForecastCycleFrequency } from '@/types/forecastCycle';

interface ForecastCycleBarProps {
  divisionId: number;
  activeDatasetId?: number;
  activeCycle: ForecastCycle | null;
  onCycleChange: (cycle: ForecastCycle | null) => void;
}

const authHeaders = () => {
  const token = localStorage.getItem('sessionToken');
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
};

const defaultCycleName = (frequency: ForecastCycleFrequency, startDate: string) => {
  const date = new Date(`${startDate}T00:00:00`);
  if (frequency === 'weekly') {
    return `Week of ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  }
  if (frequency === 'quarterly') {
    return `Q${Math.floor(date.getMonth() / 3) + 1} ${date.getFullYear()}`;
  }
  if (frequency === 'yearly') return `${date.getFullYear()} Forecast`;
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
};

const calculateEndDate = (frequency: ForecastCycleFrequency, startDate: string) => {
  const date = new Date(`${startDate}T00:00:00`);
  if (frequency === 'weekly') date.setDate(date.getDate() + 6);
  if (frequency === 'monthly') date.setMonth(date.getMonth() + 1, 0);
  if (frequency === 'quarterly') {
    date.setMonth(date.getMonth() + 3);
    date.setDate(date.getDate() - 1);
  }
  if (frequency === 'yearly') {
    date.setFullYear(date.getFullYear() + 1);
    date.setDate(date.getDate() - 1);
  }
  return date.toISOString().slice(0, 10);
};

export const ForecastCycleBar: React.FC<ForecastCycleBarProps> = ({
  divisionId,
  activeDatasetId,
  activeCycle,
  onCycleChange,
}) => {
  const [cycles, setCycles] = useState<ForecastCycle[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [frequency, setFrequency] = useState<ForecastCycleFrequency>('monthly');
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [name, setName] = useState('');
  const [inheritFromCycleId, setInheritFromCycleId] = useState<string>('none');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const activeCycleRef = useRef(activeCycle);
  const requestSequenceRef = useRef(0);

  useEffect(() => {
    activeCycleRef.current = activeCycle;
  }, [activeCycle]);

  const loadCycles = useCallback(async () => {
    const requestSequence = ++requestSequenceRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const response = await apiFetch(`/api/sop-cycles?divisionId=${divisionId}`, {
        headers: authHeaders(),
      });
      if (!response.ok) throw new Error('Could not load forecast cycles.');
      const result = await response.json();
      if (requestSequence !== requestSequenceRef.current) return [];
      const nextCycles: ForecastCycle[] = result.cycles || [];
      setCycles(nextCycles);
      const current = activeCycleRef.current;
      if (
        !current
        || current.division_id !== divisionId
        || !nextCycles.some(cycle => cycle.id === current.id)
      ) {
        const preferred = nextCycles.find(cycle => cycle.is_current) ||
          nextCycles.find(cycle => ['draft', 'active'].includes(cycle.status)) ||
          nextCycles[0] ||
          null;
        activeCycleRef.current = preferred;
        onCycleChange(preferred);
      }
      return nextCycles;
    } catch (error) {
      if (requestSequence !== requestSequenceRef.current) return [];
      setCycles([]);
      setLoadError(error instanceof Error ? error.message : 'Could not load forecast cycles.');
      onCycleChange(null);
      return [];
    } finally {
      if (requestSequence === requestSequenceRef.current) setLoading(false);
    }
  }, [divisionId, onCycleChange]);

  useEffect(() => {
    requestSequenceRef.current += 1;
    setCycles([]);
    activeCycleRef.current = null;
    onCycleChange(null);
    void loadCycles();
    return () => {
      requestSequenceRef.current += 1;
    };
  }, [divisionId, loadCycles, onCycleChange]);

  const createCycle = async () => {
    setSaving(true);
    try {
      const cycleName = name.trim() || defaultCycleName(frequency, startDate);
      const response = await apiFetch('/api/sop-cycles', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          name: cycleName,
          frequency,
          startDate,
          endDate: calculateEndDate(frequency, startDate),
          divisionId,
          inheritFromCycleId: inheritFromCycleId === 'none' ? undefined : Number(inheritFromCycleId),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to create cycle');
      setShowCreate(false);
      setName('');
      const nextCycles = await loadCycles();
      onCycleChange(nextCycles?.find(cycle => cycle.id === result.cycle.id) || null);
    } finally {
      setSaving(false);
    }
  };

  const includedZones = activeCycle?.zones?.filter(zone => zone.status !== 'excluded') || [];
  const finalizedZones = includedZones.filter(zone => zone.status === 'finalized').length;
  const cycleProgress = includedZones.length > 0
    ? Math.round((finalizedZones / includedZones.length) * 100)
    : 0;

  return (
    <section className="mb-6 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm" aria-label="Forecast cycle context">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
            <CalendarDays className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">Forecast cycle</div>
          {loading ? (
            <div className="mt-1 flex h-9 items-center gap-2 text-sm text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading cycles for this division…
            </div>
          ) : loadError ? (
            <div className="mt-1 flex items-center gap-2 text-sm text-red-700">
              <span>{loadError}</span>
              <Button type="button" variant="ghost" size="sm" onClick={() => void loadCycles()}>
                <RefreshCw className="mr-1 h-3 w-3" />
                Retry
              </Button>
            </div>
          ) : cycles.length > 0 ? (
            <Select
              value={activeCycle?.id ? String(activeCycle.id) : undefined}
              onValueChange={value => onCycleChange(cycles.find(cycle => cycle.id === Number(value)) || null)}
            >
              <SelectTrigger className="mt-1 h-9 w-full min-w-60 max-w-sm border-0 bg-transparent px-0 text-base font-semibold shadow-none focus:ring-0 focus:ring-offset-0 sm:w-80">
                <SelectValue placeholder="Choose a cycle" />
              </SelectTrigger>
              <SelectContent>
                {cycles.map(cycle => (
                  <SelectItem key={cycle.id} value={String(cycle.id)}>
                    {cycle.name} · {cycle.status}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="mt-1 text-sm font-medium text-slate-700">Create the first recurring cycle for this division.</p>
          )}
        </div>
        </div>
        <div className="flex items-center gap-3">
          {activeCycle && (
            <div className="hidden items-center gap-3 border-r border-slate-200 pr-4 sm:flex">
              <div className="text-right">
                <p className="text-xs font-medium text-slate-700">{finalizedZones} of {includedZones.length} zones finalized</p>
                <p className="mt-0.5 text-[11px] text-slate-500">Cycle progress {cycleProgress}%</p>
              </div>
              <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-emerald-500 transition-[width]" style={{ width: `${cycleProgress}%` }} />
              </div>
              <Badge variant="secondary" className="font-normal">v{activeCycle.final_version || 0}</Badge>
            </div>
          )}
          <Button size="sm" variant="outline" onClick={() => setShowCreate(true)}>
            <Plus className="mr-1.5 h-4 w-4" /> New cycle
          </Button>
        </div>
      </div>
      {activeCycle?.zones?.length > 0 && (
        <div className="flex gap-2 overflow-x-auto border-t border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-5">
          {activeCycle.zones.map(zone => {
            const isCurrentDataset = activeDatasetId === zone.datasetVersionId;
            const Icon = zone.status === 'finalized'
              ? CheckCircle2
              : zone.status === 'excluded'
                ? MinusCircle
                : zone.datasetVersionId
                  ? CalendarDays
                  : TriangleAlert;
            return (
              <div
                key={zone.cycleZoneId}
                className={`min-w-48 rounded-lg border bg-white px-3 py-2 text-sm transition-colors ${isCurrentDataset ? 'border-blue-300 bg-blue-50/60 ring-1 ring-blue-100' : 'border-slate-200'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-900">{zone.salesZoneName}</span>
                  <Icon className={`h-4 w-4 ${zone.status === 'finalized' ? 'text-emerald-600' : zone.datasetVersionId ? 'text-blue-600' : 'text-amber-600'}`} />
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                  {zone.datasetVersionId ? `Dataset v${zone.datasetVersion || '?'}` : 'Dataset version missing'}
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{zone.status}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create forecast cycle</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Frequency</Label>
              <Select value={frequency} onValueChange={value => setFrequency(value as ForecastCycleFrequency)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                  <SelectItem value="quarterly">Quarterly</SelectItem>
                  <SelectItem value="yearly">Yearly</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Cycle start</Label>
              <Input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Name</Label>
              <Input
                value={name}
                onChange={event => setName(event.target.value)}
                placeholder={defaultCycleName(frequency, startDate)}
              />
            </div>
            <div className="space-y-2">
              <Label className="flex items-center gap-2"><Copy className="h-4 w-4" /> Inherit configuration</Label>
              <Select value={inheritFromCycleId} onValueChange={setInheritFromCycleId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Use company defaults</SelectItem>
                  {cycles.map(cycle => (
                    <SelectItem key={cycle.id} value={String(cycle.id)}>Copy {cycle.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button onClick={createCycle} disabled={saving || !startDate}>
              {saving ? 'Creating…' : 'Create cycle'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};
