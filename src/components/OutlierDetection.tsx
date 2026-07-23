import { apiFetch } from '@/lib/apiClient';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NormalizedSalesData } from '@/types/forecast';
import { exportCleaningData, parseCleaningCSV, applyImportChanges, createCleaningMetadata, generateOperationId, CleaningOperation } from '@/utils/csvUtils';
import { ImportPreviewDialog } from '@/components/ImportPreviewDialog';
import { OutlierControls } from '@/components/OutlierControls';
import { OutlierExportImport } from '@/components/OutlierExportImport';
import { CleaningWorkbench } from '@/components/CleaningWorkbench';
import { CleaningSaveState } from '@/components/CleaningInspector';
import { OutlierDataPoint } from '@/components/OutlierDataTable';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useSKUStore } from '@/store/skuStore';

interface OutlierDetectionProps {
  data: NormalizedSalesData[];
  cleanedData: NormalizedSalesData[];
  onDataCleaning: (cleanedData: NormalizedSalesData[], changedSKUs?: string[], datasetId?: number) => void;
  onImportDataCleaning?: (importedSKUs: string[], datasetId?: number, data?: NormalizedSalesData[]) => void;
  queueSize?: number;
  onFileNameChange?: (fileName: string) => void;
  canonicalDatasetId?: number;
}

interface UndoableCleaningChange {
  key: string;
  sku: string;
  date: string;
  value: number;
  note: string;
}

