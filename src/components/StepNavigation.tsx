import React from 'react';
import { BarChart3, CheckSquare, Database, Settings2, Sparkles, Wand2, Icon, type LucideProps } from 'lucide-react';
import { broom } from '@lucide/lab';
import { cn } from '@/lib/utils';
import { useLocation } from 'react-router-dom';

interface StepNavigationProps {
  currentStep: number;
  onStepClick: (stepIndex: number) => void;
  uploadSummary: { skuCount: number; dateRange: [string, string]; totalPeriods: number } | null;
  forecastResultsLength: number;
  unrestrictedAdmin?: boolean;
}

const steps = [
  { name: 'Datasets', icon: Database },
  { name: 'Clean', icon: (props: LucideProps) => <Icon iconNode={broom} {...props} /> },
  { name: 'Explore', icon: BarChart3 },
  { name: 'Configure', icon: Settings2 },
  { name: 'Optimize', icon: Wand2 },
  { name: 'Review', icon: Sparkles },
  { name: 'Finalize', icon: CheckSquare },
];

export const StepNavigation: React.FC<StepNavigationProps> = ({
  currentStep,
  onStepClick,
  uploadSummary,
  forecastResultsLength,
  unrestrictedAdmin = false,
}) => {
  const location = useLocation();
  if (location.pathname !== '/forecast') return null;

  const hasData = Boolean(uploadSummary?.skuCount);

  return (
    <nav className="mx-auto mb-5 max-w-7xl overflow-x-auto px-4" aria-label="Forecast workflow">
      <div className="flex min-w-max items-center rounded-xl border bg-white p-2 shadow-sm">
        {steps.map((step, index) => {
          const StepIcon = step.icon;
          const disabled = !unrestrictedAdmin && (
            (index > 0 && !hasData) || (index === 6 && forecastResultsLength === 0)
          );
          const current = index === currentStep;
          const completed = index < currentStep;
          return (
            <React.Fragment key={step.name}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => !disabled && onStepClick(index)}
                className={cn(
                  'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  current && 'bg-slate-900 text-white',
                  completed && !current && 'text-blue-700 hover:bg-blue-50',
                  !current && !completed && !disabled && 'text-slate-600 hover:bg-slate-100',
                  disabled && 'cursor-not-allowed text-slate-300'
                )}
              >
                <StepIcon className="h-4 w-4" />
                {step.name}
              </button>
              {index < steps.length - 1 && <div className="mx-1 h-px w-4 bg-slate-200" />}
            </React.Fragment>
          );
        })}
      </div>
    </nav>
  );
};
