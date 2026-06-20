import React from 'react';
import { AlertTriangle, CheckCircle2, CircleDashed, HeartPulse } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { SetupHealthItem } from '../setupHealth';

const appearance = {
  complete: {
    icon: CheckCircle2,
    className: 'border-green-200 bg-green-50 text-green-800',
    label: 'Ready',
  },
  warning: {
    icon: AlertTriangle,
    className: 'border-amber-200 bg-amber-50 text-amber-800',
    label: 'Optional',
  },
  incomplete: {
    icon: CircleDashed,
    className: 'border-slate-200 bg-slate-50 text-slate-700',
    label: 'Needs attention',
  },
};

export const SetupHealthSummary: React.FC<{
  items: SetupHealthItem[];
  onEdit?: (stepIndex: number) => void;
  compact?: boolean;
}> = ({ items, onEdit, compact = false }) => {
  const readyCount = items.filter(item => item.status === 'complete').length;
  return (
    <section className="rounded-lg border bg-white p-4" aria-label="Setup health">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <HeartPulse className="h-5 w-5 text-blue-600" />
          <div>
            <h3 className="font-semibold">Setup health</h3>
            <p className="text-xs text-slate-500">
              {readyCount} of {items.length} checks ready
            </p>
          </div>
        </div>
      </div>
      <div className={compact ? 'space-y-2' : 'grid gap-3 sm:grid-cols-2'}>
        {items.map(item => {
          const config = appearance[item.status];
          const Icon = config.icon;
          return (
            <div key={item.key} className={`rounded-md border p-3 ${config.className}`}>
              <div className="flex items-start gap-2">
                <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{item.title}</span>
                    <span className="text-[11px] uppercase tracking-wide">{config.label}</span>
                  </div>
                  <p className="mt-1 text-xs opacity-80">{item.detail}</p>
                  {onEdit && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="mt-1 h-auto p-0 text-current"
                      onClick={() => onEdit(item.stepIndex)}
                    >
                      Review
                    </Button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
