import { apiFetch, clearSupportSession } from '@/lib/apiClient';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { FloatingSettingsButton } from '@/components/FloatingSettingsButton';
import { StepNavigation } from '@/components/StepNavigation';
import { ApplicationShell } from '@/components/ApplicationShell';
import { useUnifiedState } from '@/hooks/useUnifiedState';
import { fetchAvailableModels } from '@/utils/modelConfig';
import { useGlobalSettings } from '@/hooks/useGlobalSettings';
import { OptimizationQueuePopup } from '@/components/OptimizationQueuePopup';
import { ForecastCycleBar } from '@/components/ForecastCycleBar';
import { ExceptionCenter } from '@/components/ExceptionCenter';
import { CsvUploadResult } from '@/components/CsvImportWizard';
import { ForecastResult, ModelConfig } from '@/types/forecast';
import { useSKUStore } from '@/store/skuStore';
import { useOptimizationStatusContext } from '@/contexts/OptimizationStatusContext';
import type { ForecastCycle } from '@/types/forecastCycle';
import { Button } from '@/components/ui/button';
import { Activity, Database, Shield } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

const JobMonitorButton = ({ onOpen }: { onOpen: () => void }) => {
  const { summary } = useOptimizationStatusContext();
  const activeCount = Math.max(0, summary.total - summary.completed - summary.failed - summary.cancelled - (summary.skipped || 0));
  const count = summary.failed > 0 ? summary.failed : activeCount;
  const tone = summary.failed > 0
    ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
    : summary.isOptimizing
      ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50';

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={onOpen}
      aria-label="Open optimization queue"
      className={`relative h-9 gap-2 ${tone}`}
    >
      <Activity className={summary.isOptimizing ? 'animate-pulse' : ''} />
      <span className="hidden xl:inline">Queue</span>
      {count > 0 && (
        <Badge className="h-5 min-w-5 justify-center border-0 bg-slate-900 px-1.5 text-[10px] text-white">
          {count > 99 ? '99+' : count}
        </Badge>
      )}
    </Button>
  );
};

