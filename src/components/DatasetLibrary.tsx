import { apiFetch } from '@/lib/apiClient';
import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Archive, ArchiveRestore, CalendarRange, Database, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CsvImportWizard, CsvUploadResult } from '@/components/CsvImportWizard';
import { useExistingDataDetection } from '@/hooks/useExistingDataDetection';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DATASET_UPLOAD_STYLES,
  DIVISION_UPLOAD_STYLES,
  getDivisionUploadStyle,
  getSalesZoneUploadStyle,
  type DatasetUploadStyle,
} from '@/config/datasetUploadStyle';

interface DatasetLibraryProps {
  activeDatasetId?: number;
  onOpenDataset: (result: CsvUploadResult) => Promise<void>;
  onImportConfirmed: (result: CsvUploadResult) => Promise<void>;
  onAIFailure: (message: string) => void;
}

const authHeaders = () => {
  const token = localStorage.getItem('sessionToken');
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
};

export const DatasetLibrary: React.FC<DatasetLibraryProps> = ({
  activeDatasetId,
  onOpenDataset,
  onImportConfirmed,
  onAIFailure,
}) => {
  const {
    datasets,
    isLoading,
    error,
    loadLatestCleanedData,
    refreshDatasets,
    setLastLoadedDataset,
  } = useExistingDataDetection();
  const [showUpload, setShowUpload] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [divisions, setDivisions] = useState<any[]>([]);
  const [salesZones, setSalesZones] = useState<any[]>([]);
  const [selectedDivisionId, setSelectedDivisionId] = useState<string>('');
  const [selectedSalesZoneId, setSelectedSalesZoneId] = useState<string>('auto');
  const [divisionUploadStyle, setDivisionUploadStyle] = useState<DatasetUploadStyle>('combined');
  const [uploadStyle, setUploadStyle] = useState<DatasetUploadStyle>('combined');
  const [scopeOptionsLoading, setScopeOptionsLoading] = useState(false);
  const [openingDatasetId, setOpeningDatasetId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'attention' | 'ready'>('all');
  const [deleteCandidate, setDeleteCandidate] = useState<(typeof datasets)[number] | null>(null);

  useEffect(() => {
    if (!showUpload) return;
    setScopeOptionsLoading(true);
    Promise.all([
      apiFetch('/api/divisions', { headers: authHeaders() }).then(response => response.json()),
      apiFetch('/api/sales-zones', { headers: authHeaders() }).then(response => response.json()),
      apiFetch('/api/organization-structure-config', { headers: authHeaders() }).then(response => response.json()),
    ]).then(([divisionResult, zoneResult, organizationResult]) => {
      const nextDivisions = Array.isArray(divisionResult) ? divisionResult : [];
      const nextDivisionUploadStyle = getDivisionUploadStyle(organizationResult.config);
      const nextUploadStyle = getSalesZoneUploadStyle(organizationResult.config);
      setDivisions(nextDivisions);
      setSalesZones(zoneResult.salesZones || []);
      setDivisionUploadStyle(nextDivisionUploadStyle);
      setUploadStyle(nextUploadStyle);
      setSelectedSalesZoneId(nextUploadStyle === 'combined' ? 'auto' : '');
      if (nextDivisionUploadStyle === 'combined') {
        setSelectedDivisionId('');
      } else if (!selectedDivisionId && nextDivisions.length === 1) {
        setSelectedDivisionId(String(nextDivisions[0].id));
      }
    }).catch(error => console.error('Failed to load dataset scope options:', error))
      .finally(() => setScopeOptionsLoading(false));
  }, [showUpload]);

  const availableZones = salesZones.filter(zone =>
    divisionUploadStyle === 'combined'
      || !selectedDivisionId
      || zone.divisions?.some((division: any) => division.id === Number(selectedDivisionId))
  );

  useEffect(() => {
    if (uploadStyle !== 'separate') return;
    const selectedZoneStillAvailable = availableZones.some(
      zone => zone.id === Number(selectedSalesZoneId)
    );
    if (!selectedZoneStillAvailable) {
      setSelectedSalesZoneId(availableZones.length === 1 ? String(availableZones[0].id) : '');
    }
  }, [availableZones, selectedSalesZoneId, uploadStyle]);

  const updateDataset = async (datasetId: string, updates: Record<string, unknown>) => {
    const response = await apiFetch(`/api/datasets/${datasetId}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify(updates),
    });
    if (!response.ok) throw new Error('Failed to update dataset');
    await refreshDatasets();
  };

  const openDataset = async (dataset: (typeof datasets)[number]) => {
    setOpeningDatasetId(dataset.id);
    try {
      const result = await loadLatestCleanedData(dataset);
      if (!result) {
        toast.error(`Could not open ${dataset.name}. Please retry.`);
        return;
      }
      setLastLoadedDataset(dataset);
      await onOpenDataset(result);
    } finally {
      setOpeningDatasetId(null);
    }
  };

  const saveRename = async () => {
    if (renamingId && nameDraft.trim()) {
      await updateDataset(renamingId, { name: nameDraft.trim() });
    }
    setRenamingId(null);
  };

  const activeDatasets = useMemo(() => datasets.filter(dataset => dataset.status !== 'archived'), [datasets]);
  const archivedDatasets = useMemo(() => datasets.filter(dataset => dataset.status === 'archived'), [datasets]);
  const visibleDatasets = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    return activeDatasets.filter(dataset => {
      const matchesQuery = !query || [
        dataset.name,
        dataset.divisionName,
        dataset.salesZoneName,
        dataset.filename,
      ].some(value => value?.toLocaleLowerCase().includes(query));
      const matchesStatus = statusFilter === 'all'
        || (statusFilter === 'attention' && dataset.resultsStale)
        || (statusFilter === 'ready' && !dataset.resultsStale);
      return matchesQuery && matchesStatus;
    });
  }, [activeDatasets, searchQuery, statusFilter]);

  const staleCount = activeDatasets.filter(dataset => dataset.resultsStale).length;
  const totalSkus = activeDatasets.reduce((sum, dataset) => sum + (dataset.summary?.skuCount || 0), 0);

  const statusBadge = (dataset: (typeof datasets)[number]) => {
    if (dataset.resultsStale) return <Badge variant="warning">Needs optimization</Badge>;
    if (dataset.finalizedAt) return <Badge variant="success">Finalized</Badge>;
    return <Badge variant="secondary" className="capitalize">{dataset.workspaceStatus || 'Imported'}</Badge>;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="enterprise-kicker">Data operations</p>
          <h1 className="enterprise-page-title mt-1">Datasets</h1>
          <p className="enterprise-page-description">
            Open an existing division and sales-zone workspace or add a new immutable dataset version.
          </p>
        </div>
        <Button onClick={() => setShowUpload(true)} className="shrink-0">
          <Plus className="mr-2 h-4 w-4" />
          Upload CSV
        </Button>
      </div>

      {!isLoading && !error && activeDatasets.length > 0 && (
        <div className="enterprise-surface grid divide-y divide-slate-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-4">
            <p className="text-xs font-medium text-slate-500">Active sources</p>
            <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">{activeDatasets.length}</p>
          </div>
          <div className="px-5 py-4">
            <p className="text-xs font-medium text-slate-500">Products in scope</p>
            <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">{totalSkus.toLocaleString()}</p>
          </div>
          <div className="px-5 py-4">
            <p className="text-xs font-medium text-slate-500">Need attention</p>
            <div className="mt-1 flex items-center gap-2">
              <p className={`text-2xl font-semibold tracking-tight ${staleCount > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{staleCount}</p>
              <span className="text-xs text-slate-500">{staleCount > 0 ? 'optimization required' : 'all sources current'}</span>
            </div>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="enterprise-surface space-y-3 p-5" aria-label="Loading datasets">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : error ? (
        <div className="enterprise-surface flex min-h-64 flex-col items-center justify-center p-8 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-red-50 text-red-600"><AlertCircle className="h-5 w-5" /></span>
          <h2 className="mt-4 text-base font-semibold text-slate-950">Datasets could not be loaded</h2>
          <p className="mt-1 text-sm text-slate-600">{error}</p>
          <Button variant="outline" className="mt-5" onClick={() => void refreshDatasets()}>Try again</Button>
        </div>
      ) : activeDatasets.length === 0 ? (
        <div className="enterprise-surface flex min-h-80 flex-col items-center justify-center border-dashed px-6 py-14 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><Database className="h-5 w-5" /></span>
          <h2 className="mt-4 text-base font-semibold text-slate-950">Add your first dataset</h2>
          <p className="mt-1.5 max-w-md text-sm leading-6 text-slate-600">Upload a CSV to create reusable division and sales-zone sources. Optimization starts only when you request it.</p>
        </div>
      ) : (
        <div className="enterprise-surface overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input value={searchQuery} onChange={event => setSearchQuery(event.target.value)} placeholder="Search datasets, divisions, or zones" className="bg-white pl-9" aria-label="Search datasets" />
            </div>
            <Select value={statusFilter} onValueChange={value => setStatusFilter(value as typeof statusFilter)}>
              <SelectTrigger className="w-full bg-white sm:w-44" aria-label="Filter dataset status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All active</SelectItem>
                <SelectItem value="attention">Needs attention</SelectItem>
                <SelectItem value="ready">Current</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="hidden grid-cols-[minmax(280px,1fr)_140px_205px_130px_175px] gap-4 border-b border-slate-200 bg-white px-5 py-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-400 lg:grid 2xl:grid-cols-[minmax(260px,1.1fr)_minmax(140px,0.55fr)_minmax(140px,0.55fr)_minmax(140px,0.5fr)_minmax(205px,0.75fr)_minmax(130px,0.5fr)_minmax(175px,0.6fr)]">
            <span>Dataset source</span>
            <span className="hidden 2xl:block">Division</span>
            <span className="hidden 2xl:block">Sales Zone</span>
            <span>Coverage</span>
            <span>History</span>
            <span>Status</span>
            <span className="sr-only">Actions</span>
          </div>

          {visibleDatasets.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <Search className="mx-auto h-6 w-6 text-slate-300" />
              <p className="mt-3 text-sm font-medium text-slate-800">No datasets match these filters</p>
              <button type="button" className="mt-1 text-sm font-medium text-blue-600 hover:text-blue-700" onClick={() => { setSearchQuery(''); setStatusFilter('all'); }}>Clear filters</button>
            </div>
          ) : visibleDatasets.map(dataset => {
            const isActive = Number(dataset.id) === activeDatasetId;
            return (
              <div
                key={dataset.id}
                className={`grid gap-4 border-b border-slate-100 px-5 py-4 last:border-b-0 lg:grid-cols-[minmax(280px,1fr)_140px_205px_130px_175px] lg:items-center 2xl:grid-cols-[minmax(260px,1.1fr)_minmax(140px,0.55fr)_minmax(140px,0.55fr)_minmax(140px,0.5fr)_minmax(205px,0.75fr)_minmax(130px,0.5fr)_minmax(175px,0.6fr)] ${isActive ? 'bg-blue-50/50' : 'bg-white hover:bg-slate-50/60'}`}
              >
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${isActive ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-500'}`}><Database className="h-4 w-4" /></span>
                    <div className="min-w-0 flex-1">
                      {renamingId === dataset.id ? (
                        <Input value={nameDraft} onChange={event => setNameDraft(event.target.value)} onBlur={saveRename} onKeyDown={event => event.key === 'Enter' && saveRename()} autoFocus className="h-8" />
                      ) : (
                        <p className="truncate text-sm font-semibold text-slate-950">{dataset.name}</p>
                      )}
                      <p className="mt-0.5 truncate text-xs text-slate-500 2xl:hidden">
                        {[dataset.divisionName, dataset.salesZoneName].filter(Boolean).join(' · ') || 'Unscoped dataset'}
                        {dataset.versionNumber ? ` · v${dataset.versionNumber}` : ''}
                      </p>
                      <p className="mt-0.5 hidden truncate text-xs text-slate-500 2xl:block">
                        {dataset.versionNumber ? `Version ${dataset.versionNumber}` : 'Current version'}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="hidden min-w-0 2xl:block">
                  <p className="truncate text-sm font-medium text-slate-900">{dataset.divisionName || 'Unassigned'}</p>
                  <p className="mt-0.5 text-xs text-slate-500">Portfolio</p>
                </div>
                <div className="hidden min-w-0 2xl:block">
                  <p className="truncate text-sm font-medium text-slate-900">{dataset.salesZoneName || 'Unassigned'}</p>
                  <p className="mt-0.5 text-xs text-slate-500">Market scope</p>
                </div>
                <div className="flex items-center gap-5 text-sm lg:block">
                  <p className="font-medium text-slate-900">{dataset.summary.skuCount.toLocaleString()} SKUs</p>
                  <p className="mt-0.5 text-xs text-slate-500">{dataset.summary.totalPeriods} periods{dataset.summary.frequency ? ` · ${dataset.summary.frequency}` : ''}</p>
                </div>
                <div className="flex items-start gap-2 text-xs leading-5 text-slate-600">
                  <CalendarRange className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  <span>{dataset.summary.dateRange[0] || 'Unknown'} – {dataset.summary.dateRange[1] || 'Unknown'}<span className="block text-slate-400">Imported {new Date(dataset.timestamp).toLocaleDateString()}</span></span>
                </div>
                <div>{statusBadge(dataset)}</div>
                <div className="flex items-center justify-end gap-1">
                  <Button onClick={() => openDataset(dataset)} disabled={openingDatasetId !== null} size="sm" variant={isActive ? 'default' : 'outline'}>
                    {openingDatasetId === dataset.id ? 'Opening…' : isActive ? 'Continue workspace' : 'Open workspace'}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`More actions for ${dataset.name}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => { setRenamingId(dataset.id); setNameDraft(dataset.name); }}><Pencil className="mr-2 h-4 w-4" /> Rename</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => updateDataset(dataset.id, { status: 'archived' })}><Archive className="mr-2 h-4 w-4" /> Archive</DropdownMenuItem>
                      <DropdownMenuItem className="text-red-600" onClick={() => setDeleteCandidate(dataset)}><Trash2 className="mr-2 h-4 w-4" /> Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {archivedDatasets.length > 0 && (
        <details className="enterprise-surface group">
          <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm font-medium text-slate-700">Archived datasets <Badge variant="secondary">{archivedDatasets.length}</Badge></summary>
          <div className="space-y-2 border-t border-slate-100 p-4">
            {archivedDatasets.map(dataset => (
              <div key={dataset.id} className="flex items-center justify-between rounded-md border p-3">
                <span className="text-sm font-medium">{dataset.name}</span>
                <Button variant="ghost" size="sm" onClick={() => updateDataset(dataset.id, { status: 'active' })}>
                  <ArchiveRestore className="mr-2 h-4 w-4" /> Restore
                </Button>
              </div>
            ))}
          </div>
        </details>
      )}

      <Dialog open={showUpload} onOpenChange={setShowUpload}>
        <DialogContent fullscreen className="grid-rows-none overflow-hidden bg-slate-50">
          <DialogHeader className="shrink-0 border-b border-slate-200 bg-white px-6 py-4 pr-14">
            <DialogTitle>Upload a new dataset</DialogTitle>
            <DialogDescription>Add an immutable version to the correct division and sales-zone source.</DialogDescription>
          </DialogHeader>
          <div className="grid shrink-0 gap-4 border-b border-slate-200 bg-white px-6 py-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="text-sm font-medium">{DIVISION_UPLOAD_STYLES[divisionUploadStyle].label}</label>
              {divisionUploadStyle === 'combined' ? (
                <div className="rounded-lg border bg-slate-50 px-3 py-2 text-sm text-slate-700">
                  {DIVISION_UPLOAD_STYLES.combined.scopeLabel}
                </div>
              ) : (
                <Select value={selectedDivisionId} onValueChange={value => {
                  setSelectedDivisionId(value);
                  setSelectedSalesZoneId(uploadStyle === 'combined' ? 'auto' : '');
                }}>
                  <SelectTrigger><SelectValue placeholder={DIVISION_UPLOAD_STYLES.separate.scopeLabel} /></SelectTrigger>
                  <SelectContent>
                    {divisions.map(division => (
                      <SelectItem key={division.id} value={String(division.id)}>{division.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <p className="text-xs text-slate-500">
                {DIVISION_UPLOAD_STYLES[divisionUploadStyle].description}
              </p>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">{DATASET_UPLOAD_STYLES[uploadStyle].label}</label>
              {uploadStyle === 'combined' ? (
                <div className="rounded-lg border bg-slate-50 px-3 py-2 text-sm text-slate-700">
                  {DATASET_UPLOAD_STYLES.combined.scopeLabel}
                </div>
              ) : (
                <Select
                  value={selectedSalesZoneId}
                  onValueChange={setSelectedSalesZoneId}
                  disabled={(divisionUploadStyle === 'separate' && !selectedDivisionId) || scopeOptionsLoading}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={DATASET_UPLOAD_STYLES.separate.scopeLabel} />
                  </SelectTrigger>
                  <SelectContent>
                    {availableZones.map(zone => (
                      <SelectItem key={zone.id} value={String(zone.id)}>{zone.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <p className="text-xs text-slate-500">{DATASET_UPLOAD_STYLES[uploadStyle].description}</p>
            </div>
          </div>
          {(divisionUploadStyle === 'combined' || selectedDivisionId)
            && (uploadStyle === 'combined' || selectedSalesZoneId) ? (
            <div className="min-h-0 flex-1 overflow-hidden p-4 sm:p-6">
            <CsvImportWizard
              compact
              onDataReady={() => {}}
              onConfirm={async result => {
                await onImportConfirmed(result);
                await refreshDatasets();
                setShowUpload(false);
              }}
              onAIFailure={onAIFailure}
              selectedDivisionId={divisionUploadStyle === 'combined' ? null : Number(selectedDivisionId)}
              selectedDivision={divisionUploadStyle === 'combined'
                ? null
                : divisions.find(division => division.id === Number(selectedDivisionId))?.name || null}
              selectedSalesZoneId={uploadStyle === 'combined' ? null : Number(selectedSalesZoneId)}
              selectedSalesZone={uploadStyle === 'combined'
                ? null
                : availableZones.find(zone => zone.id === Number(selectedSalesZoneId))?.name || null}
            />
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-8 text-center text-sm text-slate-500">
              {divisionUploadStyle === 'separate' && !selectedDivisionId
                ? 'Choose a division before selecting a CSV file.'
                : 'Choose the Sales Zone represented by this file.'}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(deleteCandidate)} onOpenChange={open => !open && setDeleteCandidate(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete dataset version?</AlertDialogTitle>
            <AlertDialogDescription>
              Delete “{deleteCandidate?.name}” only if it was imported by mistake. Archived versions can be restored; deletion cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 text-white hover:bg-red-700"
              onClick={async () => {
                if (!deleteCandidate) return;
                await apiFetch(`/api/datasets/${deleteCandidate.id}`, { method: 'DELETE', headers: authHeaders() });
                setDeleteCandidate(null);
                await refreshDatasets();
              }}
            >
              Delete dataset
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
