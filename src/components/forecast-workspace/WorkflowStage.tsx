import React from 'react';
import { Loader2, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface WorkflowStageProps {
  step: string;
  title: string;
  description: string;
  icon: LucideIcon | React.ComponentType<{ className?: string }>;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  contentClassName?: string;
  flush?: boolean;
}

export const WorkflowStage: React.FC<WorkflowStageProps> = ({
  step,
  title,
  description,
  icon: StageIcon,
  meta,
  actions,
  footer,
  children,
  contentClassName,
  flush = false,
}) => {
  const titleId = React.useId();

  return (
  <section className="space-y-5" data-workflow-stage aria-labelledby={titleId}>
    <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 gap-3.5">
        <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-blue-100 bg-blue-50 text-blue-700">
          <StageIcon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="enterprise-kicker">{step}</span>
            {meta}
          </div>
          <h1 id={titleId} className="enterprise-page-title mt-1">{title}</h1>
          <p className="enterprise-page-description">{description}</p>
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2 sm:pt-1">{actions}</div>}
    </header>

    <div className="enterprise-surface overflow-hidden">
      {footer && <div className="enterprise-action-bar top-0 border-b border-t-0">{footer}</div>}
      <div className={cn(!flush && 'p-4 sm:p-6', contentClassName)}>{children}</div>
    </div>
  </section>
  );
};

interface WorkspaceStateProps {
  icon: LucideIcon | React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
  loading?: boolean;
}

export const WorkspaceState: React.FC<WorkspaceStateProps> = ({
  icon: StateIcon,
  title,
  description,
  action,
  loading = false,
}) => (
  <div className="enterprise-surface flex min-h-72 flex-col items-center justify-center px-6 py-12 text-center">
    <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
      {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <StateIcon className="h-5 w-5" />}
    </span>
    <h2 className="mt-4 text-base font-semibold text-slate-950">{title}</h2>
    <p className="mt-1.5 max-w-lg text-sm leading-6 text-slate-600">{description}</p>
    {action && <div className="mt-5">{action}</div>}
  </div>
);