export const MainLayout: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { skuGroups, summary: optimizationSummary } = useOptimizationStatusContext();
  const isForecastRoute = location.pathname.startsWith('/forecast');
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [user, setUser] = useState<any>(null);

  // Load user info on mount
  useEffect(() => {
    const loadUserInfo = async () => {
      try {
        const sessionToken = localStorage.getItem('sessionToken');
        if (sessionToken) {
          const response = await apiFetch('/api/auth/context', {
            headers: {
              'Authorization': `Bearer ${sessionToken}`
            }
          });
          if (response.ok) {
            const result = await response.json();
            setUser({ ...result.actor, roles: result.roles });
          }
        }
      } catch (error) {
        console.error('Failed to load user info:', error);
      }
    };
    loadUserInfo();
  }, []);

  const handleLogout = () => {
    clearSupportSession();
    localStorage.removeItem('sessionToken');
    localStorage.removeItem('refreshToken');
    window.location.reload();
  };

  // === Hoisted State for ForecastPage ===
  const [currentStep, setCurrentStep] = useState(0);
  const [processedDataInfo, setProcessedDataInfo] = useState<CsvUploadResult | null>(null);
  const [forecastResults, setForecastResults] = useState<ForecastResult[]>([]);
  
  const [aiError, setAiError] = useState<string | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [isAutoLoading] = useState(false);
  const [models, setModels] = useState<ModelConfig[]>([]); // Local model state
  const [modelsLoaded, setModelsLoaded] = useState(false); // Track if models have been successfully loaded
  const [datasetCount, setDatasetCount] = useState<number>(1);
  const [activeCycle, setActiveCycle] = useState<ForecastCycle | null>(null);
  const modelsLoadAttemptedRef = useRef(false); // Track if we've attempted to load models
  // =====================================

  const globalSettings = useGlobalSettings({
    onSettingsChange: async (changedSetting: string) => {
      if (activeCycle?.id) {
        const token = localStorage.getItem('sessionToken');
        await apiFetch(`/api/sop-cycles/${activeCycle.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            status: 'active',
            settings: { resultsStale: true, staleReason: `settings:${changedSetting}` },
          }),
        });
        setActiveCycle(current => current ? {
          ...current,
          status: 'active',
          settings: { ...current.settings, resultsStale: true, staleReason: `settings:${changedSetting}` },
        } : current);
      }
    }
  });

  const selectedSKU = useSKUStore(state => state.selectedSKU);
  const setSelectedSKU = useSKUStore(state => state.setSelectedSKU);

  useEffect(() => {
    // Clear persisted SKU if there are no datasets/SKUs loaded
    if (!processedDataInfo || !processedDataInfo.skuList || processedDataInfo.skuList.length === 0) {
      localStorage.removeItem('sku-storage');
      setSelectedSKU('');
    } else if (!selectedSKU || !processedDataInfo.skuList.includes(selectedSKU)) {
      setSelectedSKU(processedDataInfo.skuList[0]);
    }
  }, [processedDataInfo, selectedSKU, setSelectedSKU]);

  useEffect(() => {
    const cycleBatches = skuGroups.flatMap(group =>
      Object.values(group.batches).filter(batch => batch.cycleId === activeCycle?.id)
    );
    const cycleTotals = cycleBatches.reduce((totals, batch) => ({
      total: totals.total + batch.totalJobs,
      completed: totals.completed + batch.completedJobs,
      failed: totals.failed + batch.failedJobs,
      cancelled: totals.cancelled + batch.cancelledJobs,
      skipped: totals.skipped + batch.skippedJobs,
      active: totals.active + batch.pendingJobs + batch.runningJobs,
    }), { total: 0, completed: 0, failed: 0, cancelled: 0, skipped: 0, active: 0 });
    const processable = cycleTotals.total - cycleTotals.cancelled - cycleTotals.skipped;
    const finished = processable > 0 &&
      cycleTotals.completed + cycleTotals.failed >= processable &&
      cycleTotals.active === 0;
    if (!finished || !activeCycle?.id || activeCycle.settings?.resultsStale === false) return;

    const token = localStorage.getItem('sessionToken');
    apiFetch(`/api/sop-cycles/${activeCycle.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        status: 'active',
        settings: {
          optimizationStatus: cycleTotals.failed > 0 ? 'optimized_with_warnings' : 'optimized',
          resultsStale: false,
          optimizedAt: new Date().toISOString(),
        },
      }),
    }).then(response => {
      if (response.ok) {
        setActiveCycle(current => current ? {
          ...current,
          settings: {
            ...current.settings,
            optimizationStatus: cycleTotals.failed > 0 ? 'optimized_with_warnings' : 'optimized',
            resultsStale: false,
            optimizedAt: new Date().toISOString(),
          },
        } : current);
      }
    }).catch(error => console.error('Failed to update dataset optimization status:', error));
  }, [activeCycle, skuGroups]);

  // Fetch models from backend on app start
  useEffect(() => {
    // Only load models once on mount
    if (modelsLoadAttemptedRef.current) {
      return;
    }
    modelsLoadAttemptedRef.current = true;

    async function loadModels() {
      try {
        const backendModels = await fetchAvailableModels();
        
        if (!backendModels || backendModels.length === 0) {
          // Only clear models if we haven't successfully loaded any yet
          if (!modelsLoaded) {
          setModels([]);
          } else {
            console.warn('[MainLayout] Backend returned no models, but keeping existing models loaded');
          }
          return;
        }
        
        // Transform backend model metadata to frontend ModelConfig format
        const transformedModels = backendModels.map((model: any) => {
          const transformed = {
            id: model.id,
            name: model.displayName || model.id,
            displayName: model.displayName,
            description: model.description || '',
            enabled: model.enabled !== false, // Default to enabled unless explicitly disabled
            // --- Parameter sets ---
            manualParameters: { ...model.defaultParameters },
            gridParameters: undefined,
            aiParameters: undefined,
            parameters: { ...model.defaultParameters }, // Active set starts as manual
            bestSource: undefined,
            // --- Legacy/compatibility fields ---
            defaultParameters: { ...model.defaultParameters }, // Store original defaults
            isSeasonal: model.isSeasonal || false,
            category: model.category || 'Other',
            icon: undefined, // Backend models don't have icons, will be handled by UI
            // Deprecated fields for compatibility
            optimizationConfidence: undefined,
            optimizationReasoning: undefined,
            optimizationMethod: undefined,
            isWinner: false,
            // --- Add parameter metadata for UI ---
            parametersMeta: model.parameters || [],
          };
          return transformed;
        });
        
        setModels(transformedModels);
        setModelsLoaded(true);
      } catch (err) {
        // Only clear models if we haven't successfully loaded any yet
        if (!modelsLoaded) {
          setModels([]); // Set empty array on error only if no models were loaded before
        } else {
          console.warn('[MainLayout] Failed to fetch models from backend, but keeping existing models loaded:', err);
        }
      }
    }
    loadModels();
  }, []); // Empty dependency array - only run once on mount

  useEffect(() => {
    async function fetchDatasetCount() {
      try {
        const res = await apiFetch('/api/detect-existing-data');
        if (res.ok) {
          const data = await res.json();
          setDatasetCount(data.datasets?.length || 1);
        }
      } catch (e) {
        setDatasetCount(1);
      }
    }
    fetchDatasetCount();
  }, []);

  const handleStepClick = (stepIndex: number) => {
    setCurrentStep(stepIndex);
  };

  // Explicit function to clear models (for dataset changes, etc.)
  const clearModels = useCallback(() => {
    setModels([]);
    setModelsLoaded(false);
    modelsLoadAttemptedRef.current = false; // Allow reloading in the future
  }, []);

  // Model update function
  const updateModel = useCallback((modelId: string, updates: Partial<ModelConfig>) => {
    setModels(prev => prev.map(model =>
      model.id === modelId ? { ...model, ...updates } : model
    ));
  }, []);

  // Wrapper function for setForecastResults
  const setForecastResultsWithLogging = useCallback((results: ForecastResult[]) => {
    setForecastResults(results);
  }, []);

  const outletContext = {
    summary: processedDataInfo?.summary ?? null,
    ...globalSettings,
    currentStep,
    setCurrentStep,
    processedDataInfo,
    setProcessedDataInfo,
    forecastResults,
    setForecastResults: setForecastResultsWithLogging,
    aiError,
    setAiError,
    batchId,
    setBatchId,
    isAutoLoading,
    activeCycle,
    setActiveCycle,
    models,
    updateModel,
    clearModels,
  };

  return (
    <>
      <ApplicationShell
        user={user}
        onLogout={handleLogout}
        headerContent={
          <div className="flex min-w-0 items-center gap-2">
            {processedDataInfo?.datasetId && (
              <div className="mr-1 hidden min-w-0 items-center gap-2 border-r border-slate-200 pr-3 2xl:flex">
                <Database className="h-4 w-4 shrink-0 text-slate-400" />
                <span className="max-w-48 truncate text-xs font-medium text-slate-700">
                  {processedDataInfo.datasetName || `Dataset ${processedDataInfo.datasetId}`}
                </span>
                {activeCycle && (
                  <Badge variant="secondary" className="font-normal">{activeCycle.name}</Badge>
                )}
              </div>
            )}
            {user?.is_super_admin && (
              <Button size="sm" variant="outline" onClick={() => navigate('/admin')} className="hidden h-9 gap-2 xl:flex">
                <Shield className="h-4 w-4" /> Admin portal
              </Button>
            )}
            {isForecastRoute && (
              <ExceptionCenter
                compact
                activeCycle={activeCycle}
                activeSalesZoneId={processedDataInfo?.salesZoneId}
                currentStep={currentStep}
                processedDataInfo={processedDataInfo}
                skuGroups={skuGroups}
                forecastResultsLength={forecastResults.length}
                isOptimizing={optimizationSummary.isOptimizing}
                onNavigateToStep={setCurrentStep}
                onOpenQueue={() => setIsQueueOpen(true)}
              />
            )}
            <JobMonitorButton onOpen={() => setIsQueueOpen(true)} />
            <FloatingSettingsButton
              {...globalSettings}
              settingsOpen={settingsOpen}
              setSettingsOpen={setSettingsOpen}
              currentDataset={processedDataInfo ? {
                datasetId: processedDataInfo.datasetId,
                cycleId: activeCycle?.id,
                filename: processedDataInfo.datasetId ? `dataset_${processedDataInfo.datasetId}` : undefined,
                name: processedDataInfo.datasetId ? `dataset_${processedDataInfo.datasetId}` : undefined
              } : null}
              selectedSKU={selectedSKU}
              skuCount={processedDataInfo?.skuList ? new Set(processedDataInfo.skuList).size : (processedDataInfo?.summary?.skuCount || 1)}
              datasetCount={datasetCount}
            />
          </div>
        }
        navigation={
          <StepNavigation
            currentStep={currentStep}
            onStepClick={handleStepClick}
            uploadSummary={processedDataInfo?.summary ?? null}
            forecastResultsLength={forecastResults.length}
            unrestrictedAdmin={Boolean(user?.is_super_admin)}
          />
        }
      >
        <div className="mx-auto w-full max-w-[1720px] px-4 py-5 sm:px-6 sm:py-6 xl:px-8">
          {location.pathname === '/forecast' && currentStep > 0 && processedDataInfo?.divisionId && (
            <ForecastCycleBar
              divisionId={processedDataInfo.divisionId}
              activeDatasetId={processedDataInfo.datasetId}
              activeCycle={activeCycle}
              onCycleChange={setActiveCycle}
            />
          )}
          <Outlet context={outletContext} />
        </div>
      </ApplicationShell>
      <OptimizationQueuePopup
          isOpen={isQueueOpen}
          onOpenChange={setIsQueueOpen}
          currentDataset={processedDataInfo ? {
            datasetId: processedDataInfo.datasetId,
            cycleId: activeCycle?.id,
            filename: processedDataInfo.datasetId ? `dataset_${processedDataInfo.datasetId}` : undefined,
            name: processedDataInfo.datasetId ? `dataset_${processedDataInfo.datasetId}` : undefined
          } : null}
          selectedSKU={selectedSKU}
          skuCount={processedDataInfo?.skuList ? new Set(processedDataInfo.skuList).size : (processedDataInfo?.summary?.skuCount || 1)}
          datasetCount={datasetCount}
      />
    </>
  );
};
