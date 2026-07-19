import React from 'react';
import { Button } from '@/components/ui/button';
import { RefreshCw } from 'lucide-react';
import { parseDateWithFormat } from '@/utils/dateUtils';
import { useSetupWizardStore } from '@/store/setupWizardStoreRefactored';
import { getDivisionUploadStyle } from '@/config/datasetUploadStyle';

// Helper function to get icon for column role
const getRoleIcon = (role: string, context: string, orgStructure?: any) => {
  switch (role) {
    case 'Material Code':
      return '🔢';
    case 'Description':
      return '📄';
    case 'Date':
      return '📅';
    case 'Division':
      if (
        orgStructure?.hasMultipleDivisions
        && getDivisionUploadStyle(orgStructure) === 'combined'
      ) {
        return '🏢';
      }
      return 'Σ'; // Show aggregatable field icon when disabled or unavailable
    case 'Cluster':
      // Only show special icon if Cluster is enabled in organizational structure
      if (context === 'setup' && orgStructure?.hasMultipleClusters) {
        return '📍';
      }
      return 'Σ'; // Show aggregatable field icon when disabled
    case 'Lifecycle Phase':
      if (orgStructure?.enableLifecycleTracking) {
        return '❤️'; // Red heart - represents the life/vitality of the product through its lifecycle
      }
      return 'Σ'; // Show aggregatable field icon when disabled
    case 'Ignore':
      return '❌';
    default:
      // For any other role (including Division/Cluster when they become aggregatable fields),
      // show the standard aggregatable field icon
      return 'Σ';
  }
};

interface MapStepProps {
  isAiMapping: boolean;
  mappingHeader: string[];
  mappingRows: any[];
  mappingRoles: string[];
  mappingNormalizedHeaders: string[];
  mappingNormalizedData: any[];
  mappingHasMaterialCode: boolean;
  DROPDOWN_OPTIONS: { value: string; label: string }[];
  mappingRowLimit: number;
  customAggTypes: string[];
  setCustomAggTypes: (fn: (prev: string[]) => string[]) => void;
  setAiColumnRoles: (fn: (prev: string[]) => string[]) => void;
  setColumnRoles: (fn: (prev: string[]) => string[]) => void;
  handleRoleChange: (colIdx: number, role: string) => void;
  aiTransformResult: any;
  dateRange: { start: number; end: number };
  handleDateRangeChange: (which: 'start' | 'end', idx: number) => void;
  previewHeader: string[];
  manualConfirmLoading: boolean;
  handleConfirmClick: () => Promise<void>;
  onBack: () => void;
  dateFormat: string;
  context?: 'forecast' | 'setup';
  onProceedToNextStep?: () => Promise<void>;
  compact?: boolean;
}

