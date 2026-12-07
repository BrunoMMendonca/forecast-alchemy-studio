import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  History,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { OutlierDataPoint } from '@/components/OutlierDataTable';
import type { CleaningDecisionType } from '@/types/cleaning';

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
  disabled?: boolean;
  onValueChange: (value: string) => void;
  onNoteChange: (note: string) => void;
  onDecision: (decision: CleaningDecisionType) => void;
  onPreviousException: () => void;
  onNextException: () => void;
  onUndo: () => void;
}

const formatDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
};

const formatValue = (value: number | null) => (
  value === null || !Number.isFinite(value)
    ? '—'
    : Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 })
);

const decisionLabel: Record<CleaningDecisionType, string> = {
  unresolved: 'Needs review',
  accept_suggestion: 'Suggestion accepted',
  keep_observed: 'Observed value kept',
  custom: 'Custom correction',
  exclude: 'Excluded from modelling',
};

export const CleaningInspector: React.FC<CleaningInspectorProps> = ({
  dataPoint,
  value,
  note,
  saveState,
  saveError,
  exceptionPosition,
  exceptionCount,
  canUndo,
  disabled = false,
  onValueChange,
  onNoteChange,
  onDecision,
  onPreviousException,
  onNextException,
  onUndo,
}) => {
  if (!dataPoint) {
    return (
      <aside className="flex min-h-80 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500">
        Select a period in the chart or grid to review its values.
      </aside>
    );
  }

  const unresolved = dataPoint.isOutlier && (
    dataPoint.decision === 'unresolved' || dataPoint.reviewRequired
  );
  const customValueValid = value.trim() !== '' && Number.isFinite(Number(value));
  const reasonRequired = ['keep_observed', 'custom', 'exclude'].includes(dataPoint.decision);
  const hasDraftChange = (
    value !== String(dataPoint.acceptedValue ?? dataPoint.originalSales)
    || note !== String(dataPoint.note || '')
  );
  const confidence = dataPoint.confidence === null
    ? '—'
    : `${Math.round(dataPoint.confidence * 100)}%`;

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
            unresolved
              ? 'text-red-700'
              : dataPoint.decision === 'exclude'
                ? 'text-amber-700'
                : 'text-emerald-700',
          )}
        >
          {unresolved ? <AlertTriangle className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
          {unresolved ? 'Needs review' : decisionLabel[dataPoint.decision]}
        </Badge>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Observed</p>
          <p className="mt-1 text-sm font-semibold tabular-nums text-slate-900">{formatValue(dataPoint.originalSales)}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Expected</p>
          <p className="mt-1 text-sm font-semibold tabular-nums text-violet-700">{formatValue(dataPoint.expectedValue)}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Tolerance</p>
          <p className="mt-1 text-xs font-semibold tabular-nums text-slate-900">
            {formatValue(dataPoint.lowerBound)} – {formatValue(dataPoint.upperBound)}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Confidence</p>
          <p className="mt-1 text-sm font-semibold tabular-nums text-slate-900">{confidence}</p>
        </div>
      </div>

      <div className={cn(
        'mt-3 flex gap-2 rounded-lg border p-3 text-xs leading-5',
        unresolved
          ? 'border-amber-200 bg-amber-50 text-amber-950'
          : 'border-slate-200 bg-white text-slate-700',
      )}>
        {unresolved
          ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          : <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-violet-600" />}
        <div>
          <p className="font-semibold">{dataPoint.reasonCode?.replaceAll('_', ' ') || 'Within expected tolerance'}</p>
          <p>{dataPoint.explanation || 'The observed value is consistent with this product’s recent demand pattern.'}</p>
          {dataPoint.score !== null && (
            <p className="mt-1 text-[11px] opacity-75">Robust anomaly score: {dataPoint.score.toFixed(2)}</p>
          )}
        </div>
      </div>

      <div className="mt-4 space-y-3">
        {dataPoint.isOutlier && dataPoint.suggestedValue !== null && (
          <Button
            type="button"
            className="w-full justify-between"
            onClick={() => onDecision('accept_suggestion')}
            disabled={disabled || saveState === 'saving'}
          >
            <span className="inline-flex items-center"><Sparkles className="mr-2 h-4 w-4" /> Accept suggestion</span>
            <span className="tabular-nums">{formatValue(dataPoint.suggestedValue)}</span>
          </Button>
        )}

        <div>
          <label htmlFor="cleaned-value" className="text-xs font-semibold text-slate-700">Custom accepted value</label>
          <Input
            id="cleaned-value"
            className="mt-1.5 bg-white font-medium tabular-nums"
            type="number"
            step="any"
            value={value}
            onChange={event => onValueChange(event.target.value)}
            aria-invalid={!customValueValid}
            disabled={disabled}
          />
        </div>
        <div>
          <label htmlFor="cleaning-note" className="text-xs font-semibold text-slate-700">
            Decision reason
            {(unresolved || reasonRequired) && <span className="ml-1 text-red-600">required</span>}
          </label>
          <Textarea
            id="cleaning-note"
            className="mt-1.5 min-h-20 resize-none bg-white"
            value={note}
            onChange={event => onNoteChange(event.target.value)}
            placeholder="Add the business context for this decision…"
            disabled={disabled}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onDecision('keep_observed')}
            disabled={disabled || saveState === 'saving' || !note.trim()}
          >
            Keep observed
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onDecision('custom')}
            disabled={disabled || saveState === 'saving' || !note.trim() || !customValueValid}
          >
            Use custom value
          </Button>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="w-full text-amber-800 hover:bg-amber-50 hover:text-amber-900"
          onClick={() => onDecision('exclude')}
          disabled={disabled || saveState === 'saving' || !note.trim()}
        >
          <Ban className="mr-1.5 h-3.5 w-3.5" /> Exclude observation from modelling
        </Button>
      </div>

      <div className="mt-3 min-h-5 text-xs" aria-live="polite">
        {saveState === 'saving' && (
          <span className="inline-flex items-center gap-1.5 text-blue-700"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving decision…</span>
        )}
        {saveState === 'saved' && (
          <span className="inline-flex items-center gap-1.5 text-emerald-700"><Check className="h-3.5 w-3.5" /> Saved automatically</span>
        )}
        {saveState === 'error' && (
          <span className="inline-flex items-center gap-1.5 text-red-700"><AlertCircle className="h-3.5 w-3.5" /> {saveError || 'Could not save this decision.'}</span>
        )}
        {saveState === 'idle' && hasDraftChange && (
          <span className="text-slate-500">Choose a decision above; resolved decision edits autosave.</span>
        )}
      </div>

      <Button type="button" size="sm" variant="ghost" className="mt-1 self-start" onClick={onUndo} disabled={!canUndo || disabled || saveState === 'saving'}>
        <History className="mr-1.5 h-3.5 w-3.5" /> Undo last decision
      </Button>

      <div className="mt-auto border-t border-slate-200 pt-4">
        <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
          <span>Unresolved exception navigation</span>
          <span>{exceptionCount > 0 && exceptionPosition > 0 ? `${exceptionPosition} of ${exceptionCount}` : `${exceptionCount} open`}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" size="sm" variant="outline" onClick={onPreviousException} disabled={exceptionCount === 0}>
            <ChevronLeft className="mr-1 h-4 w-4" /> Previous
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onNextException} disabled={exceptionCount === 0}>
            Next unresolved <ChevronRight className="ml-1 h-4 w-4" />
          </Button>
        </div>
        <p className="mt-2 text-center text-[11px] text-slate-400">Keyboard: ← previous · → next unresolved</p>
      </div>
    </aside>
  );
};
