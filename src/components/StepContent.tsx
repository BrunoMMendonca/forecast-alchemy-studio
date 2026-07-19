import { apiFetch } from '@/lib/apiClient';
import React, { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DataVisualization } from '@/components/DataVisualization';
import { OutlierDetection } from '@/components/OutlierDetection';
import { ForecastFinalization } from '@/components/ForecastFinalization';
import { AlertTriangle, BarChart3, CalendarDays, Eye, Play, Settings2, Wand2 } from 'lucide-react';
import { Icon } from 'lucide-react';
import { broom } from '@lucide/lab';
import type { NormalizedSalesData, ForecastResult, ModelConfig } from '@/types/forecast';
import { CsvUploadResult } from '@/components/CsvImportWizard';
import { Input } from '@/components/ui/input';
import { ReviewTuneStep } from '@/components/forecast-wizard/ReviewTuneStep';
import { DatasetLibrary } from '@/components/DatasetLibrary';
import type { ForecastCycle } from '@/types/forecastCycle';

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
  const activeZone = activeCycle?.zones?.find(
    zone => zone.salesZoneId === processedDataInfo?.salesZoneId
  );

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
        <Card className="border-blue-200">
          <CardContent className="py-12 text-center">
            <CalendarDays className="mx-auto mb-4 h-10 w-10 text-blue-300" />
            <h3 className="font-medium text-slate-900">Choose or create a forecast cycle</h3>
            <p className="mt-1 text-sm text-slate-500">
              The dataset is reusable. Each cleaning, optimization, review, and finalization run belongs to a weekly or monthly cycle.
            </p>
          </CardContent>
        </Card>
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
          <Card className="bg-white/80 backdrop-blur-sm shadow-xl border-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Icon iconNode={broom} className="h-5 w-5 text-blue-600" />
                Clean & Prepare
              </CardTitle>
              <CardDescription>
                Identify and remove outliers from your data to improve forecast accuracy
              </CardDescription>
            </CardHeader>
            <CardContent>
              {isLoadingData ? (
                <div className="text-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto mb-4"></div>
                  <p className="text-gray-600">Loading your data...</p>
                </div>
              ) : salesData.length === 0 ? (
                <div className="text-center py-8">
                  <p className="text-gray-600">No data available for cleaning. Please upload data first.</p>
                </div>
              ) : (
              <OutlierDetection
                data={salesData}
                cleanedData={cleanedData}
                onDataCleaning={handleDataCleaning}
                onImportDataCleaning={onImportDataCleaning}
                queueSize={queueSize}
                canonicalDatasetId={processedDataInfo?.datasetId}
              />
              )}
              {processedDataInfo && salesData.length > 0 && (
                <div className="mt-6 flex justify-end">
                  <Button
                    onClick={async () => {
                      if (activeCycle?.id && processedDataInfo?.salesZoneId) {
                        await apiFetch(`/api/sop-cycles/${activeCycle.id}/zones/${processedDataInfo.salesZoneId}/approve-cleaning`, {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            ...(localStorage.getItem('sessionToken')
                              ? { Authorization: `Bearer ${localStorage.getItem('sessionToken')}` }
                              : {}),
                          },
                          body: JSON.stringify({ cleaningSnapshot: { approvedAt: new Date().toISOString() } }),
                        });
                      }
                      handleStepChange(2);
                    }}
                  >
                    Approve cleaned data
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        );
      case 2:
        return (
          <Card className="bg-white/80 backdrop-blur-sm shadow-xl border-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5 text-blue-600" />
                Explore
              </CardTitle>
              <CardDescription>
                Explore your cleaned sales data across different SKUs
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DataVisualization 
                data={cleanedData.length > 0 ? cleanedData : salesData} 
                processedDataInfo={{
                  ...processedDataInfo,
                  ...loadedDataInfo,
                }}
              />
              {processedDataInfo && (
                <div className="mt-6 flex justify-end">
                  <Button onClick={() => handleStepChange(3)}>
                    Configure forecast
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        );
      case 3:
        return (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Settings2 className="h-5 w-5 text-blue-600" />
                Configure forecast
              </CardTitle>
              <CardDescription>Set the forecast design before optimization begins.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex gap-2">
                <Button variant={configurationMode === 'recommended' ? 'default' : 'outline'} onClick={() => setConfigurationMode('recommended')}>
                  Recommended
                </Button>
                <Button variant={configurationMode === 'advanced' ? 'default' : 'outline'} onClick={() => setConfigurationMode('advanced')}>
                  Advanced
                </Button>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <label className="space-y-2 text-sm font-medium">
                  Validation periods
                  <Input type="number" min={1} value={validationPeriods} onChange={event => setValidationPeriods(Number(event.target.value) || 1)} />
                </label>
                <label className="space-y-2 text-sm font-medium">
                  Accuracy metric
                  <select className="h-10 w-full rounded-md border bg-white px-3" value={accuracyMetric} onChange={event => setAccuracyMetric(event.target.value)}>
                    <option value="mape">MAPE</option>
                    <option value="mae">MAE</option>
                    <option value="rmse">RMSE</option>
                  </select>
                </label>
                <label className="space-y-2 text-sm font-medium">
                  Seasonal period
                  <Input type="number" min={1} disabled={configurationMode === 'recommended'} value={seasonalPeriod} onChange={event => setSeasonalPeriod(Number(event.target.value) || 1)} />
                </label>
              </div>
              <div className="flex justify-end">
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
                  Continue to optimization
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      case 4:
        return (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Wand2 className="h-5 w-5 text-blue-600" />
                Optimize models
              </CardTitle>
              <CardDescription>Optimization starts only when you issue the command below.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-lg border p-4"><div className="text-2xl font-semibold">{processedDataInfo?.summary.skuCount || 0}</div><div className="text-sm text-slate-500">SKUs</div></div>
                <div className="rounded-lg border p-4"><div className="text-2xl font-semibold">{models.filter(model => model.enabled).length}</div><div className="text-sm text-slate-500">Candidate models</div></div>
                <div className="rounded-lg border p-4"><div className="text-2xl font-semibold">{(processedDataInfo?.summary.skuCount || 0) * models.filter(model => model.enabled).length}</div><div className="text-sm text-slate-500">Estimated jobs</div></div>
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
                  <Button variant="outline" onClick={() => handleStepChange(5)}>Review available results</Button>
                )}
              </div>
            </CardContent>
          </Card>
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
          <Card className="bg-white/80 backdrop-blur-sm shadow-xl border-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Eye className="h-5 w-5 text-blue-600" />
                Finalize & Export Forecasts
              </CardTitle>
              <CardDescription>
                Review, edit, and export your forecasts for Sales & Operations Planning
              </CardDescription>
            </CardHeader>
            <CardContent>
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
            </CardContent>
          </Card>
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
