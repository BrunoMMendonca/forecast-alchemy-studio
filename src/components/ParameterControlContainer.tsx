import { apiFetch } from '@/lib/apiClient';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Settings } from 'lucide-react';
import { ModelConfig, SalesData } from '@/types/forecast';
import { ParameterBadges } from './ParameterBadges';
import { ParameterSliders } from './ParameterSliders';
import { OverrideReasonDialog } from './OverrideReasonDialog';
import { useModelUIStore, ModelMethod } from '@/store/optimizationStore';

interface ParameterControlContainerProps {
  model: ModelConfig;
  selectedSKU: string;
  data: SalesData[];
  onParameterUpdate: (parameter: string, value: number) => void;
  onResetToManual: () => void;
  onMethodSelection?: (method: 'ai' | 'grid' | 'manual') => void;
  disabled?: boolean;
  aiForecastModelOptimizationEnabled?: boolean;
  filePath: string;
  uuid: string;
  cycleZoneId?: number;
}

interface PendingOverride {
  title: string;
  description: string;
  confirmLabel: string;
  apply: (reason: string) => Promise<void>;
}

export const ParameterControlContainer: React.FC<ParameterControlContainerProps> = ({
  model,
  selectedSKU,
  data,
  onParameterUpdate,
  onResetToManual,
  onMethodSelection,
  disabled = false,
  aiForecastModelOptimizationEnabled = true,
  filePath,
  uuid,
  cycleZoneId,
}) => {
  console.log('[ParameterControlContainer] filePath:', filePath, 'uuid:', uuid, 'modelId:', model.id);
  const modelUI = useModelUIStore(state => state.getModelUIState(filePath, uuid, selectedSKU, model.id));
  const setSelectedMethod = useModelUIStore(state => state.setSelectedMethod);
  const setParameters = useModelUIStore(state => state.setParameters);
  const manualReasonRef = useRef<string | null>(null);
  const [pendingOverride, setPendingOverride] = useState<PendingOverride | null>(null);

  const persistSelection = useCallback(async (
    method: ModelMethod,
    parameters: Record<string, unknown>,
    reason: string | null = manualReasonRef.current
  ) => {
    if (!cycleZoneId || !selectedSKU) return;
    const token = localStorage.getItem('sessionToken');
    if (!token) return;
    const response = await apiFetch(
      `/api/forecast/selections/${cycleZoneId}/${encodeURIComponent(selectedSKU)}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          selectedModelId: model.id,
          selectedMethod: method,
          selectedParameters: parameters,
          parameterSets: { [method]: parameters },
          selectionSource: method === 'grid' ? 'automatic' : 'user',
          overrideReason: method === 'manual' ? reason : null
        })
      }
    );
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || 'Failed to save model selection.');
    }
  }, [cycleZoneId, model.id, selectedSKU]);

  useEffect(() => {
    if (!cycleZoneId || !selectedSKU) return;
    const token = localStorage.getItem('sessionToken');
    if (!token) return;
    let cancelled = false;
    apiFetch(
      `/api/forecast/selections?cycleZoneId=${cycleZoneId}&sku=${encodeURIComponent(selectedSKU)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    )
      .then(response => response.ok ? response.json() : Promise.reject(new Error('Failed to load selection')))
      .then(body => {
        if (cancelled) return;
        const selection = body.selections?.[0];
        if (!selection || selection.selected_model_id !== model.id) return;
        manualReasonRef.current = selection.override_reason || null;
        for (const [method, parameters] of Object.entries(selection.parameter_sets || {})) {
          if (['grid', 'manual', 'ai'].includes(method)) {
            setParameters(
              filePath,
              uuid,
              selectedSKU,
              model.id,
              method as ModelMethod,
              { parameters: parameters as Record<string, unknown> }
            );
          }
        }
        if (['grid', 'manual', 'ai'].includes(selection.selected_method)) {
          setSelectedMethod(
            filePath,
            uuid,
            selectedSKU,
            model.id,
            selection.selected_method as ModelMethod
          );
        }
      })
      .catch(error => console.warn('[model-selection] Load failed:', error.message));
    return () => {
      cancelled = true;
    };
  }, [
    cycleZoneId,
    filePath,
    model.id,
    selectedSKU,
    setParameters,
    setSelectedMethod,
    uuid
  ]);

  // Use selectedMethod from Zustand, or default to grid/ai/manual based on available parameters
  const localSelectedMethod =
    modelUI?.selectedMethod ||
    (modelUI?.grid?.parameters ? 'grid' : modelUI?.ai?.parameters ? 'ai' : 'manual');

  // Get parameters for the selected method from Zustand
  const getParameterValue = (parameter: string): number | undefined => {
    const methodState = modelUI?.[localSelectedMethod as ModelMethod];
    return methodState?.parameters?.[parameter];
  };

  // Handle badge clicks
  const handlePreferenceChange = async (newMethod: ModelMethod) => {
    console.log('[handlePreferenceChange] Attempting to set method:', newMethod, 'for', { filePath, uuid, selectedSKU, modelId: model.id });
    if (localSelectedMethod === newMethod) return;
    const parameters = modelUI?.[newMethod]?.parameters || {};
    if (newMethod === 'manual' && !manualReasonRef.current) {
      setPendingOverride({
        title: 'Use manual model parameters',
        description: 'Record why these parameters should replace the optimized recommendation. Your draft is saved automatically.',
        confirmLabel: 'Use manual parameters',
        apply: async reason => {
          await persistSelection(newMethod, parameters, reason);
          manualReasonRef.current = reason;
          setSelectedMethod(filePath, uuid, selectedSKU, model.id, newMethod);
          if (onMethodSelection) onMethodSelection(newMethod);
          else onResetToManual();
        }
      });
      return;
    }
    try {
      await persistSelection(newMethod, parameters, manualReasonRef.current);
    } catch (error) {
      console.error('[model-selection] Save failed:', error);
      return;
    }
    setSelectedMethod(filePath, uuid, selectedSKU, model.id, newMethod);
    setTimeout(() => {
      const updatedModelUI = useModelUIStore.getState().getModelUIState(filePath, uuid, selectedSKU, model.id);
      console.log('[handlePreferenceChange] After setSelectedMethod, modelUI:', updatedModelUI);
    }, 100);
    if (onMethodSelection) {
      onMethodSelection(newMethod);
    } else {
      if (newMethod === 'manual') {
        onResetToManual();
      }
    }
  };

  // Helper to determine if best parameters differ from manualParameters
  const bestParams = modelUI?.grid?.parameters || modelUI?.ai?.parameters;
  const manualParams = modelUI?.manual?.parameters;
  const canCopyBestToManual = bestParams && manualParams && JSON.stringify(bestParams) !== JSON.stringify(manualParams);

  // Handler for copying best to manual
  const handleCopyBestToManual = () => {
    if (!bestParams) return;
    setPendingOverride({
      title: 'Create a manual override',
      description: 'Explain why the optimized parameters should become an editable manual selection. Your draft is saved automatically.',
      confirmLabel: 'Create manual override',
      apply: async reason => {
        await persistSelection('manual', bestParams, reason);
        manualReasonRef.current = reason;
        setParameters(filePath, uuid, selectedSKU, model.id, 'manual', { parameters: { ...bestParams } });
        setSelectedMethod(filePath, uuid, selectedSKU, model.id, 'manual');
        if (onMethodSelection) onMethodSelection('manual');
        else onResetToManual();
      }
    });
  };

  // If model has no parameters, don't render anything
  const hasParameters = model.parameters && Object.keys(model.parameters).length > 0;
  if (!hasParameters) {
    return null;
  }

  // Winner/compositeScore from Zustand
  const isWinner = !!modelUI?.[localSelectedMethod as ModelMethod]?.isWinner;
  const compositeScore = modelUI?.[localSelectedMethod as ModelMethod]?.compositeScore;

  return (
    <Card className="w-full">
      <CardContent className="p-4">
        <div className="space-y-4">
          {/* Header with badges - always visible */}
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <Settings className="h-4 w-4" />
              <span className="font-medium">Parameters</span>
              {/* {isWinner && <span className="ml-2 px-2 py-1 bg-yellow-300 text-yellow-900 rounded text-xs font-bold">Winner</span>} */}
            </div>
            <div className="flex items-center gap-2">
              <ParameterBadges
                canOptimize={hasParameters}
                aiForecastModelOptimizationEnabled={aiForecastModelOptimizationEnabled}
                localSelectedMethod={localSelectedMethod}
                cacheVersion={0}
                onMethodChange={handlePreferenceChange}
                hasGridParameters={!!modelUI?.grid?.parameters}
                bestMethod={undefined}
                winnerMethod={undefined}
                isWinner={isWinner}
              />
            </div>
          </div>

          {/* Parameter sliders - always visible */}
          <ParameterSliders
            model={model}
            modelId={model.id}
            isManual={localSelectedMethod === 'manual'}
            disabled={disabled || localSelectedMethod !== 'manual'}
            getParameterValue={getParameterValue}
            onParameterChange={(parameter, values) => {
              const v = Array.isArray(values) ? values[0] : values;
              const nextParameters = {
                ...(modelUI?.[localSelectedMethod]?.parameters || {}),
                [parameter]: v
              };
              setParameters(filePath, uuid, selectedSKU, model.id, localSelectedMethod, { parameters: nextParameters });
              if (localSelectedMethod === 'manual' && !manualReasonRef.current) {
                setPendingOverride({
                  title: 'Explain this parameter override',
                  description: 'Record why this manual parameter change is needed. The edited value will be saved when you confirm.',
                  confirmLabel: 'Save parameter override',
                  apply: async reason => {
                    await persistSelection('manual', nextParameters, reason);
                    manualReasonRef.current = reason;
                  }
                });
              } else {
                persistSelection(localSelectedMethod, nextParameters)
                  .catch(error => console.error('[model-selection] Save failed:', error));
              }
              if (typeof v === 'number') {
                onParameterUpdate(parameter, v);
              }
            }}
          />

          {/* Optimization reasoning - collapsible (if needed) */}
          {/* TODO: Reimplement optimization reasoning/expansion logic in new structure if needed */}
        </div>
      </CardContent>
      <OverrideReasonDialog
        open={Boolean(pendingOverride)}
        draftKey={[
          cycleZoneId || 'workspace',
          selectedSKU,
          model.id,
          pendingOverride?.title || 'manual'
        ].join(':')}
        initialReason={manualReasonRef.current}
        title={pendingOverride?.title || 'Explain this override'}
        description={pendingOverride?.description || 'Record the reason for this manual selection.'}
        confirmLabel={pendingOverride?.confirmLabel}
        onOpenChange={open => {
          if (!open) setPendingOverride(null);
        }}
        onConfirm={async reason => {
          if (!pendingOverride) return;
          await pendingOverride.apply(reason);
        }}
      />
    </Card>
  );
};
