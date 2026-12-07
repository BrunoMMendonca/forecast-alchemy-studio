import React, { useMemo, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  CircleDot,
  Database,
  Eye,
  FileWarning,
  ListChecks,
  ShieldAlert,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { ForecastCycle } from '@/types/forecastCycle';
import type { SKUGroup } from '@/hooks/useOptimizationStatus';

export type ExceptionSeverity = 'critical' | 'warning' | 'info';
export type ExceptionArea =
  | 'datasets'
  | 'clean'
  | 'configure'
  | 'optimize'
  | 'review'
  | 'finalize';

export interface ExceptionItem {
  id: string;
  title: string;
  description: string;
  area: ExceptionArea;
  severity: ExceptionSeverity;
  stepIndex: number;
  actionLabel: string;
}

interface ExceptionCenterProps {
  compact?: boolean;
  activeCycle: ForecastCycle | null;
  activeSalesZoneId?: number | null;
  currentStep: number;
  processedDataInfo?: {
    datasetId?: number;
    salesZoneId?: number | null;
    summary?: { skuCount?: number } | null;
  } | null;
  skuGroups: SKUGroup[];
  forecastResultsLength: number;
  isOptimizing?: boolean;
  onNavigateToStep: (stepIndex: number) => void;
  onOpenQueue: () => void;
}

const stepNames: Record<ExceptionArea, string> = {
  datasets: 'Datasets',
  clean: 'Clean',
  configure: 'Configure',
  optimize: 'Optimize',
  review: 'Review',
  finalize: 'Finalize',
};

const severityStyles: Record<ExceptionSeverity, string> = {
  critical: 'border-red-200 bg-red-50 text-red-900',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  info: 'border-blue-200 bg-blue-50 text-blue-900',
};

const severityDotStyles: Record<ExceptionSeverity, string> = {
  critical: 'bg-red-500',
  warning: 'bg-amber-500',
  info: 'bg-blue-500',
};

const areaIcons: Record<ExceptionArea, React.ComponentType<{ className?: string }>> = {
  datasets: Database,
  clean: ListChecks,
  configure: FileWarning,
  optimize: Wand2,
  review: Sparkles,
  finalize: Eye,
};

const zoneLabel = (zone: ForecastCycle['zones'][number]) => zone.salesZoneName || `Sales zone ${zone.salesZoneId}`;

const buildExceptionItems = ({
  activeCycle,
  activeSalesZoneId,
  processedDataInfo,
  skuGroups,
  forecastResultsLength,
  isOptimizing,
}: Omit<ExceptionCenterProps, 'currentStep' | 'onNavigateToStep' | 'onOpenQueue'>): ExceptionItem[] => {
  const items: ExceptionItem[] = [];

  if (!processedDataInfo?.datasetId) {
    items.push({
      id: 'dataset:not-selected',
      title: 'No dataset workspace selected',
      description: 'Open a dataset or import a CSV before cleaning, optimization, review, and finalization.',
      area: 'datasets',
      severity: 'info',
      stepIndex: 0,
      actionLabel: 'Go to datasets',
    });
    return items;
  }

  if (!activeCycle) {
    items.push({
      id: 'cycle:not-selected',
      title: 'No forecast cycle selected',
      description: 'Select or create the recurring cycle this dataset version should feed.',
      area: 'datasets',
      severity: 'warning',
      stepIndex: 0,
      actionLabel: 'Choose cycle',
    });
    return items;
  }

  const zones = activeCycle.zones || [];
  const includedZones = zones.filter(zone => zone.status !== 'excluded');
  const activeZone = activeSalesZoneId
    ? includedZones.find(zone => zone.salesZoneId === activeSalesZoneId)
    : undefined;

  zones
    .filter(zone => zone.status !== 'excluded' && !zone.datasetVersionId)
    .forEach(zone => {
      items.push({
        id: `zone:${zone.cycleZoneId}:missing-version`,
        title: `${zoneLabel(zone)} has no dataset version`,
        description: 'This zone is included in the cycle, but no approved dataset version is selected.',
        area: 'datasets',
        severity: 'critical',
        stepIndex: 0,
        actionLabel: 'Review datasets',
      });
    });

  zones
    .filter(zone => zone.status === 'stale' || (zone.staleSkus?.length || 0) > 0)
    .forEach(zone => {
      const staleSkuCount = zone.staleSkus?.length || 0;
      items.push({
        id: `zone:${zone.cycleZoneId}:stale`,
        title: `${zoneLabel(zone)} has stale work`,
        description: staleSkuCount > 0
          ? `${staleSkuCount} SKU${staleSkuCount === 1 ? '' : 's'} changed and need re-optimization.`
          : 'Data, cleaning, or forecast settings changed after the last optimization.',
        area: 'optimize',
        severity: 'warning',
        stepIndex: 4,
        actionLabel: 'Run optimization',
      });
    });

  const cycleGroups = skuGroups.flatMap(group =>
    Object.values(group.batches || {}).filter(batch => batch.cycleId === activeCycle.id)
  );
  const failedJobs = cycleGroups.reduce((total, batch) => total + batch.failedJobs, 0);
  const notRunJobs = cycleGroups.reduce((total, batch) => total + (batch.skippedJobs || 0), 0);
  const activeJobs = cycleGroups.reduce((total, batch) => total + batch.pendingJobs + batch.runningJobs, 0);
  const completedJobs = cycleGroups.reduce((total, batch) => total + batch.completedJobs, 0);

  if (failedJobs > 0) {
    items.push({
      id: `cycle:${activeCycle.id}:failed-optimization`,
      title: `${failedJobs} optimization job${failedJobs === 1 ? '' : 's'} failed`,
      description: 'Open the queue to inspect the failed model/SKU combinations and retry where useful.',
      area: 'optimize',
      severity: 'critical',
      stepIndex: 4,
      actionLabel: 'Open queue',
    });
  }

  if (notRunJobs > 0) {
    items.push({
      id: `cycle:${activeCycle.id}:not-run-optimization`,
      title: `${notRunJobs} optimization job${notRunJobs === 1 ? '' : 's'} not run`,
      description: 'These jobs were automatically skipped because the SKU/model was not eligible. The queue explains why.',
      area: 'optimize',
      severity: 'info',
      stepIndex: 4,
      actionLabel: 'Open queue',
    });
  }

  if (activeZone && ['ready', 'stale', 'optimizing'].includes(activeZone.status) && !isOptimizing && completedJobs === 0) {
    items.push({
      id: `zone:${activeZone.cycleZoneId}:optimization-needed`,
      title: `${zoneLabel(activeZone)} needs optimization`,
      description: 'Run model optimization before asking reviewers to approve forecast decisions.',
      area: 'optimize',
      severity: 'warning',
      stepIndex: 4,
      actionLabel: 'Optimize',
    });
  }

  if (activeJobs > 0) {
    items.push({
      id: `cycle:${activeCycle.id}:optimization-running`,
      title: `${activeJobs} optimization job${activeJobs === 1 ? '' : 's'} still active`,
      description: 'Review and finalization should wait until the queue finishes or is cancelled.',
      area: 'optimize',
      severity: 'info',
      stepIndex: 4,
      actionLabel: 'View progress',
    });
  }

  if (activeZone?.status === 'review' && forecastResultsLength === 0) {
    items.push({
      id: `zone:${activeZone.cycleZoneId}:review-needed`,
      title: `${zoneLabel(activeZone)} needs forecast decisions`,
      description: 'Review recommendations and accept or override model choices before finalization.',
      area: 'review',
      severity: 'warning',
      stepIndex: 5,
      actionLabel: 'Review decisions',
    });
  }

  const unfinalizedZones = includedZones.filter(zone =>
    zone.datasetVersionId && !['finalized', 'draft'].includes(zone.status)
  );
  if (unfinalizedZones.length > 0) {
    items.push({
      id: `cycle:${activeCycle.id}:unfinalized-zones`,
      title: `${unfinalizedZones.length} zone${unfinalizedZones.length === 1 ? '' : 's'} not finalized`,
      description: 'The cycle stays open until every included zone is finalized or explicitly excluded.',
      area: 'finalize',
      severity: activeZone?.status === 'review' ? 'warning' : 'info',
      stepIndex: activeZone?.status === 'review' ? 6 : 5,
      actionLabel: activeZone?.status === 'review' ? 'Finalize zone' : 'Review zones',
    });
  }

  return items;
};

export const ExceptionCenter: React.FC<ExceptionCenterProps> = ({
  compact = false,
  activeCycle,
  activeSalesZoneId,
  currentStep,
  processedDataInfo,
  skuGroups,
  forecastResultsLength,
  isOptimizing,
  onNavigateToStep,
  onOpenQueue,
}) => {
  const [open, setOpen] = useState(false);
  const exceptions = useMemo(() => buildExceptionItems({
    activeCycle,
    activeSalesZoneId,
    processedDataInfo,
    skuGroups,
    forecastResultsLength,
    isOptimizing,
  }), [
    activeCycle,
    activeSalesZoneId,
    processedDataInfo,
    skuGroups,
    forecastResultsLength,
    isOptimizing,
  ]);

  const criticalCount = exceptions.filter(item => item.severity === 'critical').length;
  const warningCount = exceptions.filter(item => item.severity === 'warning').length;
  const currentStepExceptions = exceptions.filter(item => item.stepIndex === currentStep);
  const badgeTone = criticalCount > 0
    ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
    : warningCount > 0
      ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
      : exceptions.length > 0
        ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
        : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100';

  const handleAction = (item: ExceptionItem) => {
    if (item.area === 'optimize' && item.actionLabel.toLowerCase().includes('queue')) {
      onOpenQueue();
    } else {
      onNavigateToStep(item.stepIndex);
    }
    setOpen(false);
  };

  return (
    <>
      <div className="flex flex-col items-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={`h-9 gap-2 ${badgeTone}`}
          onClick={() => setOpen(true)}
          aria-label="Open exception center"
        >
          {exceptions.length === 0 ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <BellRing className="h-4 w-4" />
          )}
          <span className={compact ? 'hidden xl:inline' : ''}>
            {exceptions.length === 0 ? 'No exceptions' : 'Exceptions'}
          </span>
          {exceptions.length > 0 && (
            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-900 px-1.5 text-[10px] font-semibold text-white">
              {exceptions.length > 99 ? '99+' : exceptions.length}
            </span>
          )}
        </Button>
        {!compact && currentStepExceptions.length > 0 && (
          <div className="max-w-xs rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs text-amber-900 shadow-sm">
            <span className="font-medium">This step has {currentStepExceptions.length} exception{currentStepExceptions.length === 1 ? '' : 's'}.</span>
            {' '}Open the center to resolve the next one.
          </div>
        )}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-slate-700" />
              Exception Center
            </DialogTitle>
          </DialogHeader>

          <div className="grid gap-3 sm:grid-cols-3">
            <Card>
              <CardContent className="p-4">
                <p className="text-sm text-slate-500">Critical</p>
                <p className="text-2xl font-semibold text-red-600">{criticalCount}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-sm text-slate-500">Warnings</p>
                <p className="text-2xl font-semibold text-amber-600">{warningCount}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-sm text-slate-500">Informational</p>
                <p className="text-2xl font-semibold text-blue-600">
                  {exceptions.length - criticalCount - warningCount}
                </p>
              </CardContent>
            </Card>
          </div>

          {exceptions.length === 0 ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-8 text-center text-emerald-900">
              <CheckCircle2 className="mx-auto mb-3 h-9 w-9" />
              <h3 className="font-semibold">No exceptions need attention</h3>
              <p className="mt-1 text-sm">Everything visible in this workspace is either healthy, completed, or waiting for normal user choice.</p>
            </div>
          ) : (
            <ScrollArea className="max-h-[55vh] pr-3">
              <div className="space-y-3">
                {exceptions.map(item => {
                  const AreaIcon = areaIcons[item.area];
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-4 ${severityStyles[item.severity]}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex min-w-0 gap-3">
                          <div className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${severityDotStyles[item.severity]}`} />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-semibold">{item.title}</h3>
                              <Badge variant="outline" className="bg-white/70">
                                <AreaIcon className="mr-1 h-3 w-3" />
                                {stepNames[item.area]}
                              </Badge>
                            </div>
                            <p className="mt-1 text-sm opacity-90">{item.description}</p>
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="bg-white"
                          onClick={() => handleAction(item)}
                        >
                          {item.actionLabel}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          )}

          {exceptions.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border bg-slate-50 p-3 text-sm text-slate-600">
              <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
              <p>
                Management by exception means ordinary healthy items stay quiet. This center only calls out work that blocks,
                risks, or explains why the next step is not ready.
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};

export { buildExceptionItems };
