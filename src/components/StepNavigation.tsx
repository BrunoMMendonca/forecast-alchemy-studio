import React from 'react';
import {
  BarChart3,
  Check,
  CheckSquare,
  Database,
  Icon,
  Settings2,
  Sparkles,
  Wand2,
  type LucideProps,
} from 'lucide-react';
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
  { name: 'Datasets', description: 'Choose source data', icon: Database },
  { name: 'Clean', description: 'Resolve data quality', icon: (props: LucideProps) => <Icon iconNode={broom} {...props} /> },
  { name: 'Explore', description: 'Understand demand', icon: BarChart3 },
  { name: 'Configure', description: 'Set forecast design', icon: Settings2 },
  { name: 'Optimize', description: 'Evaluate models', icon: Wand2 },
  { name: 'Review', description: 'Approve exceptions', icon: Sparkles },
  { name: 'Finalize', description: 'Lock and export', icon: CheckSquare },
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
  const progress = Math.round(((currentStep + 1) / steps.length) * 100);
  const isDisabled = (index: number) => !unrestrictedAdmin && (
    (index > 0 && !hasData) || (index === 6 && forecastResultsLength === 0)
  );

  const renderStep = (step: typeof steps[number], index: number, mobile = false) => {
    const StepIcon = step.icon;
    const disabled = isDisabled(index);
    const current = index === currentStep;
    const completed = index < currentStep;
    return (
      <button
        key={step.name}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && onStepClick(index)}
        aria-current={current ? 'step' : undefined}
        title={disabled ? (hasData ? 'Complete review before finalizing' : 'Choose a dataset first') : step.description}
        className={cn(
          mobile
            ? 'flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium'
            : 'group relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors',
          current && 'bg-blue-50 text-blue-800',
          completed && !current && 'text-slate-700 hover:bg-slate-50',
          !current && !completed && !disabled && 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
          disabled && 'cursor-not-allowed text-slate-300'
        )}
      >
        <span className={cn(
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors',
          current && 'border-blue-200 bg-white text-blue-700 shadow-sm',
          completed && !current && 'border-emerald-200 bg-emerald-50 text-emerald-700',
          !current && !completed && !disabled && 'border-slate-200 bg-white text-slate-500',
          disabled && 'border-slate-100 bg-slate-50 text-slate-300'
        )}>
          {completed ? <Check className="h-4 w-4" /> : <StepIcon className="h-4 w-4" />}
        </span>
        <span className={mobile ? 'whitespace-nowrap' : 'min-w-0 flex-1'}>
          <span className="block text-sm font-medium leading-4">{step.name}</span>
          {!mobile && <span className="mt-1 block text-xs font-normal text-slate-500">{step.description}</span>}
        </span>
        {!mobile && current && <span className="absolute inset-y-2 -right-px w-0.5 rounded-full bg-blue-600" />}
      </button>
    );
  };

  return (
    <>
      <aside
        className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex"
        aria-label="Forecast workflow"
        data-workflow-navigation
      >
        <div className="border-b border-slate-100 px-5 py-5">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">Forecast workflow</p>
          <div className="mt-3 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">Step {currentStep + 1} of {steps.length}</span>
            <span className="text-slate-500">{progress}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-blue-600 transition-[width] duration-300" style={{ width: `${progress}%` }} />
          </div>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Forecast workflow">
          {steps.map((step, index) => renderStep(step, index))}
        </nav>
        <div className="border-t border-slate-100 p-4 text-xs leading-5 text-slate-500">
          Your work is saved as you move through the workflow.
        </div>
      </aside>

      <nav
        className="sticky top-0 z-20 flex w-full gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 lg:hidden"
        aria-label="Forecast workflow"
        data-workflow-navigation
      >
        {steps.map((step, index) => renderStep(step, index, true))}
      </nav>
    </>
  );
};