export const OutlierDetection: React.FC<OutlierDetectionProps> = ({ 
  data, 
  cleanedData, 
  onDataCleaning, 
  onImportDataCleaning,
  onFileNameChange,
  canonicalDatasetId
}) => {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const getAuthHeaders = (includeJson = false): Record<string, string> => {
    const headers: Record<string, string> = {};
    const sessionToken = localStorage.getItem('sessionToken');
    if (sessionToken) {
      headers.Authorization = `Bearer ${sessionToken}`;
    }
    if (includeJson) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  };
  
  // Use Zustand store instead of local state
  const selectedSKU = useSKUStore(state => state.selectedSKU);
  const setSelectedSKU = useSKUStore(state => state.setSelectedSKU);
  
  const [threshold, setThreshold] = useState<number[]>([2.5]);
  const [treatZeroAsOutlier, setTreatZeroAsOutlier] = useState<boolean>(true);
  const [showImportDialog, setShowImportDialog] = useState<boolean>(false);
  const [importPreviews, setImportPreviews] = useState<any[]>([]);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importMetadata, setImportMetadata] = useState<any>({});
  const [importFileName, setImportFileName] = useState<string>('');
  const [highlightedDate, setHighlightedDate] = useState<string | undefined>(undefined);
  const [showModal, setShowModal] = useState<boolean>(false);
  const [draftValue, setDraftValue] = useState<string>('');
  const [draftNote, setDraftNote] = useState<string>('');
  const [draftDirty, setDraftDirty] = useState(false);
  const [saveState, setSaveState] = useState<CleaningSaveState>('idle');
  const [saveError, setSaveError] = useState<string | undefined>();
  const [lastChange, setLastChange] = useState<UndoableCleaningChange | null>(null);
  const draftKeyRef = useRef<string | null>(null);
  const draftRevisionRef = useRef(0);
  const cleanedDataRef = useRef<NormalizedSalesData[]>(cleanedData.length > 0 ? cleanedData : data);
  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));

  // Compute SKUs from data
  const skus = useMemo(() => {
    const uniqueSKUs = Array.from(new Set(data.map(d => String(d['Material Code'])))).sort() as string[];
    return uniqueSKUs;
  }, [data]);

  const descriptions = useMemo(() => {
    const map: Record<string, string> = {};
    data.forEach(d => {
      const sku = String(d['Material Code']);
      if (d.Description && !map[sku]) map[sku] = String(d.Description);
    });
    return map;
  }, [data]);

  // Use cleanedData if available, otherwise fall back to data
  const effectiveCleanedData = cleanedData.length > 0 ? cleanedData : data;

  // Reset local state when data changes
  React.useEffect(() => {
    setThreshold([2.5]);
    setShowImportDialog(false);
    setImportPreviews([]);
    setImportErrors([]);
    setImportMetadata({});
    setImportFileName('');
    setHighlightedDate(undefined);
    setDraftValue('');
    setDraftNote('');
    setDraftDirty(false);
    setSaveState('idle');
    setSaveError(undefined);
    setLastChange(null);
    draftKeyRef.current = null;
  }, [data]);

  useEffect(() => {
    cleanedDataRef.current = cleanedData.length > 0 ? cleanedData : data;
  }, [cleanedData, data]);

  // Auto-select first SKU when data changes (using Zustand)
  React.useEffect(() => {
    if (skus.length > 0 && (!selectedSKU || !skus.includes(selectedSKU))) {
      setSelectedSKU(skus[0]);
    }
  }, [skus, selectedSKU, setSelectedSKU]);

  const outlierData = useMemo((): OutlierDataPoint[] => {
    if (effectiveCleanedData.length === 0 || !selectedSKU) return [];
    const skuData = effectiveCleanedData
      .filter(d => d['Material Code'] === selectedSKU)
      .sort((a, b) => new Date(a.Date).getTime() - new Date(b.Date).getTime());
    if (skuData.length < 3) return skuData.map((item, index) => {
      const originalItem = data.find(d => d['Material Code'] === item['Material Code'] && d['Date'] === item['Date']);
      const isZero = treatZeroAsOutlier && Number(item.Sales) === 0;
      return {
        'Material Code': item['Material Code'],
        Description: item.Description,
        Date: item.Date,
        Sales: item.Sales,
        isOutlier: isZero,
        zScore: 0,
        index,
        key: `${selectedSKU}_${item['Date']}_${index}`,
        originalSales: originalItem?.Sales ?? item.Sales,
        note: typeof item.note === 'string' ? item.note : (item.note !== undefined ? String(item.note) : undefined)
      };
    });
    const sales = skuData.map(d => d.Sales);
    const mean = sales.reduce((sum, s) => sum + s, 0) / sales.length;
    const variance = sales.reduce((sum, s) => sum + Math.pow(s - mean, 2), 0) / sales.length;
    const stdDev = Math.sqrt(variance);
    return skuData.map((item, index): OutlierDataPoint => {
      const zScore = stdDev > 0 ? Math.abs((item.Sales - mean) / stdDev) : 0;
      const isZero = treatZeroAsOutlier && Number(item.Sales) === 0;
      const isOutlier = isZero || zScore > threshold[0];
      const key = `${selectedSKU}_${item['Date']}_${index}`;
      const originalItem = data.find(d => d['Material Code'] === item['Material Code'] && d['Date'] === item['Date']);
      return {
        'Material Code': item['Material Code'],
        Description: item.Description,
        Date: item.Date,
        Sales: item.Sales,
        isOutlier,
        zScore,
        index,
        key,
        originalSales: originalItem?.Sales ?? item.Sales,
        note: typeof item.note === 'string' ? item.note : (item.note !== undefined ? String(item.note) : undefined)
      };
    });
  }, [effectiveCleanedData, selectedSKU, threshold, data, treatZeroAsOutlier]);

  const outliers = useMemo(() => {
    return outlierData.filter(d => d.isOutlier);
  }, [outlierData]);

  const chartData = useMemo(() => {
    if (!selectedSKU || data.length === 0) {
      return [];
    }

    const effectiveCleanedDataLocal = cleanedData.length > 0 ? cleanedData : data;
    const originalSkuData = data.filter(d => d['Material Code'] === selectedSKU)
      .sort((a, b) => new Date(a['Date']).getTime() - new Date(b['Date']).getTime());
    const cleanedSkuData = effectiveCleanedDataLocal.filter(d => d['Material Code'] === selectedSKU)
      .sort((a, b) => new Date(a['Date']).getTime() - new Date(b['Date']).getTime());

    const result = originalSkuData.map((originalItem) => {
      const cleanedItem = cleanedSkuData.find(c => c['Date'] === originalItem['Date']);
      const outlierItem = outlierData.find(o => o['Date'] === originalItem['Date']);
      let outlierValue = null;
      if (outlierItem?.isOutlier) {
        outlierValue = cleanedItem ? cleanedItem.Sales : originalItem.Sales;
      }
      return {
        date: originalItem['Date'],
        originalSales: originalItem.Sales,
        cleanedSales: cleanedItem?.Sales ?? originalItem.Sales,
        outlier: outlierValue,
        zScore: outlierItem?.zScore,
        note: outlierItem?.note,
      };
    });

    return result;
  }, [data, cleanedData, selectedSKU, outlierData]);

  const handleExportCleaning = () => {
    if (data.length === 0 || cleanedData.length === 0) {
      return;
    }

    try {
      exportCleaningData(data, cleanedData, threshold[0]);
    } catch (error) {
      console.error("Export Error:", error instanceof Error ? error.message : "Failed to export data");
    }
  };

  const handleImportFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.csv')) {
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const csvText = e.target?.result as string;
        const { previews, errors, metadata } = parseCleaningCSV(csvText);
        
        // Filter previews to only include SKUs that exist in current data
        const currentSKUs = new Set(data.map(d => d['Material Code']));
        const validPreviews = previews.filter(p => {
          const skuExists = currentSKUs.has(p.sku);
          const dateExists = data.some(d => d['Material Code'] === p.sku && d['Date'] === p.date);
          return skuExists && dateExists;
        });

        const skuNotFoundErrors = previews
          .filter(p => !currentSKUs.has(p.sku))
          .map(p => `SKU "${p.sku}" not found in current dataset`);
        
        const dateNotFoundErrors = previews
          .filter(p => currentSKUs.has(p.sku) && !data.some(d => d['Material Code'] === p.sku && d['Date'] === p.date))
          .map(p => `Date "${p.date}" not found for SKU "${p.sku}"`);

        setImportPreviews(validPreviews);
        setImportErrors([...errors, ...skuNotFoundErrors, ...dateNotFoundErrors]);
        setImportMetadata(metadata);
        setImportFileName(file.name);
        setShowImportDialog(true);
        if (onFileNameChange) {
          onFileNameChange(file.name);
        }
      } catch (error) {
        console.error("Import Error:", error instanceof Error ? error.message : "Failed to parse CSV file");
      }
    };
    
    reader.readAsText(file);
    // Reset the file input
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    try {
      // Validate canonical datasetId is available
      if (!canonicalDatasetId) {
        console.error('[OutlierDetection] No canonical dataset ID available for data cleaning');
        // Still proceed with data cleaning but log the issue
      }

      // Always apply corrections to the original data, not just cleanedData
      let baseData = cleanedData.length > 0 ? cleanedData : data;
      const updatedData = applyImportChanges(baseData, importPreviews);
      // Ensure all original rows are present, with corrections applied
      const allRows = data.map(orig => {
        const corrected = updatedData.find(u => u['Material Code'] === orig['Material Code'] && u['Date'] === orig['Date']);
        return corrected ? corrected : orig;
      });
      
      // Create cleaning operations from import previews
      const newOperations: CleaningOperation[] = importPreviews
        .filter(p => p.action === 'modify' || p.action === 'add_note')
        .map(preview => {
          const originalItem = data.find(d => 
            d['Material Code'] === preview.sku && d['Date'] === preview.date
          );
          
          return {
            id: generateOperationId(),
            timestamp: new Date().toISOString(),
            type: preview.action === 'modify' ? 'manual_edit' : 'note_addition',
            sku: preview.sku,
            date: preview.date,
            originalValue: originalItem?.Sales || 0,
            newValue: preview.action === 'modify' ? preview.newSales : undefined,
            note: preview.note
          };
        });

      // Load existing cleaning metadata to maintain audit trail
      let existingOperations: CleaningOperation[] = [];
      if (canonicalDatasetId) {
        try {
          const response = await apiFetch(
            `/api/load-cleaning-metadata?datasetId=${canonicalDatasetId}`,
            { headers: getAuthHeaders() }
          );
          if (response.ok) {
            const result = await response.json();
            if (result.success && result.cleaningMetadata) {
              existingOperations = result.cleaningMetadata.operations || [];
            }
          }
        } catch (err) {
          console.warn('[OutlierDetection] Could not load existing cleaning metadata:', err);
        }
      }

      // Create cleaning metadata with full audit trail
      const cleaningMetadata = createCleaningMetadata(data, allRows, newOperations, existingOperations);
      
      // Save cleaning metadata to backend
      try {
        if (canonicalDatasetId) {
          console.log('[OutlierDetection] Sending cleaning metadata:', {
            canonicalDatasetId,
            canonicalDatasetIdType: typeof canonicalDatasetId,
            hasCleaningMetadata: !!cleaningMetadata
          });
          
          const response = await apiFetch('/api/save-cleaned-data', {
            method: 'POST',
            headers: getAuthHeaders(true),
            body: JSON.stringify({ 
              cleaningMetadata,
              datasetId: canonicalDatasetId
            })
          });
          if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.details || 'Failed to save cleaning metadata');
          }
          const result = await response.json();
          console.log('[OutlierDetection] Saved import cleaning metadata:', result);
        }
      } catch (err) {
        console.error('Failed to save cleaning metadata:', err);
        // Continue with data cleaning even if save fails
      }
      
      // Extract SKUs that were modified during import
      const modifiedSKUs = Array.from(new Set(
        importPreviews
          .filter(p => (p.action === 'modify' || p.action === 'add_note') && p.sku)
          .map(p => p.sku)
      ));
      
      onDataCleaning(allRows);
      // Notify parent about imported SKUs for optimization with canonical datasetId
      if (onImportDataCleaning && modifiedSKUs.length > 0) {
        onImportDataCleaning(modifiedSKUs, canonicalDatasetId, Array.isArray(allRows) ? allRows : []);
      }
      const modifications = importPreviews.filter(p => p.action === 'modify');
      const noteAdditions = importPreviews.filter(p => p.action === 'add_note');
      setShowImportDialog(false);
      setImportPreviews([]);
      setImportErrors([]);
      setImportMetadata({});
      setImportFileName('');
      
      // Show success message
      toast({
        title: "Import Successful",
        description: `Imported ${modifications.length} modifications and ${noteAdditions.length} note additions`,
        variant: "default",
      });
      
      console.log(`[OutlierDetection] Import completed: ${modifications.length} modifications, ${noteAdditions.length} note additions`);
    } catch (error) {
      console.error('Error during import confirmation:', error);
      toast({
        title: "Import Failed",
        description: error instanceof Error ? error.message : "Unknown error during import",
        variant: "destructive",
      });
      setImportErrors([`Import failed: ${error instanceof Error ? error.message : 'Unknown error'}`]);
    }
  };

  const selectedDataPoint = useMemo(
    () => outlierData.find(point => point.Date === highlightedDate),
    [highlightedDate, outlierData],
  );

  const selectionSkuRef = useRef<string | null>(null);
  useEffect(() => {
    if (outlierData.length === 0) {
      setHighlightedDate(undefined);
      selectionSkuRef.current = selectedSKU;
      return;
    }

    const selectedDateStillExists = highlightedDate && outlierData.some(point => point.Date === highlightedDate);
    if (selectionSkuRef.current !== selectedSKU || !selectedDateStillExists) {
      const firstException = outlierData.find(point => point.isOutlier);
      setHighlightedDate((firstException || outlierData[0]).Date);
      selectionSkuRef.current = selectedSKU;
    }
  }, [highlightedDate, outlierData, selectedSKU]);

  useEffect(() => {
    if (!selectedDataPoint) return;
    if (draftKeyRef.current === selectedDataPoint.key) return;

    draftKeyRef.current = selectedDataPoint.key;
    setDraftValue(String(selectedDataPoint.Sales));
    setDraftNote(String(selectedDataPoint.note || ''));
    setDraftDirty(false);
    setSaveState('idle');
    setSaveError(undefined);
  }, [selectedDataPoint]);

  const performCleaningSave = useCallback(async (
    dataPoint: OutlierDataPoint,
    value: number,
    note: string,
    trackUndo = true,
  ): Promise<boolean> => {
    const sku = String(dataPoint['Material Code']);
    const date = dataPoint.Date;
    const originalItem = data.find(item => item['Material Code'] === sku && item.Date === date);
    if (!originalItem) return false;

    const baseData = cleanedDataRef.current.length > 0 ? cleanedDataRef.current : data;
    const previousItem = baseData.find(item => item['Material Code'] === sku && item.Date === date);
    const previousValue = Number(previousItem?.Sales ?? originalItem.Sales);
    const previousNote = String(previousItem?.note || '');
    if (previousValue === value && previousNote === note) {
      if (draftKeyRef.current === dataPoint.key) setSaveState('saved');
      return true;
    }

    if (draftKeyRef.current === dataPoint.key) {
      setSaveState('saving');
      setSaveError(undefined);
    }

    try {
      const updatedData = baseData.map(item => (
        item['Material Code'] === sku && item.Date === date
          ? { ...item, Sales: value, note: note || undefined }
          : item
      ));

      if (canonicalDatasetId) {
        let existingOperations: CleaningOperation[] = [];
        const metadataResponse = await apiFetch(`/api/load-cleaning-metadata?datasetId=${canonicalDatasetId}`);
        if (metadataResponse.ok) {
          const result = await metadataResponse.json();
          existingOperations = result?.cleaningMetadata?.operations || [];
        }

        const operation: CleaningOperation = {
          id: generateOperationId(),
          timestamp: new Date().toISOString(),
          type: value !== Number(originalItem.Sales) ? 'manual_edit' : 'note_addition',
          sku,
          date,
          originalValue: Number(originalItem.Sales),
          newValue: value,
          note: note || undefined,
        };
        const cleaningMetadata = createCleaningMetadata(data, updatedData, [operation], existingOperations);
        const response = await apiFetch('/api/save-cleaned-data', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cleaningMetadata, datasetId: canonicalDatasetId }),
        });
        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.details || errorData.error || 'Failed to save cleaning changes.');
        }
      }

      cleanedDataRef.current = updatedData;
      onDataCleaning(updatedData, [sku], canonicalDatasetId);
      if (trackUndo) {
        setLastChange({ key: dataPoint.key, sku, date, value: previousValue, note: previousNote });
      }
      if (draftKeyRef.current === dataPoint.key) setSaveState('saved');
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to save cleaning changes.';
      console.error('[OutlierDetection] Autosave failed:', error);
      if (draftKeyRef.current === dataPoint.key) {
        setSaveState('error');
        setSaveError(message);
      }
      toast({ title: 'Autosave failed', description: message, variant: 'destructive' });
      return false;
    }
  }, [canonicalDatasetId, data, onDataCleaning, toast]);

  const queueCleaningSave = useCallback((
    dataPoint: OutlierDataPoint,
    value: number,
    note: string,
    trackUndo = true,
  ) => {
    const queuedSave = saveQueueRef.current.then(
      () => performCleaningSave(dataPoint, value, note, trackUndo),
      () => performCleaningSave(dataPoint, value, note, trackUndo),
    );
    saveQueueRef.current = queuedSave;
    return queuedSave;
  }, [performCleaningSave]);

  useEffect(() => {
    if (!draftDirty || !selectedDataPoint) return;
    const value = Number(draftValue);
    if (draftValue.trim() === '' || !Number.isFinite(value)) return;

    const revision = draftRevisionRef.current;
    const timeout = window.setTimeout(async () => {
      const saved = await queueCleaningSave(selectedDataPoint, value, draftNote);
      if (saved && revision === draftRevisionRef.current) setDraftDirty(false);
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [draftDirty, draftNote, draftValue, queueCleaningSave, selectedDataPoint]);

  const flushDraft = useCallback(() => {
    if (!draftDirty || !selectedDataPoint) return;
    const value = Number(draftValue);
    if (draftValue.trim() === '' || !Number.isFinite(value)) return;
    setDraftDirty(false);
    void queueCleaningSave(selectedDataPoint, value, draftNote);
  }, [draftDirty, draftNote, draftValue, queueCleaningSave, selectedDataPoint]);

  const handleDateClick = (date: string) => {
    if (date === highlightedDate) return;
    flushDraft();
    setHighlightedDate(date);
  };

  const handleDraftValueChange = (value: string) => {
    draftRevisionRef.current += 1;
    setDraftValue(value);
    setDraftDirty(true);
    setSaveState('idle');
    setSaveError(undefined);
  };

  const handleDraftNoteChange = (note: string) => {
    draftRevisionRef.current += 1;
    setDraftNote(note);
    setDraftDirty(true);
    setSaveState('idle');
    setSaveError(undefined);
  };

  const sortedExceptions = useMemo(
    () => [...outliers].sort((a, b) => new Date(a.Date).getTime() - new Date(b.Date).getTime()),
    [outliers],
  );
  const exceptionPosition = sortedExceptions.findIndex(point => point.Date === highlightedDate) + 1;

  const selectAdjacentException = (direction: 'previous' | 'next') => {
    if (sortedExceptions.length === 0) return;
    const selectedTime = highlightedDate ? new Date(highlightedDate).getTime() : Number.NaN;
    const target = direction === 'next'
      ? sortedExceptions.find(point => new Date(point.Date).getTime() > selectedTime) || sortedExceptions[0]
      : [...sortedExceptions].reverse().find(point => new Date(point.Date).getTime() < selectedTime) || sortedExceptions[sortedExceptions.length - 1];
    handleDateClick(target.Date);
  };

  const handleRestoreOriginal = () => {
    if (!selectedDataPoint) return;
    handleDraftValueChange(String(selectedDataPoint.originalSales));
  };

  const handleUndo = async () => {
    if (!lastChange || lastChange.sku !== selectedSKU) return;
    const dataPoint = outlierData.find(point => point.Date === lastChange.date);
    if (!dataPoint) return;

    flushDraft();
    setHighlightedDate(lastChange.date);
    draftKeyRef.current = dataPoint.key;
    setDraftValue(String(lastChange.value));
    setDraftNote(lastChange.note);
    setDraftDirty(false);
    setLastChange(null);
    await queueCleaningSave(dataPoint, lastChange.value, lastChange.note, false);
  };

  const modifiedCount = useMemo(
    () => outlierData.filter(point => Number(point.Sales) !== Number(point.originalSales)).length,
    [outlierData],
  );

  if (data.length === 0) {
    return (
      <div className="text-center py-8 text-slate-500">
        No data available for outlier detection. Please upload data first.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Export/Import Section */}
      <OutlierExportImport
        onExport={handleExportCleaning}
        onImportClick={() => fileInputRef.current?.click()}
        isExportDisabled={cleanedData.length === 0}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".csv"
        onChange={handleImportFile}
        className="hidden"
      />

      {/* Controls */}
      <OutlierControls
        skus={Array.from(new Set(skus.filter(Boolean)))}
        threshold={threshold}
        onThresholdChange={setThreshold}
        treatZeroAsOutlier={treatZeroAsOutlier}
        setTreatZeroAsOutlier={setTreatZeroAsOutlier}
        descriptions={descriptions}
      />

      {chartData.length > 0 ? (
        <CleaningWorkbench
          selectedSKU={selectedSKU}
          description={descriptions[selectedSKU]}
          chartData={chartData}
          periodData={outlierData}
          selectedDataPoint={selectedDataPoint}
          highlightedDate={highlightedDate}
          draftValue={draftValue}
          draftNote={draftNote}
          saveState={saveState}
          saveError={saveError}
          exceptionPosition={exceptionPosition}
          exceptionCount={sortedExceptions.length}
          modifiedCount={modifiedCount}
          canUndo={Boolean(lastChange && lastChange.sku === selectedSKU)}
          onSelectDate={handleDateClick}
          onValueChange={handleDraftValueChange}
          onNoteChange={handleDraftNoteChange}
          onPreviousException={() => selectAdjacentException('previous')}
          onNextException={() => selectAdjacentException('next')}
          onRestoreOriginal={handleRestoreOriginal}
          onUndo={() => void handleUndo()}
          onExpand={() => setShowModal(true)}
        />
      ) : (
        <div className="enterprise-surface flex min-h-64 items-center justify-center p-6 text-center text-sm text-slate-500">
          No cleaning history is available for the selected SKU.
        </div>
      )}

      {/* Import Preview Dialog */}
      <ImportPreviewDialog
        open={showImportDialog}
        onOpenChange={setShowImportDialog}
        previews={importPreviews}
        errors={importErrors}
        metadata={importMetadata}
        onConfirm={handleConfirmImport}
        fileName={importFileName}
      />

      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent fullscreen className="overflow-hidden">
          <DialogHeader className="sr-only">
            <DialogTitle>Cleaning workbench for {selectedSKU}</DialogTitle>
          </DialogHeader>
          <CleaningWorkbench
            expanded
            selectedSKU={selectedSKU}
            description={descriptions[selectedSKU]}
            chartData={chartData}
            periodData={outlierData}
            selectedDataPoint={selectedDataPoint}
            highlightedDate={highlightedDate}
            draftValue={draftValue}
            draftNote={draftNote}
            saveState={saveState}
            saveError={saveError}
            exceptionPosition={exceptionPosition}
            exceptionCount={sortedExceptions.length}
            modifiedCount={modifiedCount}
            canUndo={Boolean(lastChange && lastChange.sku === selectedSKU)}
            onSelectDate={handleDateClick}
            onValueChange={handleDraftValueChange}
            onNoteChange={handleDraftNoteChange}
            onPreviousException={() => selectAdjacentException('previous')}
            onNextException={() => selectAdjacentException('next')}
            onRestoreOriginal={handleRestoreOriginal}
            onUndo={() => void handleUndo()}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
};
