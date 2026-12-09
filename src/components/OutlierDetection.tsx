import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { NormalizedSalesData } from '@/types/forecast';
import type {
  CleaningDecision,
  CleaningDecisionType,
  CleaningDecisionUpdate,
  CleaningWorkflowState,
} from '@/types/cleaning';
import { CleaningWorkbench } from '@/components/CleaningWorkbench';
import { CleaningSaveState } from '@/components/CleaningInspector';
import { OutlierDataPoint } from '@/components/OutlierDataTable';
import { OutlierControls } from '@/components/OutlierControls';
import { OutlierExportImport } from '@/components/OutlierExportImport';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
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
import { useCycleZoneCleaning } from '@/hooks/useCycleZoneCleaning';
import { useToast } from '@/hooks/use-toast';
import { apiJson } from '@/lib/apiClient';
import { useSKUStore } from '@/store/skuStore';

interface OutlierDetectionProps {
  data: NormalizedSalesData[];
  cleanedData: NormalizedSalesData[];
  onDataCleaning: (cleanedData: NormalizedSalesData[], changedSKUs?: string[], datasetId?: number) => void;
  onImportDataCleaning?: (importedSKUs: string[], datasetId?: number, data?: NormalizedSalesData[]) => void;
  queueSize?: number;
  onFileNameChange?: (fileName: string) => void;
  canonicalDatasetId?: number;
  cycleId?: number;
  salesZoneId?: number;
  onCleaningStateChange?: (state: CleaningWorkflowState) => void;
}

interface UndoableDecision {
  skuCode: string;
  date: string;
  decision: CleaningDecisionType;
  acceptedValue: number | null;
  note: string;
}

interface FullCleaningResponse {
  success: true;
  cleaning: {
    decisions: CleaningDecision[];
  };
}

const dateKey = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : date.toISOString().slice(0, 10);
};

const csvCell = (value: unknown) => (
  `"${String(value ?? '').replaceAll('"', '""')}"`
);

const resolvedValue = (decision: CleaningDecision) => {
  if (decision.decision === 'exclude') {
    return decision.suggestedValue ?? decision.expectedValue ?? decision.originalValue;
  }
  return decision.acceptedValue ?? decision.originalValue;
};

