import { apiFetch } from '@/lib/apiClient';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { DataVisualization } from '@/components/DataVisualization';
import { OutlierDetection } from '@/components/OutlierDetection';
import { ForecastFinalization } from '@/components/ForecastFinalization';
import { AlertTriangle, ArrowRight, BarChart3, CalendarDays, CheckCircle2, Play, Settings2, Wand2 } from 'lucide-react';
import { Icon } from 'lucide-react';
import { broom } from '@lucide/lab';
import type { NormalizedSalesData, ForecastResult, ModelConfig } from '@/types/forecast';
import { CsvUploadResult } from '@/components/CsvImportWizard';
import { Input } from '@/components/ui/input';
import { ReviewTuneStep } from '@/components/forecast-wizard/ReviewTuneStep';
import { DatasetLibrary } from '@/components/DatasetLibrary';
import type { ForecastCycle } from '@/types/forecastCycle';
import { WorkflowStage, WorkspaceState } from '@/components/forecast-workspace/WorkflowStage';
import { Badge } from '@/components/ui/badge';
import type { CleaningWorkflowState } from '@/types/cleaning';

interface StepContentProps {
  currentStep: number;
  processedDataInfo: CsvUploadResult | null;
  forecastResults: ForecastResult[];
  selectedSKUForResults: string | null;
  queueSize: number;
  forecastPeriods: number;
  aiForecastModelOptimizationEnabled: boolean;
  isAutoLoading?: boolean;
  isOptimizing?: boolean;
  onDataUpload?: (result: CsvUploadResult) => void;
  onConfirm: (result: CsvUploadResult, isExistingData?: boolean) => Promise<void>;
  onDataCleaning: (data: NormalizedSalesData[], changedSKUs?: string[], datasetId?: number) => void;
  onImportDataCleaning: (skus: string[], datasetId?: number, data?: NormalizedSalesData[]) => void;
  onForecastGeneration: (results: ForecastResult[], selectedSKU: string) => void;
  onStepChange: (step: number) => void;
  onAIFailure: (errorMessage: string) => void;
  lastImportFileName: string | null;
  lastImportTime: string | null;
  batchId?: string | null;
  models: ModelConfig[];
  updateModel: (modelId: string, updates: Partial<ModelConfig>) => void;
  setForecastResults: (results: ForecastResult[]) => void;
  onRunOptimization: () => Promise<void>;
  activeCycle: ForecastCycle | null;
}

