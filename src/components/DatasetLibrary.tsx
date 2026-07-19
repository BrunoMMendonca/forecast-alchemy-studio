import { apiFetch } from '@/lib/apiClient';
import React, { useEffect, useState } from 'react';
import { Archive, ArchiveRestore, CalendarRange, Database, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CsvImportWizard, CsvUploadResult } from '@/components/CsvImportWizard';
import { useExistingDataDetection } from '@/hooks/useExistingDataDetection';
import { toast } from 'sonner';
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

  const activeDatasets = datasets.filter(dataset => dataset.status !== 'archived');
  const archivedDatasets = datasets.filter(dataset => dataset.status === 'archived');

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold text-slate-900">Datasets</h2>
          <p className="mt-1 text-sm text-slate-600">
            Continue an existing forecast cycle or import a new CSV. Importing does not start optimization.
          </p>
        </div>
        <Button onClick={() => setShowUpload(true)}>
          <Plus className="mr-2 h-4 w-4" />
          Upload CSV
        </Button>
      </div>

      {isLoading ? (
        <Card><CardContent className="py-12 text-center text-slate-500">Loading datasets…</CardContent></Card>
      ) : error ? (
        <Card><CardContent className="py-12 text-center text-red-600">{error}</CardContent></Card>
      ) : activeDatasets.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center py-14 text-center">
            <Database className="mb-4 h-10 w-10 text-slate-300" />
            <h3 className="font-medium text-slate-900">No active datasets</h3>
            <p className="mt-1 text-sm text-slate-500">Upload a CSV to create a forecasting workspace.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {activeDatasets.map(dataset => (
            <Card key={dataset.id} className={Number(dataset.id) === activeDatasetId ? 'border-blue-400 shadow-md' : 'shadow-sm'}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {renamingId === dataset.id ? (
                      <Input
                        value={nameDraft}
                        onChange={event => setNameDraft(event.target.value)}
                        onBlur={saveRename}
                        onKeyDown={event => event.key === 'Enter' && saveRename()}
                        autoFocus
                      />
                    ) : (
                      <CardTitle className="truncate text-lg">{dataset.name}</CardTitle>
                    )}
                    <CardDescription className="mt-1">
                      Imported {new Date(dataset.timestamp).toLocaleString()}
                    </CardDescription>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => { setRenamingId(dataset.id); setNameDraft(dataset.name); }}>
                        <Pencil className="mr-2 h-4 w-4" /> Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => updateDataset(dataset.id, { status: 'archived' })}>
                        <Archive className="mr-2 h-4 w-4" /> Archive
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-red-600"
                        onClick={async () => {
                          if (!window.confirm(`Delete “${dataset.name}”?`)) return;
                          await apiFetch(`/api/datasets/${dataset.id}`, { method: 'DELETE', headers: authHeaders() });
                          await refreshDatasets();
                        }}
                      >
                        <Trash2 className="mr-2 h-4 w-4" /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-3 text-sm text-slate-600">
                  <div><span className="font-medium text-slate-900">{dataset.summary.skuCount}</span> SKUs</div>
                  <div><span className="font-medium text-slate-900">{dataset.summary.totalPeriods}</span> periods</div>
                  <div className="col-span-2 flex items-center gap-2">
                    <CalendarRange className="h-4 w-4" />
                    {dataset.summary.dateRange[0] || 'Unknown'} – {dataset.summary.dateRange[1] || 'Unknown'}
                  </div>
                </div>
                <div className="mt-5 flex items-center justify-between gap-3">
                  <Badge variant={dataset.resultsStale ? 'destructive' : 'secondary'}>
                    {dataset.resultsStale ? 'Needs optimization' : dataset.workspaceStatus || 'Imported'}
                  </Badge>
                  <Button
                    onClick={() => openDataset(dataset)}
                    disabled={openingDatasetId !== null}
                  >
                    {openingDatasetId === dataset.id
                      ? 'Opening…'
                      : Number(dataset.id) === activeDatasetId
                        ? 'Continue workspace'
                        : 'Open workspace'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {archivedDatasets.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Archived datasets</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {archivedDatasets.map(dataset => (
              <div key={dataset.id} className="flex items-center justify-between rounded-md border p-3">
                <span className="text-sm font-medium">{dataset.name}</span>
                <Button variant="ghost" size="sm" onClick={() => updateDataset(dataset.id, { status: 'active' })}>
                  <ArchiveRestore className="mr-2 h-4 w-4" /> Restore
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Dialog open={showUpload} onOpenChange={setShowUpload}>
        <DialogContent className="flex h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-none grid-rows-none flex-col gap-3 overflow-hidden p-5">
          <DialogHeader className="shrink-0"><DialogTitle>Upload a new dataset</DialogTitle></DialogHeader>
          <div className="grid shrink-0 gap-3 rounded-lg border bg-slate-50 p-3 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="text-sm font-medium">{DIVISION_UPLOAD_STYLES[divisionUploadStyle].label}</label>
              {divisionUploadStyle === 'combined' ? (
                <div className="rounded-md border bg-white px-3 py-2 text-sm text-slate-700">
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
                <div className="rounded-md border bg-white px-3 py-2 text-sm text-slate-700">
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
          ) : (
            <div className="rounded-lg border border-dashed p-8 text-center text-sm text-slate-500">
              {divisionUploadStyle === 'separate' && !selectedDivisionId
                ? 'Choose a division before selecting a CSV file.'
                : 'Choose the Sales Zone represented by this file.'}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
