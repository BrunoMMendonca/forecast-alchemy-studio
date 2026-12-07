import { apiFetch } from '@/lib/apiClient';
import React, { useCallback, useState, useMemo, useEffect } from 'react';
import { useOutletContext } from 'react-router-dom';
import { StepContent } from '@/components/StepContent';
import { toast } from '@/components/ui/use-toast';
import { useDataHandlers } from '@/hooks/useDataHandlers';
import { JobSummary } from '@/hooks/useBackendJobStatus';
import { GlobalSettings } from '@/types/globalSettings';
import { CsvUploadResult } from '@/components/CsvImportWizard';
import { ForecastResult } from '@/types/forecast';
import { useSKUStore } from '@/store/skuStore';
import type { ForecastCycle } from '@/types/forecastCycle';

interface ForecastPageContext {
  summary: JobSummary;
  globalSettings: GlobalSettings & { [key: string]: any };
  currentStep: number;
  setCurrentStep: (step: number) => void;
  processedDataInfo: CsvUploadResult | null;
  setProcessedDataInfo: (result: CsvUploadResult | null) => void;
  forecastResults: ForecastResult[];
  setForecastResults: (results: ForecastResult[]) => void;
  aiError: string | null;
  setAiError: (error: string | null) => void;
  batchId: string | null;
  setBatchId: (batchId: string | null) => void;
  isAutoLoading: boolean;
  models: any;
  updateModel: (model: any) => void;
  activeCycle: ForecastCycle | null;
  setActiveCycle: (cycle: ForecastCycle | null) => void;
}

const ForecastPage = () => {
  const context = useOutletContext<ForecastPageContext>();
  
  // Get ALL page state from parent layout
  const {
    currentStep,
    setCurrentStep,
    processedDataInfo,
    setProcessedDataInfo,
    forecastResults,
    setForecastResults,
    aiError,
    setAiError,
    summary,
    globalSettings,
    batchId,
    setBatchId,
    isAutoLoading,
    models,
    updateModel,
    activeCycle,
    setActiveCycle,
  } = context;

  // State hooks
  const [lastImportFileName, setLastImportFileName] = useState<string | null>(null);
  const [lastImportTime, setLastImportTime] = useState<string | null>(null);
  
  const uniqueSKUCount = useMemo(() => {
    return processedDataInfo?.summary.skuCount ?? 0;
  }, [processedDataInfo]);
  
  // Data handlers now get all setters from context
  const { createAllJobs: originalCreateAllJobs } = useDataHandlers({
    setCurrentStep,
    setProcessedDataInfo,
    setForecastResults,
    aiForecastModelOptimizationEnabled: globalSettings?.aiForecastModelOptimizationEnabled,
    setAiError,
    onFileNameChange: () => {}, // Not used in this context
    lastImportFileName: null,
    lastImportTime: null,
    processedDataInfo,
    activeCycleId: activeCycle?.id,
  });

  const handleAIFailure = useCallback((errorMessage: string) => {
    toast({
      variant: "destructive",
      title: "AI Processing Failed",
      description: `${errorMessage}. Falling back to manual import.`,
    });
    setAiError(errorMessage);
  }, [setAiError]);

  const handleConfirm = useCallback(async (result: CsvUploadResult, isExistingData: boolean = false) => {
    setActiveCycle(null);
    if (setProcessedDataInfo) {
      setProcessedDataInfo({
        ...result,
        resultsStale: result.resultsStale ?? !isExistingData,
        workspaceStatus: result.workspaceStatus || 'imported',
      });
    }
    setForecastResults([]);
    setCurrentStep(isExistingData ? 1 : 1);
  }, [setActiveCycle, setProcessedDataInfo, setForecastResults, setCurrentStep]);

  // Handle data cleaning - DO NOT update the canonical datasetId
  const handleDataCleaning = useCallback((data: any[], changedSKUs?: string[], datasetId?: number) => {
    // Keep the original processedDataInfo.datasetId as the canonical one
    // The datasetId parameter from data cleaning is only used for the cleaning operation itself
    // but should not replace the canonical datasetId for the dataset
    if (processedDataInfo) {
      // Only update other properties if needed, but keep the original datasetId
      setProcessedDataInfo({ ...processedDataInfo });
    }
    
    if (activeCycle?.id && processedDataInfo?.salesZoneId) {
      apiFetch(`/api/sop-cycles/${activeCycle.id}/zones/${processedDataInfo.salesZoneId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(localStorage.getItem('sessionToken')
            ? { Authorization: `Bearer ${localStorage.getItem('sessionToken')}` }
            : {}),
        },
        body: JSON.stringify({ status: 'stale', staleSkus: changedSKUs || [] }),
      }).catch(error => console.error('Failed to mark cycle-zone results stale:', error));
      setProcessedDataInfo({ ...processedDataInfo, resultsStale: true, workspaceStatus: 'stale' });
    }
  }, [activeCycle, processedDataInfo, setProcessedDataInfo]);
  
  // Add a useEffect to log when processedDataInfo changes
  useEffect(() => {
  }, [processedDataInfo]);

  const selectedSKU = useSKUStore(state => state.selectedSKU);
  const setSelectedSKU = useSKUStore(state => state.setSelectedSKU);

  // Add a wrapper for handleImportDataCleaning to accept the new data parameter
  const handleImportDataCleaningWrapper = useCallback((skus: string[], datasetId?: number, data?: any[]) => {
    handleDataCleaning(data || [], skus, datasetId);
  }, [handleDataCleaning]);

  const handleRunOptimization = useCallback(async () => {
    if (!processedDataInfo?.datasetId) return;
    if (!activeCycle?.id) {
      toast({
        variant: 'destructive',
        title: 'Choose a forecast cycle',
        description: 'Create or select a cycle before running optimization.',
      });
      return;
    }
    const newBatchId = Date.now().toString();
    setBatchId(newBatchId);
    await originalCreateAllJobs(processedDataInfo, newBatchId);
    if (!processedDataInfo.salesZoneId) return;
    await apiFetch(`/api/sop-cycles/${activeCycle.id}/zones/${processedDataInfo.salesZoneId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...(localStorage.getItem('sessionToken')
          ? { Authorization: `Bearer ${localStorage.getItem('sessionToken')}` }
          : {}),
      },
      body: JSON.stringify({
        status: 'optimizing',
      }),
    });
  }, [activeCycle, originalCreateAllJobs, processedDataInfo, setBatchId]);

  return (
      <StepContent
        currentStep={currentStep}
        processedDataInfo={processedDataInfo}
        forecastResults={forecastResults}
        setForecastResults={setForecastResults}
        selectedSKUForResults={selectedSKU}
        queueSize={summary?.total ?? 0}
        forecastPeriods={globalSettings?.forecastPeriods ?? 12}
        aiForecastModelOptimizationEnabled={globalSettings?.aiForecastModelOptimizationEnabled ?? false}
        onConfirm={handleConfirm}
        onDataCleaning={handleDataCleaning}
        onImportDataCleaning={handleImportDataCleaningWrapper}
        onForecastGeneration={setForecastResults}
        onStepChange={setCurrentStep}
        onAIFailure={handleAIFailure}
        lastImportFileName={lastImportFileName}
        lastImportTime={lastImportTime}
        isAutoLoading={isAutoLoading}
        isOptimizing={summary?.isOptimizing ?? false}
        batchId={batchId}
        models={models}
        updateModel={updateModel}
        onRunOptimization={handleRunOptimization}
        activeCycle={activeCycle}
      />
  );
};

export default ForecastPage;