export const StepContent: React.FC<StepContentProps> = ({
  currentStep,
  processedDataInfo,
  forecastResults,
  queueSize,
  forecastPeriods,
  aiForecastModelOptimizationEnabled,
  isOptimizing,
  onConfirm,
  onDataCleaning,
  onImportDataCleaning,
  onStepChange,
  onAIFailure,
  models,
  updateModel,
  setForecastResults,
  onRunOptimization,
  activeCycle,
}) => {
  // Debug logging for models
  useEffect(() => {
    // console.log('[StepContent] Models received:', models);
  }, [models]);
  
  const [salesData, setSalesData] = useState<NormalizedSalesData[]>([]);
  const [cleanedData, setCleanedData] = useState<NormalizedSalesData[]>([]);
  const [loadedDataInfo, setLoadedDataInfo] = useState<{
    columns?: string[];
    columnRoles?: string[];
    aggregatableFields?: Array<{
      name: string;
      datasetColumn?: string;
      fieldType?: string;
    }>;
  }>({});
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [configurationMode, setConfigurationMode] = useState<'recommended' | 'advanced'>('recommended');
  const [validationPeriods, setValidationPeriods] = useState(6);
  const [accuracyMetric, setAccuracyMetric] = useState('mape');
  const [seasonalPeriod, setSeasonalPeriod] = useState(12);
  const [cleaningWorkflow, setCleaningWorkflow] = useState<CleaningWorkflowState>({
    revisionId: null,
    revisionStatus: null,
    unresolved: 0,
    exceptions: 0,
    isLoading: true,
    isAnalyzing: false,
    isSaving: false,
    canApprove: false,
  });
  const [cleaningApprovalError, setCleaningApprovalError] = useState<string>();
  const activeZone = activeCycle?.zones?.find(
    zone => zone.salesZoneId === processedDataInfo?.salesZoneId
  );

  const handleCleaningStateChange = useCallback((state: CleaningWorkflowState) => {
    setCleaningWorkflow(state);
    if (!state.error) setCleaningApprovalError(undefined);
  }, []);

  useEffect(() => {
    setCleaningWorkflow({
      revisionId: null,
      revisionStatus: null,
      unresolved: 0,
      exceptions: 0,
      isLoading: true,
      isAnalyzing: false,
      isSaving: false,
      canApprove: false,
    });
    setCleaningApprovalError(undefined);
  }, [activeCycle?.id, processedDataInfo?.datasetId, processedDataInfo?.salesZoneId]);

  // Reset cleanedData and salesData only when switching to a new dataset
  const prevDatasetIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      processedDataInfo?.datasetId &&
      processedDataInfo.datasetId !== prevDatasetIdRef.current
    ) {
      setCleanedData([]);
      setSalesData([]);
      setLoadedDataInfo({});
      prevDatasetIdRef.current = processedDataInfo.datasetId;
    }
  }, [processedDataInfo?.datasetId]);

  // Load sales data when we reach Clean & Prepare step and have processedDataInfo
  useEffect(() => {
    const loadSalesData = async () => {
      console.log('🔍 [StepContent] loadSalesData called:', {
        currentStep,
        processedDataInfo,
        hasDatasetId: !!processedDataInfo?.datasetId
      });
      if (currentStep === 1 && processedDataInfo?.datasetId) {
        setIsLoadingData(true);
        try {
          const sessionToken = localStorage.getItem('sessionToken');
          const headers: Record<string, string> = {};
          if (sessionToken) {
            headers.Authorization = `Bearer ${sessionToken}`;
          }

          // Load data from database using datasetId
          const response = await apiFetch(
            `/api/load-processed-data?datasetId=${processedDataInfo.datasetId}`,
            { headers }
          );
          if (response.ok) {
            const data = await response.json();
            console.log('Loaded data from database:', {
              datasetId: processedDataInfo.datasetId,
              dataLength: data.data?.length,
              sampleData: data.data?.slice(0, 2),
              columns: data.columns,
              columnRoles: data.columnRoles
            });
            setSalesData(data.data || []);
            setCleanedData([]);
            setLoadedDataInfo({
              columns: data.columns || [],
              columnRoles: data.columnRoles || [],
              aggregatableFields: data.aggregatableFields || [],
            });
          } else {
            const error = await response.json().catch(() => ({}));
            console.error(
              'Failed to load processed data from database:',
              error.error || response.statusText
            );
            setSalesData([]);
          }
        } catch (err) {
          console.error('Error loading sales data:', err);
          setSalesData([]);
        } finally {
          setIsLoadingData(false);
        }
      }
    };
    loadSalesData();
  }, [currentStep, processedDataInfo?.datasetId]);

  const handleDataCleaning = (data: NormalizedSalesData[], changedSKUs?: string[], datasetId?: number) => {
    setCleanedData(data);
    onDataCleaning(data, changedSKUs, datasetId);
  };

  const handleStepChange = (step: number) => {
    onStepChange(step);
  };

  const renderStepContent = () => {
    if (currentStep > 0 && processedDataInfo && !activeCycle) {
      return (
        <WorkspaceState
          icon={CalendarDays}
          title="Choose or create a forecast cycle"
          description="The dataset is reusable. Select a cycle above so cleaning, optimization, review, and finalization are captured in the right planning period."
        />
      );
    }

    switch (currentStep) {
      case 0:
        return (
          <DatasetLibrary
            activeDatasetId={processedDataInfo?.datasetId}
            onOpenDataset={async result => {
              await onConfirm(result, true);
              handleStepChange(1);
            }}
            onImportConfirmed={async result => {
              await onConfirm(result, false);
              handleStepChange(1);
            }}
            onAIFailure={onAIFailure}
          />
        );
      case 1:
        return (
          <WorkflowStage
            step="Step 2 of 7 · Data quality"
            title="Clean & Prepare"
            description="Review only the observations that need attention, then approve a frozen input snapshot for this sales zone."
            icon={(props) => <Icon iconNode={broom} {...props} />}
            meta={activeZone?.status === 'stale' ? <Badge variant="warning">Changes pending</Badge> : undefined}
            footer={processedDataInfo && salesData.length > 0 ? (
              <>
                <div>
                  <p className="text-xs text-slate-500">
                    {cleaningWorkflow.revisionStatus === 'approved'
                      ? 'Cleaning is approved and its cycle-zone snapshot is frozen.'
                      : cleaningWorkflow.isAnalyzing
                        ? 'Demand patterns are being analyzed.'
                        : cleaningWorkflow.unresolved > 0
                          ? `${cleaningWorkflow.unresolved} exception${cleaningWorkflow.unresolved === 1 ? '' : 's'} must be resolved before approval.`
                          : 'All decisions are autosaved. Approval freezes this cycle-zone snapshot.'}
                  </p>
                  {(cleaningApprovalError || cleaningWorkflow.error) && (
                    <p className="mt-1 text-xs font-medium text-red-700" role="alert">
                      {cleaningApprovalError || cleaningWorkflow.error}
                    </p>
                  )}
                </div>
                <Button
                  onClick={async () => {
                    if (cleaningWorkflow.revisionStatus === 'approved') {
                      handleStepChange(2);
                      return;
                    }
                    if (!activeCycle?.id || !processedDataInfo?.salesZoneId) return;
                    setCleaningApprovalError(undefined);
                    const response = await apiFetch(`/api/sop-cycles/${activeCycle.id}/zones/${processedDataInfo.salesZoneId}/approve-cleaning`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({}),
                    });
                    if (!response.ok) {
                      const body = await response.json().catch(() => ({}));
                      setCleaningApprovalError(body.error || 'Cleaning could not be approved.');
                      return;
                    }
                    setCleaningWorkflow(current => ({ ...current, revisionStatus: 'approved' }));
                    handleStepChange(2);
                  }}
                  disabled={
                    cleaningWorkflow.revisionStatus !== 'approved'
                    && !cleaningWorkflow.canApprove
                  }
                >
                  {cleaningWorkflow.revisionStatus === 'approved'
                    ? 'Continue to explore'
                    : cleaningWorkflow.unresolved > 0
                      ? `Resolve ${cleaningWorkflow.unresolved} exceptions`
                      : 'Approve cleaned data'}
                  <ArrowRight className="ml-1 h-4 w-4" />
                </Button>
              </>
            ) : undefined}
          >
              {isLoadingData ? (
                <div className="flex min-h-56 flex-col items-center justify-center text-center">
                  <div className="mb-4 h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-b-blue-600"></div>
                  <p className="text-sm font-medium text-slate-700">Loading source data…</p>
                  <p className="mt-1 text-xs text-slate-500">Preparing data-quality checks for this workspace.</p>
                </div>
              ) : salesData.length === 0 ? (
                <div className="flex min-h-56 flex-col items-center justify-center text-center">
                  <p className="text-sm font-medium text-slate-700">No data is available for cleaning</p>
                  <p className="mt-1 text-xs text-slate-500">Return to Datasets and open a valid dataset version.</p>
                </div>
              ) : (
              <OutlierDetection
                data={salesData}
                cleanedData={cleanedData}
                onDataCleaning={handleDataCleaning}
                onImportDataCleaning={onImportDataCleaning}
                queueSize={queueSize}
                canonicalDatasetId={processedDataInfo?.datasetId}
                cycleId={activeCycle?.id}
                salesZoneId={processedDataInfo?.salesZoneId}
                onCleaningStateChange={handleCleaningStateChange}
              />
              )}
          </WorkflowStage>
        );
      case 2:
        return (
          <WorkflowStage
            step="Step 3 of 7 · Demand analysis"
            title="Explore demand"
            description="Move from portfolio patterns to product detail using the dimensions configured during organization setup."
            icon={BarChart3}
            footer={processedDataInfo ? (
              <>
                <p className="text-xs text-slate-500">Use aggregation controls to find patterns; no forecast values are changed here.</p>
                <Button onClick={() => handleStepChange(3)}>
                  Configure forecast <ArrowRight className="ml-1 h-4 w-4" />
                </Button>
              </>
            ) : undefined}
          >
              <DataVisualization 
                data={cleanedData.length > 0 ? cleanedData : salesData} 
                processedDataInfo={{
                  ...processedDataInfo,
                  ...loadedDataInfo,
                }}
              />
          </WorkflowStage>
        );
      case 3:
        return (
          <WorkflowStage
            step="Step 4 of 7 · Forecast design"
            title="Configure forecast"
            description="Use the recommended design for a fast, reliable run or reveal the controls needed for a specialist scenario."
            icon={Settings2}
            footer={(
              <>
                <p className="text-xs text-slate-500">Changes apply to this cycle and sales-zone workstream only.</p>
                <Button
                  onClick={async () => {
                    if (activeCycle?.id && processedDataInfo?.salesZoneId) {
                      await apiFetch(`/api/sop-cycles/${activeCycle.id}/zones/${processedDataInfo.salesZoneId}`, {
                        method: 'PATCH',
                        headers: {
                          'Content-Type': 'application/json',
                          ...(localStorage.getItem('sessionToken')
                            ? { Authorization: `Bearer ${localStorage.getItem('sessionToken')}` }
                            : {}),
                        },
                        body: JSON.stringify({
                          status: 'stale',
                          configuration: { mode: configurationMode, validationPeriods, accuracyMetric, seasonalPeriod, forecastPeriods },
                        }),
                      });
                    }
                    handleStepChange(4);
                  }}
                >
                  Continue to optimization <ArrowRight className="ml-1 h-4 w-4" />
                </Button>
              </>
            )}
          >
            <div className="space-y-6">
              <div className="inline-flex rounded-lg bg-slate-100 p-1">
                <Button variant={configurationMode === 'recommended' ? 'default' : 'outline'} onClick={() => setConfigurationMode('recommended')}>
                  Recommended
                </Button>
                <Button variant={configurationMode === 'advanced' ? 'default' : 'outline'} onClick={() => setConfigurationMode('advanced')}>
                  Advanced
                </Button>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <label className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-4 text-sm font-medium text-slate-800">
                  <span>Validation periods</span>
                  <Input type="number" min={1} value={validationPeriods} onChange={event => setValidationPeriods(Number(event.target.value) || 1)} />
                  <span className="block text-xs font-normal leading-5 text-slate-500">Recent periods held back to compare model accuracy.</span>
                </label>
                <label className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-4 text-sm font-medium text-slate-800">
                  <span>Accuracy metric</span>
                  <select className="h-10 w-full rounded-md border bg-white px-3" value={accuracyMetric} onChange={event => setAccuracyMetric(event.target.value)}>
                    <option value="mape">MAPE</option>
                    <option value="mae">MAE</option>
                    <option value="rmse">RMSE</option>
                  </select>
                  <span className="block text-xs font-normal leading-5 text-slate-500">The primary measure used to rank candidate models.</span>
                </label>
                <label className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-4 text-sm font-medium text-slate-800">
                  <span>Seasonal period</span>
                  <Input type="number" min={1} disabled={configurationMode === 'recommended'} value={seasonalPeriod} onChange={event => setSeasonalPeriod(Number(event.target.value) || 1)} />
                  <span className="block text-xs font-normal leading-5 text-slate-500">Automatically managed in recommended mode.</span>
                </label>
              </div>
            </div>
          </WorkflowStage>
        );
      case 4:
        return (
          <WorkflowStage
            step="Step 5 of 7 · Model evaluation"
            title="Optimize models"
            description="Run only the work that is new or stale. Ineligible model and SKU combinations remain visible as Not run with an explanation."
            icon={Wand2}
            meta={isOptimizing ? <Badge variant="info">Running</Badge> : undefined}
          >
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"><div className="text-2xl font-semibold tracking-tight text-slate-950">{processedDataInfo?.summary.skuCount || 0}</div><div className="mt-1 text-sm text-slate-500">SKUs in scope</div></div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"><div className="text-2xl font-semibold tracking-tight text-slate-950">{models.filter(model => model.enabled).length}</div><div className="mt-1 text-sm text-slate-500">Candidate models</div></div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"><div className="text-2xl font-semibold tracking-tight text-slate-950">{(processedDataInfo?.summary.skuCount || 0) * models.filter(model => model.enabled).length}</div><div className="mt-1 text-sm text-slate-500">Maximum evaluations</div></div>
              </div>
              {activeZone?.status !== 'review' && activeZone?.status !== 'finalized' && (
                <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  Data or settings changed. Existing results are stale until you run optimization.
                </div>
              )}
              <div className="flex gap-3">
                <Button disabled={isOptimizing} onClick={onRunOptimization}>
                  <Play className="mr-2 h-4 w-4" />
                  {isOptimizing ? 'Optimization running' : 'Run optimization'}
                </Button>
                {!isOptimizing && (activeZone?.status === 'review' || activeZone?.status === 'finalized') && (
                  <Button variant="outline" onClick={() => handleStepChange(5)}>Review available results <ArrowRight className="ml-1 h-4 w-4" /></Button>
                )}
              </div>
            </div>
          </WorkflowStage>
        );
      case 5:
        return (
          <ReviewTuneStep
            data={cleanedData.length > 0 ? cleanedData : salesData}
            models={models}
            updateModel={updateModel}
            aiForecastModelOptimizationEnabled={aiForecastModelOptimizationEnabled}
            isOptimizing={isOptimizing}
            processedDataInfo={processedDataInfo}
            datasetId={processedDataInfo?.datasetId}
            cycleZoneId={activeZone?.cycleZoneId}
            cycleName={activeCycle?.name}
            divisionName={processedDataInfo?.divisionName}
            salesZoneName={activeZone?.salesZoneName || processedDataInfo?.salesZoneName}
            datasetVersion={activeZone?.datasetVersion || processedDataInfo?.versionNumber}
            onApprove={async selectedForecasts => {
              setForecastResults(selectedForecasts);
              handleStepChange(6);
            }}
          />
        );
      case 6:
        return (
          <WorkflowStage
            step="Step 7 of 7 · Approval"
            title="Finalize & export forecasts"
            description="Apply final adjustments, record their reasons, and create the immutable approved version for this sales zone."
            icon={CheckCircle2}
            meta={activeZone?.status === 'finalized' ? <Badge variant="success">Finalized</Badge> : undefined}
          >
              <ForecastFinalization 
                historicalData={salesData}
                cleanedData={cleanedData}
                forecastResults={forecastResults}
                onFinalize={async payload => {
                  if (!processedDataInfo?.datasetId || !processedDataInfo.salesZoneId || !activeCycle?.id) return;
                  const token = localStorage.getItem('sessionToken');
                  const response = await apiFetch(`/api/sop-cycles/${activeCycle.id}/zones/${processedDataInfo.salesZoneId}/finalize`, {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    },
                    body: JSON.stringify({
                      forecasts: payload.forecasts,
                      selectedModels: payload.selectedModels,
                      manualOverrides: payload.manualOverrides,
                      originalModelOutputs: forecastResults,
                    }),
                  });
                  if (!response.ok) throw new Error('Failed to finalize forecast');
                }}
              />
          </WorkflowStage>
        );
      default:
        return <div>Invalid step</div>;
    }
  };

  return (
    <div className="w-full">
      {renderStepContent()}
    </div>
  );
};