export const MapStep: React.FC<MapStepProps> = ({
  isAiMapping,
  mappingHeader,
  mappingRows,
  mappingRoles,
  mappingNormalizedHeaders,
  mappingNormalizedData,
  mappingHasMaterialCode,
  DROPDOWN_OPTIONS,
  mappingRowLimit,
  customAggTypes,
  setCustomAggTypes,
  setAiColumnRoles,
  setColumnRoles,
  handleRoleChange,
  aiTransformResult,
  dateRange,
  handleDateRangeChange,
  previewHeader,
  manualConfirmLoading,
  handleConfirmClick,
  onBack,
  dateFormat,
  context = 'forecast',
  onProceedToNextStep,
  compact = false,
}) => {
  // Get setup wizard store for organizational structure
  const setupWizardStore = useSetupWizardStore();
  const orgStructure = setupWizardStore.orgStructure;
  const configuredAggregatableFields = Array.isArray(
    setupWizardStore.orgStructure.aggregatableFields
  )
    ? setupWizardStore.orgStructure.aggregatableFields.filter(
        field => String(field?.name || '').trim()
      )
    : [];
  const visibleColumnIndexes = compact && mappingHeader.length > 8
    ? [...mappingHeader.slice(0, 4).map((_, index) => index), ...mappingHeader.slice(-4).map((_, index) => mappingHeader.length - 4 + index)]
    : mappingHeader.map((_, index) => index);
  const hiddenColumnCount = mappingHeader.length - visibleColumnIndexes.length;

  // Helper function to check if a column contains valid dates
  const isDateColumn = (colIdx: number): boolean => {
    if (!mappingRows || mappingRows.length === 0) return false;
    
    const columnValues = mappingRows.map(row => row[mappingHeader[colIdx]]);
    const validDates = columnValues.filter(val => {
      if (!val || typeof val !== 'string') return false;
      return parseDateWithFormat(val, dateFormat) !== null;
    });
    
    // At least 50% of values should be valid dates
    return validDates.length >= columnValues.length * 0.5;
  };

  // Helper to safely render cell values
  const safeCellValue = (val: any) => {
    if (val === undefined || val === null || val === '' || (typeof val === 'number' && isNaN(val)) || val === 'NaN') {
      return '';
    }
    return String(val);
  };

  return (
    <div className={compact ? 'mx-auto max-w-[1480px] space-y-5 pb-16' : 'space-y-6'}>
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-600">Step 2 of 2 · Column mapping</p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight text-slate-950">Map columns</h2>
        <p className="mt-1 text-sm leading-6 text-slate-600">Confirm the product identifiers, planning scope, dates, and attributes that Forecast Alchemy detected.</p>
      </div>
      

      {aiTransformResult && isAiMapping && (
        <div className="mb-4">
          <h4 className="font-medium mb-2">AI-Suggested Mappings</h4>
          <div className="flex flex-wrap gap-2">
            {(Object.entries(aiTransformResult.columnMappings) as [string, string][]).map(([header, role]) => (
              <span key={header} className="bg-blue-100 text-blue-800 rounded px-2 py-1 text-xs">
                {header} → {role}
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-2">
        <div>
          <h4 className="mb-2 text-sm font-medium text-slate-800">Configured aggregatable fields</h4>
          <div className="flex flex-wrap gap-2">
            {configuredAggregatableFields.length > 0 ? (
              configuredAggregatableFields.map(field => (
                <span
                  key={field.id || field.name}
                  className="rounded bg-emerald-100 px-2 py-1 text-xs text-emerald-800"
                  title={`Expected CSV column: ${field.datasetColumn || field.name}`}
                >
                  Σ {field.name}
                </span>
              ))
            ) : (
              <span className="text-xs text-slate-500">
                No defaults configured. You can add an import-specific field below.
              </span>
            )}
          </div>
        </div>
        <div>
        <h4 className="mb-2 text-sm font-medium text-slate-800">Import-specific aggregatable fields</h4>
        <div className="flex flex-wrap gap-2 items-center">
          {customAggTypes.map((type) => (
            <span key={type} className="flex items-center bg-blue-100 text-blue-800 rounded px-2 py-1 text-xs">
              Σ {type}
              <button
                className="ml-1 text-blue-500 hover:text-red-500"
                onClick={() => {
                  setCustomAggTypes(prev => prev.filter(t => t !== type));
                  if (isAiMapping) {
                    setAiColumnRoles(prev => prev.map(role => role === type ? 'Ignore' : role));
                  } else {
                    setColumnRoles(prev => prev.map(role => role === type ? 'Ignore' : role));
                  }
                }}
                aria-label={`Remove custom field ${type}`}
              >
                ×
              </button>
            </span>
          ))}
          <input
            type="text"
            className="h-7 w-40 rounded-md border bg-white px-2 text-xs outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            placeholder="Add custom field..."
            onKeyDown={e => {
              if (e.key === 'Enter') {
                const val = e.currentTarget.value.trim();
                if (
                  val &&
                  !customAggTypes.includes(val) &&
                  !mappingHeader.includes(val)
                ) {
                  setCustomAggTypes(prev => [...prev, val]);
                  e.currentTarget.value = '';
                }
              }
            }}
          />
        </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <span className="font-medium text-slate-700">Mapping preview · {Math.min(mappingRows.length, mappingRowLimit)} sample row{Math.min(mappingRows.length, mappingRowLimit) === 1 ? '' : 's'}</span>
        {mappingRows.length > mappingRowLimit && (
          <span className="text-xs text-slate-500">
            {mappingRows.length} total rows
          </span>
        )}
        {hiddenColumnCount > 0 && <span className="text-xs text-slate-500">{hiddenColumnCount} middle period columns hidden · Date role retained</span>}
      </div>
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
        <table className="w-full table-fixed text-xs">
          <thead>
            <tr>
              {visibleColumnIndexes.map(i => {
                const h = mappingHeader[i];
                return (
                <th key={i} className="border-b bg-slate-100 px-2 py-2">
                  <div className="truncate font-semibold text-slate-700" title={h}>{h}</div>
                  <select
                    value={mappingRoles[i] || 'Ignore'}
                    onChange={e => {
                      if (isAiMapping) {
                        setAiColumnRoles(prev => {
                          const newRoles = [...prev];
                          newRoles[i] = e.target.value;
                          return newRoles;
                        });
                      } else {
                        handleRoleChange(i, e.target.value);
                      }
                    }}
                    className="mt-1 h-7 max-w-full rounded-md border bg-white px-1.5 text-xs outline-none focus:border-blue-500"
                    disabled={mappingRoles[i] === 'Date'}
                  >
                    {mappingRoles[i] === 'Date' ? (
                      <>
                        <option value="Date">📅 Date</option>
                        <option value="Ignore">❌ Ignore</option>
                      </>
                    ) : (
                      DROPDOWN_OPTIONS.filter(opt => {
                        const isMultiAllowed = opt.value === 'Ignore' || opt.value === 'Date';
                        const isAssignedElsewhere = mappingRoles.some((role, idx) => idx !== i && role === opt.value);
                        // Only show "Date" option if the column contains valid dates
                        if (opt.value === 'Date' && !isDateColumn(i)) {
                          return false;
                        }
                        return !(!isMultiAllowed && isAssignedElsewhere);
                      }).map(opt => (
                        <option key={opt.value} value={opt.value}>
                          {getRoleIcon(opt.value, context, orgStructure)} {opt.label}
                        </option>
                      ))
                    )}
                  </select>
                </th>
              )})}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white">
            {mappingRows.slice(0, mappingRowLimit).map((row, rowIdx) => (
              <tr key={rowIdx}>
                {visibleColumnIndexes.map(colIdx => {
                  const header = mappingHeader[colIdx];
                  return (
                  <td key={colIdx} className="truncate px-2 py-2.5 text-xs text-slate-700">
                    {safeCellValue(row[header])}
                  </td>
                )})}
              </tr>
            ))}
          </tbody>
        </table>
            </div>
      
      <div className="sticky bottom-0 z-10 -mx-1 flex justify-between border-t border-slate-200 bg-slate-50/95 px-1 py-3 backdrop-blur">
        <Button variant="outline" onClick={onBack}>Back</Button>
        <div className="flex flex-col items-end gap-2">
          <Button onClick={handleConfirmClick} disabled={manualConfirmLoading || !mappingHasMaterialCode}>
            {manualConfirmLoading ? (
              <>
                <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                Processing...
              </>
            ) : (
              'Confirm Mapping & Import'
            )}
          </Button>
          

          
          {!mappingHasMaterialCode && (
            <span className="text-xs text-red-600 mt-1">You must map at least one column as <b>Material Code</b> to continue.</span>
          )}
        </div>
      </div>
    </div>
  );
};
