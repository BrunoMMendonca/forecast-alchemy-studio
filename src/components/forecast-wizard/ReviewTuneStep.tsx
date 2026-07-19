import { apiFetch } from '@/lib/apiClient';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  Filter,
  Layers3,
  PackageSearch,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useBestResultsMapping } from '@/hooks/useBestResultsMapping';
import { useSKUStore } from '@/store/skuStore';
import type { ForecastResult, ModelConfig } from '@/types/forecast';
import { ModelCard } from '@/components/ModelCard';
import { OverrideReasonDialog } from '@/components/OverrideReasonDialog';
import { ModelDiagnosticsPanel } from './ModelDiagnosticsPanel';

interface ReviewTuneStepProps {
  data: any[];
  models: ModelConfig[];
  updateModel: (modelId: string, updates: Partial<ModelConfig>) => void;
  aiForecastModelOptimizationEnabled: boolean;
  isOptimizing?: boolean;
  processedDataInfo?: any;
  datasetId?: number;
  cycleZoneId?: number;
  cycleName?: string;
  divisionName?: string;
  salesZoneName?: string;
  datasetVersion?: number | null;
  onApprove?: (forecasts: ForecastResult[]) => Promise<void> | void;
}

interface PersistedSelection {
  sku_code: string;
  selected_model_id: string;
  selected_method: string;
  selected_parameters?: Record<string, unknown>;
  selection_source?: string;
  override_reason?: string | null;
}

type ReviewLevel = 'portfolio' | 'group' | 'sku';
type ReviewFilter = 'all' | 'needs-review' | 'accepted' | 'not-eligible';

const STANDARD_FIELDS = new Set([
  'Material Code',
  'Description',
  'Date',
  'Sales',
  'sku',
  'date',
  'sales',
]);

const scoreValue = (result?: ForecastResult | null) =>
  Number.isFinite(Number(result?.compositeScore)) ? Number(result?.compositeScore) : -Infinity;

const scoreLabel = (score?: number) => {
  if (!Number.isFinite(Number(score))) return 'Not available';
  const normalized = Number(score) <= 1 ? Number(score) * 100 : Number(score);
  return `${normalized.toFixed(1)}%`;
};

const confidenceLabel = (score?: number) => {
  if (!Number.isFinite(Number(score))) return 'Unknown';
  const normalized = Number(score) <= 1 ? Number(score) * 100 : Number(score);
  if (normalized >= 80) return 'High';
  if (normalized >= 60) return 'Medium';
  return 'Low';
};

const methodLabel = (method?: string) => {
  if (!method) return 'Optimized';
  if (method === 'grid') return 'Grid optimized';
  if (method === 'ai') return 'AI optimized';
  if (method === 'random') return 'Random search';
  if (method === 'bayesian') return 'Bayesian optimized';
  if (method === 'manual') return 'Manual override';
  return method;
};

