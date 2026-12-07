import { useCallback, useEffect, useRef, useState } from 'react';
import { apiJson } from '@/lib/apiClient';
import type {
  CleaningDecisionUpdate,
  CycleZoneCleaningState,
} from '@/types/cleaning';

interface CleaningResponse {
  success: true;
  cleaning: CycleZoneCleaningState;
}

interface DecisionResponse {
  success: true;
}

interface UseCycleZoneCleaningOptions {
  cycleId?: number;
  salesZoneId?: number;
  skuCode?: string;
}

const messageFrom = (error: unknown) =>
  error instanceof Error ? error.message : 'The cleaning operation could not be completed.';

const needsAnalysis = (state: CycleZoneCleaningState) => (
  !state.revision
  || ['legacy_dataset_metadata', 'pending'].includes(state.revision.analysisMethod)
);

export const useCycleZoneCleaning = ({
  cycleId,
  salesZoneId,
  skuCode,
}: UseCycleZoneCleaningOptions) => {
  const [cleaning, setCleaning] = useState<CycleZoneCleaningState | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string>();
  const requestKeyRef = useRef('');
  const analysisKeyRef = useRef('');
  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));

  const endpoint = cycleId && salesZoneId
    ? `/api/sop-cycles/${cycleId}/zones/${salesZoneId}/cleaning`
    : null;

  const fetchState = useCallback(async (showLoading = true) => {
    if (!endpoint || !skuCode) return null;
    const requestKey = `${cycleId}:${salesZoneId}:${skuCode}`;
    requestKeyRef.current = requestKey;
    if (showLoading) setIsLoading(true);
    setError(undefined);
    try {
      const response = await apiJson<CleaningResponse>(
        `${endpoint}?skuCode=${encodeURIComponent(skuCode)}`
      );
      if (requestKeyRef.current === requestKey) setCleaning(response.cleaning);
      return response.cleaning;
    } catch (requestError) {
      const message = messageFrom(requestError);
      if (requestKeyRef.current === requestKey) setError(message);
      return null;
    } finally {
      if (showLoading && requestKeyRef.current === requestKey) setIsLoading(false);
    }
  }, [cycleId, endpoint, salesZoneId, skuCode]);

  const analyze = useCallback(async (threshold?: number) => {
    if (!endpoint || !skuCode) return false;
    const requestKey = `${cycleId}:${salesZoneId}:${skuCode}`;
    setIsAnalyzing(true);
    setError(undefined);
    try {
      await apiJson<CleaningResponse>(`${endpoint}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Number.isFinite(threshold) ? { threshold } : {}),
      });
      await fetchState(false);
      return true;
    } catch (analysisError) {
      if (requestKeyRef.current === requestKey) setError(messageFrom(analysisError));
      return false;
    } finally {
      if (requestKeyRef.current === requestKey) setIsAnalyzing(false);
    }
  }, [cycleId, endpoint, fetchState, salesZoneId, skuCode]);

  useEffect(() => {
    if (!endpoint || !skuCode) {
      setCleaning(null);
      setError(undefined);
      return;
    }
    let active = true;
    void (async () => {
      const state = await fetchState();
      if (!active || !state || !needsAnalysis(state)) return;
      const analysisKey = `${cycleId}:${salesZoneId}:${state.datasetVersionId}`;
      if (analysisKeyRef.current === analysisKey) return;
      analysisKeyRef.current = analysisKey;
      await analyze();
    })();
    return () => {
      active = false;
    };
  }, [analyze, cycleId, endpoint, fetchState, salesZoneId, skuCode]);

  const performSave = useCallback(async (updates: CleaningDecisionUpdate[]) => {
    if (!endpoint || !cleaning?.revision || updates.length === 0) return false;
    setIsSaving(true);
    setError(undefined);
    try {
      await apiJson<DecisionResponse>(`${endpoint}/decisions`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revisionId: cleaning.revision.id,
          decisions: updates,
        }),
      });
      await fetchState(false);
      return true;
    } catch (saveError) {
      setError(messageFrom(saveError));
      await fetchState(false);
      return false;
    } finally {
      setIsSaving(false);
    }
  }, [cleaning?.revision, endpoint, fetchState]);

  const saveDecisions = useCallback((updates: CleaningDecisionUpdate[]) => {
    const queued = saveQueueRef.current.then(
      () => performSave(updates),
      () => performSave(updates),
    );
    saveQueueRef.current = queued;
    return queued;
  }, [performSave]);

  return {
    cleaning,
    isLoading,
    isAnalyzing,
    isSaving,
    error,
    reload: fetchState,
    analyze,
    saveDecisions,
  };
};
