import { apiFetch } from '@/lib/apiClient';
import { useCallback, useState, useMemo } from 'react';
import { ForecastResult } from '@/types/forecast';
import { useToast } from '@/hooks/use-toast';
import { useUnifiedState } from '@/hooks/useUnifiedState';
import { fetchAvailableModels } from '@/utils/modelConfig';
import { CsvUploadResult } from '@/components/CsvImportWizard';
import { generateOptimizationHash, getMetricWeightsFromSettings } from '@/utils/optimizationHash';
import { useGlobalSettings } from '@/hooks/useGlobalSettings';
import { v4 as uuidv4 } from 'uuid';

interface DataHandlerSetters {
  setCurrentStep: (step: number) => void;
  setProcessedDataInfo?: (result: CsvUploadResult | null) => void;
  setForecastResults: (results: ForecastResult[]) => void;
  aiForecastModelOptimizationEnabled?: boolean;
  setAiError: (error: string | null) => void;
  onFileNameChange?: (fileName: string) => void;
  lastImportFileName?: string | null;
  lastImportTime?: string | null;
  processedDataInfo?: CsvUploadResult | null;
  activeCycleId?: number;
  setSalesData?: (data: any[]) => void;
  setCleanedData?: (data: any[]) => void;
}

export const useDataHandlers = ({
  setCurrentStep,
  setProcessedDataInfo,
  setForecastResults,
  aiForecastModelOptimizationEnabled,
  setAiError,
  onFileNameChange,
  lastImportFileName,
  lastImportTime,
  processedDataInfo,
  activeCycleId,
}: DataHandlerSetters) => {
  const { toast } = useToast();
  const { models } = useUnifiedState();
  const globalSettings = useGlobalSettings();
  const [batchId, setBatchId] = useState<string | null>(null);

  const isDebug = process.env.NODE_ENV === 'development';

  // Move useMemo calls to top level of hook
  const metricWeights = useMemo(() => getMetricWeightsFromSettings(globalSettings), [globalSettings]);
  const seasonalPeriod = useMemo(
    () =>
      globalSettings.frequency
        ? globalSettings.frequency === 'weekly'
          ? 52
          : globalSettings.frequency === 'monthly'
          ? 12
          : globalSettings.frequency === 'quarterly'
          ? 4
          : globalSettings.frequency === 'yearly'
          ? 1
          : 12
        : 12,
    [globalSettings.frequency]
  );

  const createJobs = useCallback(
    async ({
      data,
      skus,
      reason,
      datasetId,
      cycleId,
      batchId,
      batchTimestamp,
    }: {
      data?: any[];
      skus?: string[];
      reason: string;
      datasetId: number;
      cycleId?: number;
      batchId?: string;
      batchTimestamp?: number;
    }) => {
      if (!datasetId) {
        toast({
          title: 'Error',
          description: 'datasetId is required for job creation.',
          variant: 'destructive',
        });
        throw new Error('datasetId is required for job creation');
      }
      if (!cycleId) {
        toast({
          title: 'Choose a forecast cycle',
          description: 'Optimization jobs must belong to a weekly or monthly planning cycle.',
          variant: 'destructive',
        });
        throw new Error('cycleId is required for job creation');
      }

      let modelsToProcess = models.length > 0 ? models : [];
      if (!modelsToProcess.length) {
        try {
          modelsToProcess = await fetchAvailableModels(seasonalPeriod);
        } catch (error) {
          console.error('Failed to fetch models:', error);
          toast({
            title: 'Error',
            description: 'Could not fetch available models from backend',
            variant: 'destructive',
        });
        return;
        }
      }

      if (isDebug) {
        console.log('[createJobs] Called with:', JSON.stringify({ reason, datasetId, cycleId, batchId, batchTimestamp }, null, 2));
      }

    const requestedModelsPerSKU: Record<string, string[]> = {};
      if (skus && skus.length > 0) {
        for (const sku of skus) {
          const requested = modelsToProcess
            .filter((model) => model.enabled !== false)
            .map((m) => m.id);
        if (requested.length > 0) {
          requestedModelsPerSKU[sku] = requested;
        }
      }
    }

      if (isDebug) {
    console.log('[createJobs] requestedModelsPerSKU:', requestedModelsPerSKU);
      }

    if (Object.keys(requestedModelsPerSKU).length === 0) {
      toast({
          title: 'No Models Selected',
          description: 'Enable at least one model before starting optimization.',
          variant: 'destructive',
      });
      return;
    }

    const methodsToRun = ['grid'];

    let totalJobsCreated = 0;
      let totalJobsMerged = 0;
      let totalJobsSkipped = 0;
      const errors: string[] = [];
      const optimizationIds: string[] = [];
    
    for (const method of methodsToRun) {
      for (const sku of Object.keys(requestedModelsPerSKU)) {
        const requestedModels = requestedModelsPerSKU[sku];
        for (const modelId of requestedModels) {
            const optimizationHash = generateOptimizationHash(sku, modelId, method, `dataset_${datasetId}`, { seasonalPeriod }, metricWeights);
        const payload = { 
          skus: [sku], 
              models: [modelId],
          method, 
              batchId,
              optimizationHash,
              metricWeights,
              batchTimestamp,
              datasetId,
              cycleId,
              data,
              reason,
            };

            if (isDebug) {
          console.log(`[createJobs] Sending payload for SKU: ${sku}, Model: ${modelId}, Hash: ${optimizationHash.slice(0, 8)}...`);
            }
          
      try {
        const sessionToken = localStorage.getItem('sessionToken');
        const response = await apiFetch('/api/jobs', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {})
          },
            body: JSON.stringify(payload),
        });
        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(`[${method.toUpperCase()}] ${errorData.error || 'Failed to create jobs'}`);
        }
        const result = await response.json();
        totalJobsCreated += result.jobsCreated || 0;
              totalJobsMerged += result.jobsMerged || 0;
              totalJobsSkipped += result.jobsSkipped || 0;
        const newOptimizationId = result.optimizationId || (result.jobs && result.jobs[0]?.optimizationId);
              if (newOptimizationId) optimizationIds.push(newOptimizationId);
      } catch (error: any) {
              errors.push(`[${method.toUpperCase()}] Failed for SKU ${sku}, Model ${modelId}: ${error.message}`);
            }
          }
        }
      }

      if (optimizationIds.length > 0 && setProcessedDataInfo && processedDataInfo) {
        setProcessedDataInfo({
          ...processedDataInfo,
          optimizationId: optimizationIds[optimizationIds.length - 1], // Use the latest ID
        } as CsvUploadResult);
      }

    if (totalJobsCreated > 0) {
      toast({
          title: 'Backend Optimization Started',
        description: `Successfully created ${totalJobsCreated} optimization jobs on the server.`,
          variant: 'default',
      });
    }
    
      if (totalJobsMerged > 0) {
      toast({
          title: 'Jobs Merged',
          description: `${totalJobsMerged} optimization job(s) were merged because they already exist or are in progress.`,
          variant: 'default',
      });
    }

      if (totalJobsSkipped > 0) {
      toast({
          title: 'Some optimizations were not run',
          description: `${totalJobsSkipped} model/SKU combination(s) did not meet model requirements. Open the queue's Not run tab for the exact reason.`,
          variant: 'default',
      });
    }

      if (errors.length > 0) {
        toast({
          title: 'Partial Failure in Job Creation',
          description: errors.join('\n'),
          variant: 'destructive',
        });
      }
    },
    [models, toast, globalSettings, setProcessedDataInfo, processedDataInfo, isDebug, metricWeights, seasonalPeriod]
  );

  const processNewData = useCallback(
    (result: CsvUploadResult) => {
    if (!setProcessedDataInfo || typeof setForecastResults !== 'function' || typeof setCurrentStep !== 'function') {
      console.error('[useDataHandlers] One or more state setters are not functions!', {
        setProcessedDataInfo: typeof setProcessedDataInfo,
        setForecastResults: typeof setForecastResults,
        setCurrentStep: typeof setCurrentStep,
      });
      return;
    }
    
    if (result) {
      setProcessedDataInfo(result);
      setForecastResults([]);
    }
    setCurrentStep(1); // Navigate to next step
    },
    [setProcessedDataInfo, setForecastResults, setCurrentStep]
  );

  const createAllJobs = useCallback(
    async (result: CsvUploadResult, batchIdOverride?: string) => {
    if (!result || !result.success || !result.skuList || result.skuList.length === 0) {
      toast({
          title: 'Job Creation Merged',
          description: 'No valid data or SKUs found to create optimization jobs.',
          variant: 'default',
      });
      return;
    }

    const batchTimestamp = Date.now();
    const useBatchId = batchIdOverride || `${uuidv4()}-${batchTimestamp}`;
    setBatchId(useBatchId);

      let data = undefined;
      if (result.datasetId) {
        try {
          const sessionToken = localStorage.getItem('sessionToken');
          const response = await apiFetch(
            `/api/load-processed-data?datasetId=${result.datasetId}`,
            {
              headers: sessionToken
                ? { Authorization: `Bearer ${sessionToken}` }
                : {},
            }
          );
          if (response.ok) {
            data = (await response.json()).data;
          } else {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.error || `Failed to load data from database (${response.status})`);
          }
        } catch (err) {
          toast({
            title: 'Error',
            description: `Could not load data for datasetId ${result.datasetId}: ${err.message}`,
            variant: 'destructive',
          });
          return;
        }
      } else {
        toast({
          title: 'Error',
          description: 'No datasetId provided',
          variant: 'destructive',
        });
        return;
      }

      try {
        if (isDebug) {
          console.log('[createAllJobs] Submitting SKUs from processed file to create optimization jobs...');
        }
        await createJobs({
          skus: result.skuList,
          data,
          reason: 'manual_trigger',
          datasetId: result.datasetId,
          cycleId: activeCycleId,
          batchId: useBatchId,
          batchTimestamp
        });
    } catch (error) {
        console.error('[createAllJobs] Error during job creation process:', error);
    }
    },
    [activeCycleId, createJobs, toast, isDebug]
  );

  const handleDataUpload = useCallback(
    async (result: CsvUploadResult) => {
    if (!result || !result.success) {
      toast({
          title: 'Error',
          description: 'The data upload was not successful.',
          variant: 'destructive',
      });
      return;
    }

    processNewData(result);
    },
    [processNewData, toast]
  );

  const handleImportDataCleaning = useCallback(
    async (importedSKUs: string[], datasetId?: number, data?: any[]) => {
      const validSKUs = importedSKUs.filter((sku) => !!sku && typeof sku === 'string');
      const canonicalDatasetId = processedDataInfo?.datasetId || datasetId;
      if (!canonicalDatasetId || validSKUs.length === 0) return;
      const token = localStorage.getItem('sessionToken');
      await apiFetch(`/api/datasets/${canonicalDatasetId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          workspace: {
            status: 'stale',
            resultsStale: true,
            staleReason: 'cleaning_import',
            changedSkus: validSKUs,
          },
        }),
      });
      toast({
        title: 'Cleaning data updated',
        description: 'Existing results are stale. Run optimization when you are ready.',
      });
    },
    [processedDataInfo, toast]
  );

  const handleManualEditDataCleaning = useCallback(
    async (sku: string, datasetId?: number, data?: any[]) => {
      const canonicalDatasetId = processedDataInfo?.datasetId || datasetId;
      if (!canonicalDatasetId || !sku) return;
      const token = localStorage.getItem('sessionToken');
      await apiFetch(`/api/datasets/${canonicalDatasetId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          workspace: {
            status: 'stale',
            resultsStale: true,
            staleReason: 'cleaning_edit',
            changedSkus: [sku],
          },
        }),
      });
    },
    [processedDataInfo]
  );

  const handleDataReady = useCallback(
    (result: CsvUploadResult) => {
    if (setProcessedDataInfo) {
      setProcessedDataInfo(result);
    }
    },
    [setProcessedDataInfo]
  );

  const handleConfirm = useCallback(
    async (result: CsvUploadResult) => {
    if (setProcessedDataInfo) {
      setProcessedDataInfo(result);
    }
    setCurrentStep(1); // Move to Forecast Engine step
    },
    [setProcessedDataInfo, setCurrentStep]
  );
  
  const handleForecastComplete = useCallback(
    (results: ForecastResult[]) => {
    setForecastResults(results);
    setCurrentStep(2); // Move to Finalization step
    },
    [setForecastResults, setCurrentStep]
  );

  const handleAIFailure = useCallback(
    (errorMessage: string) => {
    setAiError(errorMessage);
      toast({
        title: 'AI Error',
        description: errorMessage,
        variant: 'destructive',
      });
    },
    [setAiError, toast]
  );

  return {
    handleDataUpload,
    processNewData,
    createAllJobs,
    handleImportDataCleaning,
    handleManualEditDataCleaning,
    handleDataReady,
    handleConfirm,
    handleForecastComplete,
    handleAIFailure,
    batchId,
  };
};
