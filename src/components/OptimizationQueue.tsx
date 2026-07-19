import { apiFetch } from '@/lib/apiClient';
import React, { useState, useMemo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  XCircle,
  CheckCircle,
  Loader2,
  Clock,
  Ban,
  Trash2,
  AlertTriangle,
  Settings,
  Database,
  FileText,
  SkipForward,
  Info,
  Circle,
  X,
} from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import { useOptimizationStatusContext } from '@/contexts/OptimizationStatusContext';
import { OptimizationStatus, SKUGroup, OptimizationBatch } from '@/hooks/useOptimizationStatus';
import { useToast } from './ui/use-toast';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

// Helper function to format time
const formatTime = (dateString: string) => {
  try {
    const date = new Date(dateString);
    return format(date, 'HH:mm:ss');
  } catch {
    return 'N/A';
  }
};

// Helper function to format date
const formatDate = (dateString: string) => {
  try {
    const date = new Date(dateString);
    return format(date, 'MMM dd, yyyy');
  } catch {
    return 'N/A';
  }
};

// Helper function to get priority info
const getPriorityInfo = (priority: number) => {
  switch (priority) {
    case 1:
      return { text: 'High', className: 'bg-red-100 text-red-800 border-red-200' };
    case 2:
      return { text: 'Medium', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' };
    case 3:
      return { text: 'Low', className: 'bg-green-100 text-green-800 border-green-200' };
    default:
      return { text: 'Normal', className: 'bg-gray-100 text-gray-800 border-gray-200' };
  }
};

// Helper function to get reason display name
const getReasonDisplayName = (reason: string) => {
  const reasonMap: Record<string, string> = {
    'manual_trigger': 'Manual Trigger',
    'csv_upload': 'CSV Upload',
    'data_cleaning': 'Data Cleaning',
    'csv_upload_data_cleaning': 'Data Cleaning',
    'manual_edit_data_cleaning': 'Data Cleaning',
    'ai_optimization': 'AI Optimization',
    'grid_optimization': 'Grid Optimization',
    'batch_optimization': 'Batch Optimization'
  };
  return reasonMap[reason] || reason.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
};

// Helper function to get status display text
const getStatusDisplayText = (status: string) => {
  switch (status) {
    case 'pending':
      return 'Pending';
    case 'running':
      return 'Running';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
    case 'skipped':
      return 'Not run';
    default:
      return status;
  }
};

// Status icon component
const StatusIcon = ({ status }: { status: string }) => {
  switch (status) {
    case 'pending':
      return <Clock className="h-4 w-4 text-yellow-500" />;
    case 'running':
      return <Loader2 className="h-4 w-4 animate-spin text-blue-500" />;
    case 'completed':
      return <CheckCircle className="h-4 w-4 text-green-500" />;
    case 'failed':
      return <XCircle className="h-4 w-4 text-red-500" />;
    case 'cancelled':
      return <Ban className="h-4 w-4 text-gray-500" />;
    case 'skipped':
      return <SkipForward className="h-4 w-4 text-orange-500" />;
    default:
      return <Circle className="h-4 w-4 text-gray-400" />;
  }
};

// Batch card component (replacing SKUGroupCard)
const BatchCard = ({ 
  batch, 
  onCancel, 
  onRetry,
  statusFilter,
}: { 
  batch: OptimizationBatch;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  statusFilter?: string[];
}) => {
  const isActive = batch.isOptimizing;
  const visibleOptimizations = Object.values(batch.optimizations).filter(
    optimization => !statusFilter || statusFilter.includes(optimization.status)
  );

  return (
    <Card className={cn(
      "transition-all duration-200",
      isActive ? "border-blue-200 bg-blue-50/50" : "border-gray-200"
    )}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              {isActive ? (
                <Loader2 className="h-5 w-5 animate-spin text-blue-500" />
              ) : (
                <Database className="h-5 w-5 text-gray-500" />
              )}
              <div>
                <CardTitle className="text-lg font-semibold">
                  {batch.sku}
                  {batch.skuDescription && (
                    <span className="ml-2 text-sm font-normal text-gray-600">
                      - {batch.skuDescription}
                    </span>
                  )}
                </CardTitle>
                <div className="text-sm text-gray-600">
                  {batch.batchTimestamp ? (
                    <span className="font-medium">
                      {formatDate(new Date(batch.batchTimestamp).toISOString())} at {formatTime(new Date(batch.batchTimestamp).toISOString())}
                    </span>
                  ) : (
                    <span className="text-gray-500">No timestamp available</span>
                  )}
                </div>
              </div>
            </div>
            <Badge className={cn('font-semibold', getPriorityInfo(batch.priority).className)}>
              {getPriorityInfo(batch.priority).text}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {/* Progress bar */}
        <div className="mb-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium">Progress</span>
            <span className="text-sm text-gray-600">{batch.progress}%</span>
          </div>
          <Progress value={batch.progress} className="h-2" />
        </div>

        {/* Job status summary */}
        <div className="grid grid-cols-6 gap-4 mb-4">
          <div className="text-center">
            <div className="text-lg font-bold text-blue-600">{batch.pendingJobs}</div>
            <div className="text-xs text-gray-500">Pending</div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold text-blue-600">{batch.runningJobs}</div>
            <div className="text-xs text-gray-500">Running</div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold text-green-600">{batch.completedJobs}</div>
            <div className="text-xs text-gray-500">Completed</div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold text-red-600">{batch.failedJobs}</div>
            <div className="text-xs text-gray-500">Failed</div>
          </div>
          <div className="text-center">
            <div className="flex flex-col items-center">
              <span className="text-lg font-bold text-orange-600 flex items-center gap-1">
                <SkipForward className="h-4 w-4 text-orange-500" />
                {batch.skippedJobs || 0}
              </span>
              <span className="text-xs text-gray-500">Not run</span>
            </div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold text-gray-600">{batch.totalJobs}</div>
            <div className="text-xs text-gray-500">Total</div>
          </div>
        </div>

        {/* Optimizations table */}
        {visibleOptimizations.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-32">Model</TableHead>
                  <TableHead className="w-32">Optimization Reason</TableHead>
                  <TableHead className="w-24">Progress</TableHead>
                  <TableHead className="w-24">Status</TableHead>
                  <TableHead>Explanation</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleOptimizations.map((optimization) => (
                  <TableRow key={optimization.optimizationId}>
                    <TableCell>
                      <div className="text-sm font-medium">{optimization.modelDisplayName}</div>
                      <div className="text-xs text-gray-500">{optimization.modelShortName}</div>
                    </TableCell>
                    <TableCell>
                      <div className="text-sm font-medium">{optimization.methodDisplayName}</div>
                      <div className="text-xs text-gray-500">{getReasonDisplayName(optimization.reason)}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Progress value={optimization.progress} className="h-2 w-16" />
                        <span className="text-sm text-gray-600">{optimization.progress}%</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <StatusIcon status={optimization.status} />
                        <span className="text-sm capitalize">{getStatusDisplayText(optimization.status)}</span>
                        {optimization.status === 'skipped' && (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Info className="h-3 w-3 text-gray-400 cursor-help" />
                              </TooltipTrigger>
                              <TooltipContent>
                                <p className="max-w-xs">
                                  {optimization.error || optimization.eligibility?.explanation
                                    || 'This optimization was skipped automatically because its model requirements were not met.'}
                                </p>
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        )}
                        {optimization.status === 'failed' && (
                          <Button size="sm" variant="outline" onClick={() => onRetry(optimization.optimizationId)}>
                            Retry
                          </Button>
                        )}
                        {(optimization.status === 'pending' || optimization.status === 'running') && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onCancel(optimization.optimizationId)}
                          >
                            Cancel
                          </Button>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <p className={cn(
                        "max-w-md text-xs",
                        optimization.status === 'failed' ? "text-red-700" : "text-gray-600"
                      )}>
                        {optimization.error
                          || optimization.eligibility?.explanation
                          || (optimization.status === 'skipped'
                            ? 'Model requirements were not met.'
                            : '—')}
                      </p>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

interface OptimizationQueueProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  datasetId?: number;
  cycleId?: number;
}

export const OptimizationQueue: React.FC<OptimizationQueueProps> = ({
  isOpen,
  onOpenChange,
}) => {
  const { toast } = useToast();
  const {
    skuGroups,
    activeOptimizations,
    completedOptimizations,
    failedOptimizations,
    skippedOptimizations,
    summary,
    isLoading,
    error,
    cancelOptimization,
    retryOptimization,
    fetchOptimizations,
  } = useOptimizationStatusContext();

  const [activeTab, setActiveTab] = useState('active');
  const [showSkippedInfo, setShowSkippedInfo] = useState(false);
  const [clearingCompleted, setClearingCompleted] = useState(false);
  const [resettingAll, setResettingAll] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const handleClearCompleted = async () => {
    setClearingCompleted(true);
    try {
      const sessionToken = localStorage.getItem('sessionToken');
      const response = await apiFetch('/api/jobs/clear-completed', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({})
      });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || errorData.details || 'Failed to clear completed jobs.');
      }
      const result = await response.json();
      toast({
        title: 'Completed jobs cleared',
        description: `${result.removed || 0} unfinished entries were removed and ${result.dismissed || 0} finalized entries were hidden.`,
      });
      // Refresh the optimization status
      await fetchOptimizations();
    } catch (error) {
      toast({ 
        title: 'Error', 
        description: error instanceof Error ? error.message : 'Unknown error', 
        variant: 'destructive' 
      });
    } finally {
      setClearingCompleted(false);
    }
  };

  const handleResetAll = async () => {
    setConfirmReset(false);
    setResettingAll(true);
    try {
      const sessionToken = localStorage.getItem('sessionToken');
      const response = await apiFetch('/api/jobs/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({})
      });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || errorData.details || 'Failed to reset optimizations.');
      }
      const result = await response.json();
      toast({
        title: 'Optimization queue reset',
        description: `${result.removed || 0} unfinished entries were removed, ${result.dismissed || 0} finalized entries were hidden, and ${result.cancelled || 0} active jobs were cancelled.`,
      });
      await fetchOptimizations();
      onOpenChange(false);
    } catch (error) {
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive'
      });
    } finally {
      setResettingAll(false);
    }
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="flex min-h-[min(560px,calc(100vh-2rem))] max-h-[calc(100vh-2rem)] max-w-6xl grid-rows-none flex-col gap-0 overflow-hidden p-0" forceMount>
        <DialogHeader className="shrink-0 border-b border-slate-200 px-6 py-5 pr-14">
          <DialogTitle className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-700"><Settings className="h-4 w-4" /></span>
            Optimization Queue
          </DialogTitle>
          <DialogDescription>Monitor work by exception. Failed and ineligible evaluations remain visible with their reason.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
              <span className="ml-2">Loading optimizations...</span>
            </div>
          ) : error ? (
            <div className="flex items-center justify-center py-8 text-red-500">
              <AlertTriangle className="h-8 w-8 mr-2" />
              <span>Error loading optimizations: {error}</span>
            </div>
          ) : (
            <>
              {/* Summary stats */}
              <div className="mb-6 grid overflow-hidden rounded-xl border border-slate-200 bg-white sm:grid-cols-5 sm:divide-x">
                <div className="p-4">
                    <div className="flex items-center gap-2">
                      <Loader2 className="h-4 w-4 text-blue-500" />
                      <span className="text-sm text-gray-600">Active</span>
                    </div>
                    <div className="text-2xl font-bold text-blue-600">
                      {summary.pending + summary.running}
                    </div>
                </div>
                <div className="border-t p-4 sm:border-t-0">
                    <div className="flex items-center gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500" />
                      <span className="text-sm text-gray-600">Completed</span>
                    </div>
                    <div className="text-2xl font-bold text-green-600">
                      {summary.completed}
                    </div>
                </div>
                <div className="border-t p-4 sm:border-t-0">
                    <div className="flex items-center gap-2">
                      <SkipForward className="h-4 w-4 text-orange-500" />
                      <span className="text-sm text-gray-600">Not run</span>
                    </div>
                    <div className="text-2xl font-bold text-orange-600">
                      {summary.skipped || 0}
                    </div>
                </div>
                <div className="border-t p-4 sm:border-t-0">
                    <div className="flex items-center gap-2">
                      <XCircle className="h-4 w-4 text-red-500" />
                      <span className="text-sm text-gray-600">Failed</span>
                    </div>
                    <div className="text-2xl font-bold text-red-600">
                      {summary.failed}
                    </div>
                </div>
                <div className="border-t p-4 sm:border-t-0">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-gray-500" />
                      <span className="text-sm text-gray-600">Total</span>
                    </div>
                    <div className="text-2xl font-bold text-gray-600">
                      {summary.total}
                    </div>
                </div>
              </div>

              {/* Overall progress */}
              {summary.total > 0 && (
                <div className="mb-6">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium">Overall Progress</span>
                    <span className="text-sm text-gray-600">{summary.progress}%</span>
                  </div>
                  <Progress value={summary.progress} className="h-3" />
                </div>
              )}

              {/* Tabs */}
              <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1">
                <TabsList className="grid w-full grid-cols-4">
                  <TabsTrigger value="active" className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4" />
                    Active ({summary.pending + summary.running})
                  </TabsTrigger>
                  <TabsTrigger value="completed" className="flex items-center gap-2">
                    <CheckCircle className="h-4 w-4" />
                    Completed ({summary.completed})
                  </TabsTrigger>
                  <TabsTrigger value="skipped" className="flex items-center gap-2">
                    <SkipForward className="h-4 w-4" />
                    Not run ({summary.skipped})
                  </TabsTrigger>
                  <TabsTrigger value="failed" className="flex items-center gap-2">
                    <XCircle className="h-4 w-4" />
                    Failed ({summary.failed})
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="active" className="mt-4">
                  <div className="space-y-4 max-h-96 overflow-y-auto">
                    {activeOptimizations.length === 0 ? (
                      <div className="text-center py-8 text-gray-500">
                        No active optimizations
                      </div>
                    ) : (
                      activeOptimizations.map((batch, index) => (
                        <BatchCard
                          key={`active-${batch.batchId}-${index}`}
                          batch={batch}
                          onCancel={cancelOptimization}
                          onRetry={retryOptimization}
                          statusFilter={['pending', 'running']}
                        />
                      ))
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="completed" className="mt-4">
                  <div className="space-y-4 max-h-96 overflow-y-auto">
                    {completedOptimizations.length === 0 ? (
                      <div className="text-center py-8 text-gray-500">
                        No completed optimizations
                      </div>
                    ) : (
                      completedOptimizations.map((batch, index) => (
                        <BatchCard
                          key={`completed-${batch.batchId}-${index}`}
                          batch={batch}
                          onCancel={cancelOptimization}
                          onRetry={retryOptimization}
                          statusFilter={['completed']}
                        />
                      ))
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="skipped" className="mt-4">
                  <div className="mb-4">
                    {!showSkippedInfo && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowSkippedInfo(true)}
                        className="text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                      >
                        <Info className="h-4 w-4 mr-2" />
                        Why some optimizations were not run
                      </Button>
                    )}
                    
                    {showSkippedInfo && (
                      <div className="mt-3 p-3 bg-blue-50 border border-blue-200 rounded-lg relative">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setShowSkippedInfo(false)}
                          className="absolute top-2 right-2 h-6 w-6 p-0 text-gray-500 hover:text-gray-700 hover:bg-blue-100"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                        <div className="flex items-start gap-2 pr-8">
                          <Info className="h-4 w-4 text-blue-600 mt-0.5 flex-shrink-0" />
                          <div className="text-sm text-blue-800">
                            <p className="font-medium mb-1">Why these optimizations were not run</p>
                            <p>
                              These jobs were requested but not run because the selected model's
                              requirements were not met—for example, the SKU may not have enough
                              history. They finish automatically and do not block the batch.
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="space-y-4 max-h-96 overflow-y-auto">
                    {skippedOptimizations.length === 0 ? (
                      <div className="text-center py-8 text-gray-500">
                        No optimizations were excluded by model requirements
                      </div>
                    ) : (
                      skippedOptimizations.map((batch, index) => (
                        <BatchCard
                          key={`skipped-${batch.batchId}-${index}`}
                          batch={batch}
                          onCancel={cancelOptimization}
                          onRetry={retryOptimization}
                          statusFilter={['skipped']}
                        />
                      ))
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="failed" className="mt-4">
                  <div className="space-y-4 max-h-96 overflow-y-auto">
                    {failedOptimizations.length === 0 ? (
                      <div className="text-center py-8 text-gray-500">
                        No failed optimizations
                      </div>
                    ) : (
                      failedOptimizations.map((batch, index) => (
                        <BatchCard
                          key={`failed-${batch.batchId}-${index}`}
                          batch={batch}
                          onCancel={cancelOptimization}
                          onRetry={retryOptimization}
                          statusFilter={['failed']}
                        />
                      ))
                    )}
                  </div>
                </TabsContent>
              </Tabs>

              <DialogFooter className="sticky bottom-0 mt-5 flex border-t border-slate-200 bg-white/95 py-4 backdrop-blur sm:justify-between">
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={handleClearCompleted}
                    disabled={completedOptimizations.length === 0 || clearingCompleted || resettingAll}
                  >
                    {clearingCompleted
                      ? <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      : <Trash2 className="h-4 w-4 mr-2" />}
                    {clearingCompleted ? 'Clearing…' : 'Clear Completed'}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setConfirmReset(true)}
                    disabled={skuGroups.length === 0 || resettingAll || clearingCompleted}
                  >
                    {resettingAll
                      ? <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      : <Ban className="h-4 w-4 mr-2" />}
                    {resettingAll ? 'Resetting…' : 'Reset All'}
                  </Button>
                </div>
                <Button onClick={() => onOpenChange(false)}>
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </div>
      </DialogContent>
      </Dialog>
      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset the optimization queue?</AlertDialogTitle>
            <AlertDialogDescription>
              Unfinished entries will be removed, active work will be cancelled, and terminal entries will be dismissed. Finalized forecasts remain protected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep queue</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleResetAll()}>Reset queue</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
