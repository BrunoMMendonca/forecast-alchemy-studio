import React from 'react';
import { AlertTriangle, Ban, Check, FileText, PencilLine } from 'lucide-react';
import { cn } from '@/lib/utils';
import { NormalizedSalesData } from '@/types/forecast';
import type { CleaningDecisionType } from '@/types/cleaning';

type SalesRowFields = Pick<NormalizedSalesData, 'Material Code' | 'Description' | 'Date' | 'Sales'>;

export type OutlierDataPoint = SalesRowFields & {
  isOutlier: boolean;
  reviewRequired: boolean;
  decision: CleaningDecisionType;
  score: number | null;
  confidence: number | null;
  index: number;
  key: string;
  originalSales: number;
  expectedValue: number | null;
  lowerBound: number | null;
  upperBound: number | null;
  suggestedValue: number | null;
  acceptedValue: number | null;
  reasonCode?: string | null;
  explanation?: string | null;
  updatedAt?: string;
  note?: string;
};

interface OutlierDataTableProps {
  data: OutlierDataPoint[];
  highlightedDate?: string;
  onSelectDate: (date: string) => void;
}

const formatPeriod = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
};

const formatValue = (value: number) => Number(value).toLocaleString(undefined, {
  maximumFractionDigits: 2,
});

const valueOrDash = (value: number | null) => (
  value === null || !Number.isFinite(value) ? '—' : formatValue(value)
);

export const OutlierDataTable: React.FC<OutlierDataTableProps> = ({
  data,
  highlightedDate,
  onSelectDate,
}) => {
  const gridTemplateColumns = `88px repeat(${data.length}, minmax(84px, 1fr))`;

  const renderLabel = (label: string, className?: string) => (
    <div className={cn('sticky left-0 z-20 flex items-center border-r border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600', className)}>
      {label}
    </div>
  );

  return (
    <div className="border-t border-slate-200" role="grid" aria-label="Historical cleaning values by period">
      <div className="grid min-w-full" style={{ gridTemplateColumns }}>
        {renderLabel('Period', 'h-10 bg-slate-50')}
        {data.map(point => {
          const selected = point.Date === highlightedDate;
          return (
            <button
              key={`period-${point.key}`}
              type="button"
              data-period-date={point.Date}
              className={cn(
                'h-10 border-r border-slate-200 bg-slate-50 px-2 text-center text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500',
                selected && 'bg-blue-50 text-blue-700',
              )}
              onClick={() => onSelectDate(point.Date)}
              aria-pressed={selected}
            >
              {formatPeriod(point.Date)}
            </button>
          );
        })}

        {renderLabel('Observed', 'h-11')}
        {data.map(point => (
          <button
            key={`observed-${point.key}`}
            type="button"
            className={cn(
              'h-11 border-r border-t border-slate-100 px-2 text-center text-xs tabular-nums text-slate-600 hover:bg-slate-50 focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500',
              point.Date === highlightedDate && 'bg-blue-50/70',
              point.isOutlier && 'font-semibold text-red-700',
            )}
            onClick={() => onSelectDate(point.Date)}
          >
            {formatValue(point.originalSales)}
          </button>
        ))}

        {renderLabel('Expected', 'h-11')}
        {data.map(point => {
          const selected = point.Date === highlightedDate;
          return (
            <button
              key={`expected-${point.key}`}
              type="button"
              className={cn(
                'h-11 border-r border-t border-slate-100 px-2 text-center text-xs tabular-nums text-violet-700 hover:bg-slate-50 focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500',
                selected && 'bg-blue-50/70',
              )}
              onClick={() => onSelectDate(point.Date)}
            >
              {valueOrDash(point.expectedValue)}
            </button>
          );
        })}

        {renderLabel('Suggested', 'h-11')}
        {data.map(point => (
          <button
            key={`suggested-${point.key}`}
            type="button"
            className={cn(
              'h-11 border-r border-t border-slate-100 px-2 text-center text-xs font-medium tabular-nums text-amber-700 hover:bg-slate-50 focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500',
              point.Date === highlightedDate && 'bg-blue-50/70',
            )}
            onClick={() => onSelectDate(point.Date)}
          >
            {point.isOutlier ? valueOrDash(point.suggestedValue) : '—'}
          </button>
        ))}

        {renderLabel('Accepted', 'h-11')}
        {data.map(point => {
          const modified = point.acceptedValue !== null
            && Number(point.acceptedValue) !== Number(point.originalSales);
          return (
            <button
              key={`accepted-${point.key}`}
              type="button"
              className={cn(
                'h-11 border-r border-t border-slate-100 px-2 text-center text-xs font-medium tabular-nums text-slate-900 hover:bg-slate-50 focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500',
                point.Date === highlightedDate && 'bg-blue-50/70 text-blue-800',
                modified && 'text-blue-700',
              )}
              onClick={() => onSelectDate(point.Date)}
            >
              <span className="inline-flex items-center gap-1">
                {point.decision === 'exclude' ? 'Excluded' : valueOrDash(point.acceptedValue)}
                {modified && <PencilLine className="h-3 w-3" aria-label="Modified" />}
              </span>
            </button>
          );
        })}

        {renderLabel('Decision', 'h-11')}
        {data.map(point => {
          const selected = point.Date === highlightedDate;
          const unresolved = point.isOutlier && (
            point.decision === 'unresolved' || point.reviewRequired
          );
          const status = unresolved
            ? 'Review'
            : point.decision === 'accept_suggestion'
              ? 'Suggestion'
              : point.decision === 'keep_observed'
                ? point.isOutlier ? 'Observed' : 'Clean'
                : point.decision === 'custom'
                  ? 'Custom'
                  : point.decision === 'exclude'
                    ? 'Excluded'
                    : point.note ? 'Note' : 'Clean';
          const Icon = unresolved
            ? AlertTriangle
            : point.decision === 'exclude'
              ? Ban
              : point.decision === 'custom' || point.decision === 'accept_suggestion'
                ? PencilLine
                : point.note ? FileText : Check;
          return (
            <button
              key={`status-${point.key}`}
              type="button"
              className={cn(
                'flex h-11 items-center justify-center gap-1 border-r border-t border-slate-100 px-2 text-[11px] font-medium hover:bg-slate-50 focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500',
                unresolved
                  ? 'text-red-700'
                  : ['custom', 'accept_suggestion'].includes(point.decision)
                    ? 'text-blue-700'
                    : point.decision === 'exclude'
                      ? 'text-amber-700'
                      : point.note ? 'text-violet-700' : 'text-slate-400',
                selected && 'bg-blue-50/70',
              )}
              onClick={() => onSelectDate(point.Date)}
            >
              <Icon className="h-3.5 w-3.5" />
              {status}
            </button>
          );
        })}
      </div>
    </div>
  );
};