export const OutlierDetection: React.FC<OutlierDetectionProps> = ({
  data,
  onDataCleaning,
  canonicalDatasetId,
  cycleId,
  salesZoneId,
  onCleaningStateChange,
}) => {
  const { toast } = useToast();
  const selectedSKU = useSKUStore(state => state.selectedSKU);
  const setSelectedSKU = useSKUStore(state => state.setSelectedSKU);
  const [threshold, setThreshold] = useState<number[]>([3.5]);
  const [highlightedDate, setHighlightedDate] = useState<string>();
  const [showModal, setShowModal] = useState(false);
  const [showBatchConfirmation, setShowBatchConfirmation] = useState(false);
  const [draftValue, setDraftValue] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [draftDirty, setDraftDirty] = useState(false);
  const [saveState, setSaveState] = useState<CleaningSaveState>('idle');
  const [saveError, setSaveError] = useState<string>();
  const [lastDecision, setLastDecision] = useState<UndoableDecision | null>(null);
  const draftPointRef = useRef('');
  const autoSelectedRevisionRef = useRef<number>();
  const selectionContextRef = useRef('');
  const onDataCleaningRef = useRef(onDataCleaning);

  useEffect(() => {
    onDataCleaningRef.current = onDataCleaning;
  }, [onDataCleaning]);

  const baseSkus = useMemo(
    () => Array.from(new Set(data.map(row => String(row['Material Code'])))).filter(Boolean).sort(),
    [data],
  );

  const descriptions = useMemo(() => {
    const result: Record<string, string> = {};
    for (const row of data) {
      const sku = String(row['Material Code']);
      if (row.Description && !result[sku]) result[sku] = String(row.Description);
    }
    return result;
  }, [data]);

  useEffect(() => {
    if (baseSkus.length > 0 && (!selectedSKU || !baseSkus.includes(selectedSKU))) {
      setSelectedSKU(baseSkus[0]);
    }
  }, [baseSkus, selectedSKU, setSelectedSKU]);

  const {
    cleaning,
    isLoading,
    isAnalyzing,
    isSaving,
    error,
    reload,
    analyze,
    saveDecisions,
  } = useCycleZoneCleaning({
    cycleId,
    salesZoneId,
    skuCode: selectedSKU || undefined,
  });

  const orderedSkus = useMemo(() => {
    const counts = new Map((cleaning?.skuCounts || []).map(item => [item.skuCode, item.unresolved]));
    return [...baseSkus].sort((left, right) => (
      (counts.get(right) || 0) - (counts.get(left) || 0) || left.localeCompare(right)
    ));
  }, [baseSkus, cleaning?.skuCounts]);

  useEffect(() => {
    const revisionId = cleaning?.revision?.id;
    if (!revisionId || autoSelectedRevisionRef.current === revisionId || !cleaning.counts.unresolved) return;
    autoSelectedRevisionRef.current = revisionId;
    const firstUnresolved = orderedSkus.find(sku => (
      cleaning.skuCounts.find(item => item.skuCode === sku)?.unresolved
    ));
    const selectedUnresolved = cleaning.skuCounts.find(item => item.skuCode === selectedSKU)?.unresolved || 0;
    if (firstUnresolved && selectedUnresolved === 0) setSelectedSKU(firstUnresolved);
  }, [cleaning, orderedSkus, selectedSKU, setSelectedSKU]);

  useEffect(() => {
    const configuredThreshold = Number(cleaning?.revision?.analysisConfig?.threshold);
    if (Number.isFinite(configuredThreshold)) setThreshold([configuredThreshold]);
  }, [cleaning?.revision?.id, cleaning?.revision?.analysisConfig]);

  useEffect(() => {
    const decisions = cleaning?.appliedDecisions || [];
    if (!cleaning?.revision) return;
    const byPoint = new Map(
      decisions.map(decision => [`${decision.skuCode}\u0000${decision.date}`, decision])
    );
    const acceptedData = data.map(row => {
      const sku = String(row['Material Code']);
      const decision = byPoint.get(`${sku}\u0000${dateKey(row.Date)}`);
      if (!decision) return row;
      return {
        ...row,
        Sales: resolvedValue(decision),
        note: decision.note || undefined,
        cleaningDecision: decision.decision,
        excludedObservation: decision.decision === 'exclude',
      };
    });
    const changedSkus = Array.from(new Set(decisions.map(decision => decision.skuCode)));
    // Rows with a cleaning decision also carry a boolean flag, which the shared row type cannot express.
    onDataCleaningRef.current(acceptedData as NormalizedSalesData[], changedSkus, canonicalDatasetId);
  }, [canonicalDatasetId, cleaning?.appliedDecisions, cleaning?.revision, data]);

  useEffect(() => {
    onCleaningStateChange?.({
      revisionId: cleaning?.revision?.id || null,
      revisionStatus: cleaning?.revision?.status || null,
      unresolved: cleaning?.counts.unresolved || 0,
      exceptions: cleaning?.counts.exceptions || 0,
      isLoading,
      isAnalyzing,
      isSaving,
      error,
      canApprove: Boolean(
        cleaning?.revision?.status === 'draft'
        && cleaning.counts.unresolved === 0
        && !isLoading
        && !isAnalyzing
        && !isSaving
        && !error
      ),
    });
  }, [cleaning, error, isAnalyzing, isLoading, isSaving, onCleaningStateChange]);

  const decisionByDate = useMemo(
    () => new Map((cleaning?.decisions || []).map(decision => [decision.date, decision])),
    [cleaning?.decisions],
  );

  const outlierData = useMemo((): OutlierDataPoint[] => {
    if (!selectedSKU) return [];
    return data
      .filter(row => String(row['Material Code']) === selectedSKU)
      .sort((left, right) => dateKey(left.Date).localeCompare(dateKey(right.Date)))
      .map((row, index) => {
        const date = dateKey(row.Date);
        const intelligence = decisionByDate.get(date);
        const originalSales = Number(intelligence?.originalValue ?? row.Sales);
        const acceptedValue = intelligence?.acceptedValue ?? (
          intelligence?.decision === 'keep_observed' ? originalSales : null
        );
        return {
          ...row,
          Date: date,
          Sales: intelligence ? resolvedValue(intelligence) : originalSales,
          isOutlier: Boolean(intelligence?.isException),
          reviewRequired: Boolean(intelligence?.reviewRequired),
          decision: intelligence?.decision || 'keep_observed',
          score: intelligence?.score ?? null,
          confidence: intelligence?.confidence ?? null,
          index,
          key: `${selectedSKU}_${date}`,
          originalSales,
          expectedValue: intelligence?.expectedValue ?? null,
          lowerBound: intelligence?.lowerBound ?? null,
          upperBound: intelligence?.upperBound ?? null,
          suggestedValue: intelligence?.suggestedValue ?? null,
          acceptedValue,
          reasonCode: intelligence?.reasonCode,
          explanation: intelligence?.explanation,
          note: intelligence?.note || undefined,
          updatedAt: intelligence?.updatedAt,
        };
      });
  }, [data, decisionByDate, selectedSKU]);

  const unresolvedExceptions = useMemo(
    () => outlierData.filter(point => (
      point.isOutlier && (point.decision === 'unresolved' || point.reviewRequired)
    )),
    [outlierData],
  );
  const detectedCount = useMemo(
    () => outlierData.filter(point => point.isOutlier).length,
    [outlierData],
  );
  const modifiedCount = useMemo(
    () => outlierData.filter(point => (
      point.decision === 'exclude'
      || (
        ['accept_suggestion', 'custom'].includes(point.decision)
        && point.acceptedValue !== null
        && Number(point.acceptedValue) !== Number(point.originalSales)
      )
    )).length,
    [outlierData],
  );

  const selectedDataPoint = useMemo(
    () => outlierData.find(point => point.Date === highlightedDate),
    [highlightedDate, outlierData],
  );

  useEffect(() => {
    if (outlierData.length === 0) {
      setHighlightedDate(undefined);
      return;
    }
    const selectionContext = `${selectedSKU}:${cleaning?.revision?.id || ''}`;
    if (cleaning?.revision && selectionContextRef.current !== selectionContext) {
      selectionContextRef.current = selectionContext;
      setHighlightedDate((unresolvedExceptions[0] || outlierData[0]).Date);
      return;
    }
    if (!highlightedDate || !outlierData.some(point => point.Date === highlightedDate)) {
      setHighlightedDate((unresolvedExceptions[0] || outlierData[0]).Date);
    }
  }, [cleaning?.revision, highlightedDate, outlierData, selectedSKU, unresolvedExceptions]);

  const selectedPointKey = selectedDataPoint?.key;
  const cleaningRevisionId = cleaning?.revision?.id;
  useEffect(() => {
    setSaveState('idle');
    setSaveError(undefined);
  }, [cleaningRevisionId, selectedPointKey]);

  useEffect(() => {
    if (!selectedDataPoint) return;
    const pointRevision = `${cleaningRevisionId}:${selectedDataPoint.key}:${selectedDataPoint.updatedAt || ''}:${selectedDataPoint.decision}`;
    if (draftPointRef.current === pointRevision) return;
    draftPointRef.current = pointRevision;
    setDraftValue(String(selectedDataPoint.acceptedValue ?? selectedDataPoint.originalSales));
    setDraftNote(String(selectedDataPoint.note || ''));
    setDraftDirty(false);
  }, [cleaningRevisionId, selectedDataPoint]);

  const chartData = useMemo(() => outlierData.map(point => ({
    date: point.Date,
    originalSales: point.originalSales,
    acceptedSales: Number(point.Sales),
    expectedSales: point.expectedValue,
    suggestedSales: point.isOutlier ? point.suggestedValue : null,
    toleranceRange: point.lowerBound !== null && point.upperBound !== null
      ? [point.lowerBound, point.upperBound] as [number, number]
      : null,
    outlier: point.isOutlier && (
      point.decision === 'unresolved' || point.reviewRequired
    ) ? point.originalSales : null,
    score: point.score,
    note: point.note,
  })), [outlierData]);

  const currentExceptionPosition = unresolvedExceptions.findIndex(
    point => point.Date === highlightedDate
  ) + 1;

  const selectAdjacentException = useCallback((direction: 'previous' | 'next') => {
    if (unresolvedExceptions.length === 0) return;
    const current = unresolvedExceptions.findIndex(point => point.Date === highlightedDate);
    const nextIndex = direction === 'next'
      ? (current + 1 + unresolvedExceptions.length) % unresolvedExceptions.length
      : (current - 1 + unresolvedExceptions.length) % unresolvedExceptions.length;
    setHighlightedDate(unresolvedExceptions[nextIndex].Date);
  }, [highlightedDate, unresolvedExceptions]);

  const updateForDecision = useCallback((
    point: OutlierDataPoint,
    decision: CleaningDecisionType,
    acceptedValue?: number | null,
    note = draftNote,
  ): CleaningDecisionUpdate => ({
    skuCode: String(point['Material Code']),
    date: point.Date,
    decision,
    ...(decision === 'custom' ? { acceptedValue } : {}),
    note,
    expectedUpdatedAt: point.updatedAt,
  }), [draftNote]);

  const saveDecision = useCallback(async (
    decision: CleaningDecisionType,
    { trackUndo = true, autoAdvance = true }: { trackUndo?: boolean; autoAdvance?: boolean } = {},
  ) => {
    if (!selectedDataPoint) return false;
    if (['keep_observed', 'custom', 'exclude'].includes(decision) && !draftNote.trim()) {
      setSaveState('error');
      setSaveError('Add a decision reason before resolving this exception.');
      return false;
    }
    const customValue = Number(draftValue);
    if (decision === 'custom' && (draftValue.trim() === '' || !Number.isFinite(customValue))) {
      setSaveState('error');
      setSaveError('Enter a valid custom value.');
      return false;
    }

    const previous: UndoableDecision = {
      skuCode: String(selectedDataPoint['Material Code']),
      date: selectedDataPoint.Date,
      decision: selectedDataPoint.decision,
      acceptedValue: selectedDataPoint.acceptedValue,
      note: String(selectedDataPoint.note || ''),
    };
    const nextException = unresolvedExceptions.length > 1
      ? unresolvedExceptions[
        (unresolvedExceptions.findIndex(point => point.Date === selectedDataPoint.Date) + 1)
        % unresolvedExceptions.length
      ]
      : undefined;

    setSaveState('saving');
    setSaveError(undefined);
    const saved = await saveDecisions([
      updateForDecision(
        selectedDataPoint,
        decision,
        decision === 'custom' ? customValue : undefined,
      ),
    ]);
    if (!saved) {
      setSaveState('error');
      setSaveError('The latest decision was reloaded. Review it and try again.');
      return false;
    }
    if (trackUndo) setLastDecision(previous);
    setDraftDirty(false);
    setSaveState('saved');
    if (autoAdvance && nextException && nextException.Date !== selectedDataPoint.Date) {
      setHighlightedDate(nextException.Date);
    }
    return true;
  }, [
    draftNote,
    draftValue,
    saveDecisions,
    selectedDataPoint,
    unresolvedExceptions,
    updateForDecision,
  ]);

  useEffect(() => {
    if (!draftDirty || !selectedDataPoint || selectedDataPoint.decision === 'unresolved') return;
    const timeout = window.setTimeout(() => {
      void saveDecision(selectedDataPoint.decision, { autoAdvance: false });
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [draftDirty, saveDecision, selectedDataPoint]);

  const handleUndo = async () => {
    if (!lastDecision || !selectedDataPoint) return;
    const point = outlierData.find(item => (
      String(item['Material Code']) === lastDecision.skuCode && item.Date === lastDecision.date
    ));
    if (!point) return;
    setHighlightedDate(point.Date);
    setSaveState('saving');
    const saved = await saveDecisions([{
      skuCode: lastDecision.skuCode,
      date: lastDecision.date,
      decision: lastDecision.decision,
      acceptedValue: lastDecision.acceptedValue,
      note: lastDecision.note,
      expectedUpdatedAt: point.updatedAt,
    }]);
    setSaveState(saved ? 'saved' : 'error');
    if (saved) setLastDecision(null);
  };

  const batchCandidates = useMemo(
    () => unresolvedExceptions.filter(point => point.suggestedValue !== null),
    [unresolvedExceptions],
  );

  const handleBatchAccept = async () => {
    setShowBatchConfirmation(false);
    if (batchCandidates.length === 0) return;
    setSaveState('saving');
    const saved = await saveDecisions(batchCandidates.map(point => (
      updateForDecision(point, 'accept_suggestion', undefined, '')
    )));
    setSaveState(saved ? 'saved' : 'error');
    if (!saved) setSaveError('Some decisions changed while you were reviewing them. The latest revision was reloaded.');
  };

  const handleExport = async () => {
    if (!cycleId || !salesZoneId || !cleaning?.revision) return;
    try {
      const response = await apiJson<FullCleaningResponse>(
        `/api/sop-cycles/${cycleId}/zones/${salesZoneId}/cleaning`
      );
      const header = [
        'SKU', 'Date', 'Observed', 'Expected', 'Lower bound', 'Upper bound',
        'Suggested', 'Accepted', 'Decision', 'Reason code', 'Explanation',
        'Decision note', 'Method', 'Method version', 'Updated at',
      ];
      const rows = response.cleaning.decisions.map(decision => [
        decision.skuCode,
        decision.date,
        decision.originalValue,
        decision.expectedValue,
        decision.lowerBound,
        decision.upperBound,
        decision.suggestedValue,
        decision.acceptedValue,
        decision.decision,
        decision.reasonCode,
        decision.explanation,
        decision.note,
        decision.method,
        decision.methodVersion,
        decision.updatedAt,
      ]);
      const csv = [header, ...rows].map(row => row.map(csvCell).join(',')).join('\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `cleaning-decisions-cycle-${cycleId}-zone-${salesZoneId}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (exportError) {
      toast({
        title: 'Export failed',
        description: exportError instanceof Error ? exportError.message : 'Could not export cleaning decisions.',
        variant: 'destructive',
      });
    }
  };

  if (data.length === 0) {
    return <div className="py-8 text-center text-slate-500">No data is available for cleaning.</div>;
  }

  if (!cycleId || !salesZoneId) {
    return (
      <div className="enterprise-surface flex min-h-64 items-center justify-center p-6 text-center">
        <div>
          <AlertCircle className="mx-auto h-6 w-6 text-amber-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">Choose a cycle and sales-zone workspace</p>
          <p className="mt-1 text-xs text-slate-500">Cleaning decisions must belong to a specific cycle-zone input.</p>
        </div>
      </div>
    );
  }

  if ((isLoading || isAnalyzing) && !cleaning?.revision) {
    return (
      <div className="enterprise-surface flex min-h-64 items-center justify-center p-6 text-center">
        <div>
          <Loader2 className="mx-auto h-7 w-7 animate-spin text-blue-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {isAnalyzing ? 'Analyzing demand patterns…' : 'Loading cleaning intelligence…'}
          </p>
          <p className="mt-1 text-xs text-slate-500">No correction is applied without a user decision.</p>
        </div>
      </div>
    );
  }

  if (error && !cleaning?.revision) {
    return (
      <div className="enterprise-surface flex min-h-64 items-center justify-center p-6 text-center">
        <div>
          <AlertCircle className="mx-auto h-7 w-7 text-red-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">Cleaning intelligence could not be loaded</p>
          <p className="mt-1 max-w-lg text-xs text-slate-500">{error}</p>
          <Button className="mt-4" size="sm" variant="outline" onClick={() => void reload()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Retry
          </Button>
        </div>
      </div>
    );
  }

  const workbench = (
    <CleaningWorkbench
      selectedSKU={selectedSKU}
      description={descriptions[selectedSKU]}
      chartData={chartData}
      periodData={outlierData}
      selectedDataPoint={selectedDataPoint}
      highlightedDate={highlightedDate}
      draftValue={draftValue}
      draftNote={draftNote}
      saveState={isSaving ? 'saving' : saveState}
      saveError={saveError || error}
      exceptionPosition={currentExceptionPosition}
      exceptionCount={unresolvedExceptions.length}
      detectedCount={detectedCount}
      modifiedCount={modifiedCount}
      canUndo={Boolean(lastDecision && lastDecision.skuCode === selectedSKU)}
      canBatchAccept={batchCandidates.length > 0}
      disabled={isSaving || isAnalyzing}
      onSelectDate={setHighlightedDate}
      onValueChange={value => {
        setDraftValue(value);
        setDraftDirty(true);
        setSaveState('idle');
      }}
      onNoteChange={note => {
        setDraftNote(note);
        setDraftDirty(true);
        setSaveState('idle');
      }}
      onDecision={decision => void saveDecision(decision)}
      onBatchAccept={() => setShowBatchConfirmation(true)}
      onPreviousException={() => selectAdjacentException('previous')}
      onNextException={() => selectAdjacentException('next')}
      onUndo={() => void handleUndo()}
      onExpand={showModal ? undefined : () => setShowModal(true)}
      expanded={showModal}
    />
  );

  return (
    <div className="space-y-4">
      <OutlierExportImport
        onExport={() => void handleExport()}
        isExportDisabled={!cleaning?.revision}
      />

      <OutlierControls
        skus={orderedSkus}
        threshold={threshold}
        onThresholdChange={setThreshold}
        onThresholdCommit={value => void analyze(value[0])}
        onAnalyze={() => void analyze(threshold[0])}
        isAnalyzing={isAnalyzing}
        skuCounts={cleaning?.skuCounts}
        descriptions={descriptions}
      />

      {error && cleaning?.revision && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
          <span className="inline-flex items-center gap-2"><AlertCircle className="h-4 w-4" /> {error}</span>
          <Button size="sm" variant="outline" onClick={() => void reload()}>Reload latest</Button>
        </div>
      )}

      {cleaning?.revision?.inheritedFromRevisionId && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
          These decisions were inherited as a reviewable draft from the same dataset version. Confirm every flagged exception before approval.
        </div>
      )}

      {chartData.length > 0 ? (!showModal && workbench) : (
        <div className="enterprise-surface flex min-h-64 items-center justify-center p-6 text-center text-sm text-slate-500">
          No analyzed history is available for the selected product.
        </div>
      )}

      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent fullscreen className="overflow-hidden">
          <DialogHeader className="sr-only">
            <DialogTitle>Cleaning workbench for {selectedSKU}</DialogTitle>
          </DialogHeader>
          {showModal && workbench}
        </DialogContent>
      </Dialog>

      <AlertDialog open={showBatchConfirmation} onOpenChange={setShowBatchConfirmation}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Accept {batchCandidates.length} suggestions for {selectedSKU}?</AlertDialogTitle>
            <AlertDialogDescription>
              Each suggestion remains an individual auditable decision. Periods without a valid suggestion will stay unresolved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Review individually</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleBatchAccept()}>Accept suggestions</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