export const ReviewTuneStep: React.FC<ReviewTuneStepProps> = ({
  data,
  models,
  updateModel,
  aiForecastModelOptimizationEnabled,
  isOptimizing = false,
  processedDataInfo,
  datasetId,
  cycleZoneId,
  cycleName,
  divisionName,
  salesZoneName,
  datasetVersion,
  onApprove,
}) => {
  const { toast } = useToast();
  const selectedSKU = useSKUStore(state => state.selectedSKU);
  const setSelectedSKU = useSKUStore(state => state.setSelectedSKU);
  const [forecasts, setForecasts] = useState<ForecastResult[]>([]);
  const [selections, setSelections] = useState<Record<string, PersistedSelection>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [reviewLevel, setReviewLevel] = useState<ReviewLevel>('portfolio');
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');
  const [groupField, setGroupField] = useState('');
  const [groupValue, setGroupValue] = useState('all');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [pendingAlternative, setPendingAlternative] = useState<ForecastResult | null>(null);

  const effectiveDatasetId = datasetId || processedDataInfo?.datasetId || 0;
  const effectiveUUID = processedDataInfo?.optimizationId || processedDataInfo?.uuid || 'default';

  const loadReview = useCallback(async () => {
    if (!cycleZoneId) return;
    setIsLoading(true);
    try {
      const token = localStorage.getItem('sessionToken');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const [forecastResponse, selectionResponse] = await Promise.all([
        apiFetch(`/api/forecast/results?cycleZoneId=${cycleZoneId}`, { headers }),
        apiFetch(`/api/forecast/selections?cycleZoneId=${cycleZoneId}`, { headers }),
      ]);
      const forecastBody = await forecastResponse.json().catch(() => ({}));
      const selectionBody = await selectionResponse.json().catch(() => ({}));
      if (!forecastResponse.ok) throw new Error(forecastBody.error || 'Failed to load forecast results.');
      if (!selectionResponse.ok) throw new Error(selectionBody.error || 'Failed to load model selections.');
      setForecasts(forecastBody.forecasts || []);
      setSelections(Object.fromEntries(
        (selectionBody.selections || []).map((selection: PersistedSelection) => [
          selection.sku_code,
          selection,
        ])
      ));
    } catch (error) {
      toast({
        title: 'Review could not be loaded',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  }, [cycleZoneId, toast]);

  useEffect(() => {
    loadReview();
  }, [loadReview]);

  const skuDescriptions = useMemo(() => {
    const descriptions: Record<string, string> = {};
    data.forEach(row => {
      const sku = String(row['Material Code'] ?? row.sku ?? '').trim();
      const description = String(row.Description ?? row.description ?? '').trim();
      if (sku && description && !descriptions[sku]) descriptions[sku] = description;
    });
    return descriptions;
  }, [data]);

  const allSkus = useMemo(() => {
    const values = new Set<string>();
    data.forEach(row => {
      const sku = String(row['Material Code'] ?? row.sku ?? '').trim();
      if (sku) values.add(sku);
    });
    forecasts.forEach(result => values.add(result.sku));
    return [...values].sort();
  }, [data, forecasts]);

  const recommendations = useMemo(() => {
    const mapped: Record<string, ForecastResult> = {};
    forecasts.forEach(result => {
      if (!mapped[result.sku] || scoreValue(result) > scoreValue(mapped[result.sku])) {
        mapped[result.sku] = result;
      }
    });
    return mapped;
  }, [forecasts]);

  const hasUsableSelection = useCallback((sku: string) => {
    const selection = selections[sku];
    if (!selection) return false;
    return forecasts.some(result =>
      result.sku === sku
      && (result.modelId || result.model) === selection.selected_model_id
    );
  }, [forecasts, selections]);

  const aggregatableFields = useMemo(() => {
    const fields = new Set<string>();
    data.slice(0, 100).forEach(row => {
      Object.keys(row).forEach(key => {
        if (!STANDARD_FIELDS.has(key)) fields.add(key);
      });
    });
    return [...fields].sort();
  }, [data]);

  useEffect(() => {
    if (!groupField && aggregatableFields.length > 0) {
      setGroupField(aggregatableFields[0]);
    }
  }, [aggregatableFields, groupField]);

  const groupValues = useMemo(() => {
    if (!groupField) return [];
    return [...new Set(
      data.map(row => String(row[groupField] ?? '').trim()).filter(Boolean)
    )].sort();
  }, [data, groupField]);

  const skuGroupValues = useMemo(() => {
    const values: Record<string, string> = {};
    if (!groupField) return values;
    data.forEach(row => {
      const sku = String(row['Material Code'] ?? row.sku ?? '').trim();
      if (sku && values[sku] === undefined) values[sku] = String(row[groupField] ?? '').trim();
    });
    return values;
  }, [data, groupField]);

  const visibleSkus = useMemo(() => allSkus.filter(sku => {
    if (reviewLevel === 'group' && groupValue !== 'all' && skuGroupValues[sku] !== groupValue) {
      return false;
    }
    const hasRecommendation = Boolean(recommendations[sku]);
    const hasSelection = hasUsableSelection(sku);
    if (reviewFilter === 'needs-review') return hasRecommendation && !hasSelection;
    if (reviewFilter === 'accepted') return hasSelection;
    if (reviewFilter === 'not-eligible') return !hasRecommendation;
    return true;
  }), [
    allSkus,
    groupValue,
    recommendations,
    reviewFilter,
    reviewLevel,
    hasUsableSelection,
    skuGroupValues,
  ]);

  useEffect(() => {
    if ((!selectedSKU || !allSkus.includes(selectedSKU)) && allSkus.length > 0) {
      setSelectedSKU(allSkus[0]);
    }
  }, [allSkus, selectedSKU, setSelectedSKU]);

  const selectedResults = useMemo(
    () => forecasts
      .filter(result => result.sku === selectedSKU)
      .sort((a, b) => scoreValue(b) - scoreValue(a)),
    [forecasts, selectedSKU]
  );
  const selectedRecommendation = recommendations[selectedSKU];
  const selectedSelection = selections[selectedSKU];

  const { bestResults, refreshBestResults } = useBestResultsMapping(
    models,
    selectedSKU || '',
    updateModel,
    effectiveDatasetId,
    undefined,
    selectedSKU || '',
    effectiveDatasetId
  );

  const selectedDiagnostics = useMemo(() => {
    const modelResult = bestResults.find(result =>
      result.modelType === (selectedSelection?.selected_model_id || selectedRecommendation?.model)
    );
    if (!modelResult) return undefined;
    const selectedMethod = selectedSelection?.selected_method || selectedRecommendation?.method;
    return modelResult.methods.find(method => method.method === selectedMethod)?.bestResult?.diagnostics
      || modelResult.methods.find(method => method.bestResult?.diagnostics)?.bestResult?.diagnostics;
  }, [bestResults, selectedRecommendation, selectedSelection]);

  const persistSelection = useCallback(async (
    result: ForecastResult,
    overrideReason?: string
  ) => {
    if (!cycleZoneId) return;
    setIsSaving(true);
    try {
      const method = result.method || 'grid';
      const token = localStorage.getItem('sessionToken');
      const response = await apiFetch(
        `/api/forecast/selections/${cycleZoneId}/${encodeURIComponent(result.sku)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            selectedModelId: result.modelId || result.model,
            selectedMethod: method,
            selectedParameters: result.parameters || {},
            parameterSets: { [method]: result.parameters || {} },
            selectionSource: overrideReason ? 'user' : 'automatic',
            overrideReason: overrideReason || null,
          }),
        }
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Failed to save model selection.');
      setSelections(current => ({
        ...current,
        [result.sku]: body.selection,
      }));
    } finally {
      setIsSaving(false);
    }
  }, [cycleZoneId]);

  const acceptRecommendation = async (sku: string) => {
    const recommendation = recommendations[sku];
    if (!recommendation) return;
    try {
      await persistSelection(recommendation);
      toast({
        title: 'Recommendation accepted',
        description: `${recommendation.displayName || recommendation.model} is selected for ${sku}.`,
      });
    } catch (error) {
      toast({
        title: 'Selection could not be saved',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      });
    }
  };

  const acceptAllRecommendations = async () => {
    const pending = allSkus
      .filter(sku => recommendations[sku] && !hasUsableSelection(sku))
      .map(sku => recommendations[sku]);
    if (pending.length === 0) return;
    setIsSaving(true);
    try {
      for (const recommendation of pending) {
        await persistSelection(recommendation);
      }
      toast({
        title: 'Recommendations accepted',
        description: `${pending.length} SKU recommendation${pending.length === 1 ? '' : 's'} accepted.`,
      });
    } catch (error) {
      toast({
        title: 'Some selections could not be saved',
        description: error instanceof Error ? error.message : 'Refresh and try again.',
        variant: 'destructive',
      });
      await loadReview();
    } finally {
      setIsSaving(false);
    }
  };

  const eligibleSkus = allSkus.filter(sku => recommendations[sku]);
  const acceptedCount = eligibleSkus.filter(hasUsableSelection).length;
  const needsReviewCount = eligibleSkus.length - acceptedCount;
  const notEligibleCount = allSkus.length - eligibleSkus.length;
  const reviewComplete = eligibleSkus.length > 0 && needsReviewCount === 0;

  const proceedToFinalize = async () => {
    if (!reviewComplete) return;
    const selectedForecasts = eligibleSkus.flatMap(sku => {
      const selection = selections[sku];
      const selected = forecasts.find(result =>
        result.sku === sku
        && (result.modelId || result.model) === selection.selected_model_id
        && (!selection.selected_method || !result.method || result.method === selection.selected_method)
      ) || forecasts.find(result =>
        result.sku === sku && (result.modelId || result.model) === selection.selected_model_id
      );
      return selected ? [selected] : [];
    });
    await onApprove?.(selectedForecasts);
  };

  const selectedModelConfig = models.find(model =>
    model.id === (selectedSelection?.selected_model_id || selectedRecommendation?.model)
  );

  if (!cycleZoneId) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-slate-500">
          Select a cycle and sales-zone workspace before reviewing forecasts.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6" data-testid="forecast-review-workspace">
      <Card className="border-blue-200 bg-blue-50/40">
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <PackageSearch className="h-5 w-5 text-blue-700" />
                Forecast decision workspace
              </CardTitle>
              <CardDescription>
                Review system recommendations, resolve exceptions, and approve the models used for finalization.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={loadReview} disabled={isLoading}>
              <RefreshCw className={`mr-2 h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-md border bg-white p-3">
              <p className="text-xs text-slate-500">Forecast cycle</p>
              <p className="font-medium">{cycleName || 'Current cycle'}</p>
            </div>
            <div className="rounded-md border bg-white p-3">
              <p className="text-xs text-slate-500">Division</p>
              <p className="font-medium">{divisionName || 'Current division'}</p>
            </div>
            <div className="rounded-md border bg-white p-3">
              <p className="text-xs text-slate-500">Sales zone</p>
              <p className="font-medium">{salesZoneName || 'Current sales zone'}</p>
            </div>
            <div className="rounded-md border bg-white p-3">
              <p className="text-xs text-slate-500">Dataset version</p>
              <p className="font-medium">v{datasetVersion || processedDataInfo?.versionNumber || '?'}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card><CardContent className="p-4"><p className="text-sm text-slate-500">Forecastable SKUs</p><p className="text-2xl font-semibold">{eligibleSkus.length}</p></CardContent></Card>
        <Card className="border-emerald-200"><CardContent className="p-4"><p className="text-sm text-emerald-700">Accepted</p><p className="text-2xl font-semibold text-emerald-700">{acceptedCount}</p></CardContent></Card>
        <Card className={needsReviewCount ? 'border-amber-300' : ''}><CardContent className="p-4"><p className="text-sm text-amber-700">Needs review</p><p className="text-2xl font-semibold text-amber-700">{needsReviewCount}</p></CardContent></Card>
        <Card className={notEligibleCount ? 'border-slate-300' : ''}><CardContent className="p-4"><p className="text-sm text-slate-500">No forecast result</p><p className="text-2xl font-semibold">{notEligibleCount}</p></CardContent></Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle>Review scope</CardTitle>
              <CardDescription>Start with the portfolio, narrow by a product attribute, or inspect one SKU.</CardDescription>
            </div>
            <Button
              onClick={acceptAllRecommendations}
              disabled={isSaving || needsReviewCount === 0}
            >
              <Sparkles className="mr-2 h-4 w-4" />
              Accept all recommendations
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {([
              ['portfolio', 'Portfolio'],
              ['group', 'Attribute group'],
              ['sku', 'SKU detail'],
            ] as Array<[ReviewLevel, string]>).map(([value, label]) => (
              <Button
                key={value}
                variant={reviewLevel === value ? 'default' : 'outline'}
                onClick={() => setReviewLevel(value)}
              >
                {value === 'group' && <Layers3 className="mr-2 h-4 w-4" />}
                {label}
              </Button>
            ))}
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {reviewLevel === 'group' && (
              <>
                <Select value={groupField} onValueChange={value => {
                  setGroupField(value);
                  setGroupValue('all');
                }}>
                  <SelectTrigger><SelectValue placeholder="Choose attribute" /></SelectTrigger>
                  <SelectContent>
                    {aggregatableFields.map(field => <SelectItem key={field} value={field}>{field}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={groupValue} onValueChange={setGroupValue}>
                  <SelectTrigger><SelectValue placeholder="Choose value" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All values</SelectItem>
                    {groupValues.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}
                  </SelectContent>
                </Select>
              </>
            )}
            <Select value={reviewFilter} onValueChange={value => setReviewFilter(value as ReviewFilter)}>
              <SelectTrigger>
                <Filter className="mr-2 h-4 w-4" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="needs-review">Needs review</SelectItem>
                <SelectItem value="accepted">Accepted</SelectItem>
                <SelectItem value="not-eligible">No forecast result</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {reviewLevel !== 'sku' && (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left">
                  <tr>
                    <th className="px-3 py-2">SKU</th>
                    {reviewLevel === 'group' && <th className="px-3 py-2">{groupField || 'Group'}</th>}
                    <th className="px-3 py-2">System recommendation</th>
                    <th className="px-3 py-2">Score</th>
                    <th className="px-3 py-2">Confidence</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSkus.map(sku => {
                    const recommendation = recommendations[sku];
                    const selection = selections[sku];
                    const selectionIsUsable = hasUsableSelection(sku);
                    return (
                      <tr key={sku} className="border-t hover:bg-slate-50">
                        <td className="px-3 py-3">
                          <button
                            className="text-left font-medium text-blue-700 hover:underline"
                            onClick={() => {
                              setSelectedSKU(sku);
                              setReviewLevel('sku');
                            }}
                          >
                            {sku}
                          </button>
                          {skuDescriptions[sku] && <p className="text-xs text-slate-500">{skuDescriptions[sku]}</p>}
                        </td>
                        {reviewLevel === 'group' && <td className="px-3 py-3">{skuGroupValues[sku] || '—'}</td>}
                        <td className="px-3 py-3">
                          {recommendation
                            ? <>
                                <p className="font-medium">{recommendation.displayName || recommendation.model}</p>
                                <p className="text-xs text-slate-500">{methodLabel(recommendation.method)}</p>
                              </>
                            : 'No eligible result'}
                        </td>
                        <td className="px-3 py-3">{scoreLabel(recommendation?.compositeScore)}</td>
                        <td className="px-3 py-3">{confidenceLabel(recommendation?.compositeScore)}</td>
                        <td className="px-3 py-3">
                          {selectionIsUsable
                            ? <Badge className="bg-emerald-600">Accepted</Badge>
                            : recommendation
                              ? <Badge variant="outline" className="border-amber-300 text-amber-800">Needs review</Badge>
                              : <Badge variant="secondary">Not eligible</Badge>}
                        </td>
                        <td className="px-3 py-3 text-right">
                          {recommendation && !selectionIsUsable && (
                            <Button size="sm" variant="outline" onClick={() => acceptRecommendation(sku)}>
                              <Check className="mr-1 h-4 w-4" />
                              Accept
                            </Button>
                          )}
                          {selectionIsUsable && (
                            <Button size="sm" variant="ghost" onClick={() => {
                              setSelectedSKU(sku);
                              setReviewLevel('sku');
                            }}>
                              Inspect
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {reviewLevel === 'sku' && selectedSKU && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">SKU review</p>
                  <h3 className="text-lg font-semibold">{selectedSKU}</h3>
                  {skuDescriptions[selectedSKU] && <p className="text-sm text-slate-500">{skuDescriptions[selectedSKU]}</p>}
                </div>
                <Select value={selectedSKU} onValueChange={setSelectedSKU}>
                  <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {allSkus.map(sku => (
                      <SelectItem key={sku} value={sku}>
                        {skuDescriptions[sku] ? `${sku} — ${skuDescriptions[sku]}` : sku}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {selectedRecommendation ? (
                <Card className="border-blue-300">
                  <CardHeader>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <Badge className="mb-2 bg-blue-600">Recommended</Badge>
                        <CardTitle>{selectedRecommendation.displayName || selectedRecommendation.model}</CardTitle>
                        <CardDescription>{methodLabel(selectedRecommendation.method)}</CardDescription>
                      </div>
                      <div className="text-right">
                        <p className="text-sm text-slate-500">Composite score</p>
                        <p className="text-2xl font-semibold">{scoreLabel(selectedRecommendation.compositeScore)}</p>
                        <p className="text-sm text-slate-500">{confidenceLabel(selectedRecommendation.compositeScore)} confidence</p>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center gap-3">
                    {selectedSelection?.selected_model_id === (selectedRecommendation.modelId || selectedRecommendation.model)
                      ? <Badge className="bg-emerald-600"><CheckCircle2 className="mr-1 h-3 w-3" />Accepted recommendation</Badge>
                      : <Button onClick={() => acceptRecommendation(selectedSKU)} disabled={isSaving}>
                          Accept recommendation
                        </Button>}
                    <Button variant="outline" onClick={() => setShowAdvanced(value => !value)}>
                      Advanced parameters
                      <ChevronDown className={`ml-2 h-4 w-4 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
                    </Button>
                  </CardContent>
                </Card>
              ) : (
                <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <p className="font-medium">No forecast result is available</p>
                    <p className="text-sm">Check the optimization queue for model eligibility explanations.</p>
                  </div>
                </div>
              )}

              {selectedResults.length > 1 && (
                <Card>
                  <CardHeader>
                    <CardTitle>Ranked alternatives</CardTitle>
                    <CardDescription>Choose an alternative only when business context outweighs the measured recommendation.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {selectedResults.slice(1).map((result, index) => {
                      const isSelected = selectedSelection?.selected_model_id === (result.modelId || result.model);
                      return (
                        <div key={`${result.model}-${result.method || index}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                          <div>
                            <p className="font-medium">#{index + 2} {result.displayName || result.model}</p>
                            <p className="text-sm text-slate-500">{methodLabel(result.method)} · {scoreLabel(result.compositeScore)}</p>
                          </div>
                          {isSelected
                            ? <Badge className="bg-emerald-600">Selected override</Badge>
                            : <Button variant="outline" size="sm" onClick={() => setPendingAlternative(result)}>
                                Choose alternative
                              </Button>}
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>
              )}

              {showAdvanced && selectedModelConfig && (
                <Card>
                  <CardHeader>
                    <CardTitle>Advanced parameter override</CardTitle>
                    <CardDescription>
                      Optimized parameters remain read-only. Choosing Manual creates an explicit, reasoned override.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ModelCard
                      model={selectedModelConfig}
                      selectedSKU={selectedSKU}
                      filePath={`dataset_${effectiveDatasetId}`}
                      uuid={effectiveUUID}
                      cycleZoneId={cycleZoneId}
                      data={data}
                      onToggle={() => undefined}
                      onUpdateParameter={(modelId, parameter, value) => {
                        const model = models.find(item => item.id === modelId);
                        if (model) updateModel(modelId, {
                          parameters: { ...model.parameters, [parameter]: value },
                        });
                      }}
                      onResetToManual={() => undefined}
                      onMethodSelection={() => {
                        window.setTimeout(loadReview, 250);
                      }}
                      aiForecastModelOptimizationEnabled={aiForecastModelOptimizationEnabled}
                      disableToggle
                      disableReason="Model availability is configured before optimization."
                      isOptimizing={isOptimizing}
                    />
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <BarChart3 className="h-5 w-5 text-blue-600" />
                    Recommendation diagnostics
                  </CardTitle>
                  <CardDescription>Residuals, bias, interval coverage, backtest folds, and baseline comparison.</CardDescription>
                </CardHeader>
                <CardContent>
                  <ModelDiagnosticsPanel diagnostics={selectedDiagnostics} />
                </CardContent>
              </Card>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className={reviewComplete ? 'border-emerald-300 bg-emerald-50/40' : 'border-amber-200'}>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <p className="font-medium">
              {reviewComplete ? 'Review complete' : `${needsReviewCount} forecastable SKU${needsReviewCount === 1 ? '' : 's'} still need a decision`}
            </p>
            <p className="text-sm text-slate-500">
              {acceptedCount} of {eligibleSkus.length} recommendations or overrides accepted.
              {notEligibleCount > 0 && ` ${notEligibleCount} SKU${notEligibleCount === 1 ? '' : 's'} have no forecast result.`}
            </p>
          </div>
          <Button onClick={proceedToFinalize} disabled={!reviewComplete || isSaving}>
            Approve selections and continue
          </Button>
        </CardContent>
      </Card>

      <OverrideReasonDialog
        open={Boolean(pendingAlternative)}
        draftKey={`${cycleZoneId}:${selectedSKU}:alternative-model`}
        title="Choose an alternative model"
        description="Explain why business context outweighs the system recommendation. The reason is saved in the model-selection audit trail."
        confirmLabel="Use alternative"
        onOpenChange={open => {
          if (!open) setPendingAlternative(null);
        }}
        onConfirm={async reason => {
          if (!pendingAlternative) return;
          try {
            await persistSelection(pendingAlternative, reason);
            setPendingAlternative(null);
            toast({
              title: 'Alternative selected',
              description: `${pendingAlternative.displayName || pendingAlternative.model} is selected for ${pendingAlternative.sku}.`,
            });
          } catch (error) {
            toast({
              title: 'Alternative could not be saved',
              description: error instanceof Error ? error.message : 'Please try again.',
              variant: 'destructive',
            });
            throw error;
          }
        }}
      />
    </div>
  );
};
