import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  History,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { OutlierDataPoint } from '@/components/OutlierDataTable';

export type CleaningSaveState = 'idle' | 'saving' | 'saved' | 'error';

interface CleaningInspectorProps {
  dataPoint?: OutlierDataPoint;
  value: string;
  note: string;
  saveState: CleaningSaveState;
  saveError?: string;
  exceptionPosition: number;
  exceptionCount: number;
  canUndo: boolean;
  onValueChange: (value: string) => void;
  onNoteChange: (note: string) => void;
  onPreviousException: () => void;
  onNextException: () => void;
  onRestoreOriginal: () => void;
  onUndo: () => void;
}

const formatDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
};

const formatValue = (value: number) => Number(value).toLocaleString(undefined, {
  maximumFractionDigits: 2,
});

export const CleaningInspector: React.FC<CleaningInspectorProps> = ({
  dataPoint,
  value,
  note,
  saveState,
  saveError,
  exceptionPosition,
  exceptionCount,
  canUndo,
  onValueChange,
  onNoteChange,
  onPreviousException,
  onNextException,
  onRestoreOriginal,
  onUndo,
}) => {
  if (!dataPoint) {
    return (
      <aside className="flex min-h-80 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500">
        Select a period in the chart or grid to review its values.
      </aside>
    );
  }

  const modified = Number(dataPoint.Sales) !== Number(dataPoint.originalSales);
  const hasDraftChange = value !== String(dataPoint.Sales) || note !== String(dataPoint.note || '');
  const statusLabel = dataPoint.isOutlier ? 'Needs review' : modified ? 'Corrected' : 'Clean';

  return (
    <aside className="flex h-full min-h-80 flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-4" aria-label="Selected period decision">
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <p className="enterprise-kicker">Selected period</p>
          <h3 className="mt-1 text-lg font-semibold text-slate-950">{formatDate(dataPoint.Date)}</h3>
        </div>
        <Badge
          variant="outline"
          className={cn(
            'gap-1 border-current bg-white',
            dataPoint.isOutlier ? 'text-red-700' : modified ? 'text-blue-700' : 'text-emerald-700',
          )}
        >
          {dataPoint.isOutlier ? <AlertTriangle className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
          {statusLabel}
        </Badge>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Observed</p>
          <p className="mt-1 text-sm font-semibold tabular-nums text-slate-900">{formatValue(dataPoint.originalSales)}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Current</p>
          <p className="mt-1 text-sm font-semibold tabular-nums text-blue-700">{formatValue(Number(dataPoint.Sales))}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Z-score</p>
          <p className="mt-1 text-sm font-semibold tabular-nums text-slate-900">{dataPoint.zScore.toFixed(2)}</p>
        </div>
      </div>

      {dataPoint.isOutlier && (
        <div className="mt-3 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          This value exceeds the current sensitivity rule. Stage 2 will add expected ranges and correction suggestions.
        </div>
      )}

      <div className="mt-4 space-y-4">
        <div>
          <label htmlFor="cleaned-value" className="text-xs font-semibold text-slate-700">Cleaned value</label>
          <Input
            id="cleaned-value"
            className="mt-1.5 bg-white font-medium tabular-nums"
            type="number"
            step="any"
            value={value}
            onChange={event => onValueChange(event.target.value)}
            aria-invalid={value.trim() === '' || !Number.isFinite(Number(value))}
          />
        </div>
        <div>
          <label htmlFor="cleaning-note" className="text-xs font-semibold text-slate-700">Decision note</label>
          <Textarea
            id="cleaning-note"
            className="mt-1.5 min-h-24 resize-none bg-white"
            value={note}
            onChange={event => onNoteChange(event.target.value)}
            placeholder="Explain a correction when useful…"
          />
        </div>
      </div>

      <div className="mt-3 min-h-5 text-xs" aria-live="polite">
        {saveState === 'saving' && (
          <span className="inline-flex items-center gap-1.5 text-blue-700"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving changes…</span>
        )}
        {saveState === 'saved' && (
          <span className="inline-flex items-center gap-1.5 text-emerald-700"><Check className="h-3.5 w-3.5" /> Saved automatically</span>
        )}
        {saveState === 'error' && (
          <span className="inline-flex items-center gap-1.5 text-red-700"><AlertCircle className="h-3.5 w-3.5" /> {saveError || 'Could not save changes.'}</span>
        )}
        {saveState === 'idle' && hasDraftChange && (
          <span className="text-slate-500">Changes will save automatically.</span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onRestoreOriginal} disabled={saveState === 'saving' || Number(value) === Number(dataPoint.originalSales)}>
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Restore observed
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onUndo} disabled={!canUndo || saveState === 'saving'}>
          <History className="mr-1.5 h-3.5 w-3.5" /> Undo last change
        </Button>
      </div>

      <div className="mt-auto border-t border-slate-200 pt-4">
        <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
          <span>Exception navigation</span>
          <span>{exceptionCount > 0 && exceptionPosition > 0 ? `${exceptionPosition} of ${exceptionCount}` : `${exceptionCount} open`}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" size="sm" variant="outline" onClick={onPreviousException} disabled={exceptionCount === 0}>
            <ChevronLeft className="mr-1 h-4 w-4" /> Previous
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onNextException} disabled={exceptionCount === 0}>
            Next <ChevronRight className="ml-1 h-4 w-4" />
          </Button>
        </div>
      </div>
    </aside>
  );
};
