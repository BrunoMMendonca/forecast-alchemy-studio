import React from 'react';
import { AlertTriangle, Expand, MoveHorizontal, PencilLine } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CleaningInspector, CleaningSaveState } from '@/components/CleaningInspector';
import { CleaningChartPoint, OutlierChart } from '@/components/OutlierChart';
import { OutlierDataPoint, OutlierDataTable } from '@/components/OutlierDataTable';
import { cn } from '@/lib/utils';

interface CleaningWorkbenchProps {
  selectedSKU: string;
  description?: string;
  chartData: CleaningChartPoint[];
  periodData: OutlierDataPoint[];
  selectedDataPoint?: OutlierDataPoint;
  highlightedDate?: string;
  draftValue: string;
  draftNote: string;
  saveState: CleaningSaveState;
  saveError?: string;
  exceptionPosition: number;
  exceptionCount: number;
  modifiedCount: number;
  canUndo: boolean;
  expanded?: boolean;
  onSelectDate: (date: string) => void;
  onValueChange: (value: string) => void;
  onNoteChange: (note: string) => void;
  onPreviousException: () => void;
  onNextException: () => void;
  onRestoreOriginal: () => void;
  onUndo: () => void;
  onExpand?: () => void;
}

export const CleaningWorkbench: React.FC<CleaningWorkbenchProps> = ({
  selectedSKU,
  description,
  chartData,
  periodData,
  selectedDataPoint,
  highlightedDate,
  draftValue,
  draftNote,
  saveState,
  saveError,
  exceptionPosition,
  exceptionCount,
  modifiedCount,
  canUndo,
  expanded = false,
  onSelectDate,
  onValueChange,
  onNoteChange,
  onPreviousException,
  onNextException,
  onRestoreOriginal,
  onUndo,
  onExpand,
}) => {
  const timelineMinWidth = Math.max(760, 88 + periodData.length * 84);
  const timelineRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef({ pointerId: -1, startX: 0, startScrollLeft: 0, moved: false });
  const suppressChartClickUntilRef = React.useRef(0);
  const [isDragging, setIsDragging] = React.useState(false);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    const viewport = timelineRef.current;
    if (event.button !== 0 || !viewport || !target.closest('[data-cleaning-chart]')) return;

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: viewport.scrollLeft,
      moved: false,
    };
    viewport.setPointerCapture(event.pointerId);
    setIsDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const viewport = timelineRef.current;
    const drag = dragRef.current;
    if (!viewport || drag.pointerId !== event.pointerId) return;

    const distance = event.clientX - drag.startX;
    if (Math.abs(distance) > 4) drag.moved = true;
    if (!drag.moved) return;

    event.preventDefault();
    viewport.scrollLeft = drag.startScrollLeft - distance;
  };

  const finishDragging = (event: React.PointerEvent<HTMLDivElement>) => {
    const viewport = timelineRef.current;
    const drag = dragRef.current;
    if (drag.pointerId !== event.pointerId) return;

    if (drag.moved) suppressChartClickUntilRef.current = Date.now() + 180;
    if (viewport?.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
    dragRef.current.pointerId = -1;
    setIsDragging(false);
  };

  const handleChartDateClick = (date: string) => {
    if (Date.now() < suppressChartClickUntilRef.current) return;
    onSelectDate(date);
  };

  React.useEffect(() => {
    const viewport = timelineRef.current;
    if (!viewport || !highlightedDate) return;
    const period = Array.from(viewport.querySelectorAll<HTMLElement>('[data-period-date]'))
      .find(element => element.dataset.periodDate === highlightedDate);
    if (!period) return;

    const viewportBounds = viewport.getBoundingClientRect();
    const periodBounds = period.getBoundingClientRect();
    const stickyLabelWidth = 88;
    const leftBoundary = viewportBounds.left + stickyLabelWidth;
    const rightBoundary = viewportBounds.right;
    if (periodBounds.left < leftBoundary) {
      viewport.scrollBy({ left: periodBounds.left - leftBoundary, behavior: 'smooth' });
    } else if (periodBounds.right > rightBoundary) {
      viewport.scrollBy({ left: periodBounds.right - rightBoundary, behavior: 'smooth' });
    }
  }, [highlightedDate]);

  return (
    <section className={cn('enterprise-surface overflow-hidden', expanded && 'flex min-h-0 flex-1 flex-col rounded-none border-0 shadow-none')} aria-labelledby="cleaning-workbench-title">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
        <div>
          <p className="enterprise-kicker">Data quality decision</p>
          <h2 id="cleaning-workbench-title" className="mt-1 text-xl font-semibold tracking-tight text-slate-950">Cleaning workbench</h2>
          <p className="mt-1 text-sm text-slate-500">
            <span className="font-medium text-slate-700">{selectedSKU}</span>
            {description ? ` · ${description}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="gap-1 border-red-200 bg-red-50 text-red-700">
            <AlertTriangle className="h-3.5 w-3.5" /> {exceptionCount} to review
          </Badge>
          <Badge variant="outline" className="gap-1 border-blue-200 bg-blue-50 text-blue-700">
            <PencilLine className="h-3.5 w-3.5" /> {modifiedCount} changed
          </Badge>
          {onExpand && (
            <Button type="button" size="sm" variant="outline" onClick={onExpand} aria-label="Open cleaning workbench full screen">
              <Expand className="mr-1.5 h-3.5 w-3.5" /> Full screen
            </Button>
          )}
        </div>
      </header>

      <div className={cn('grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_22rem]', expanded && 'min-h-0 flex-1 overflow-y-auto')}>
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Observed and cleaned demand</h3>
              <p className="mt-0.5 text-xs text-slate-500">Select any chart point or period column to inspect it.</p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <MoveHorizontal className="h-4 w-4 text-slate-500" />
              Drag the chart or use the scrollbar below the table
            </div>
          </div>

          <div
            ref={timelineRef}
            className="overflow-x-scroll overscroll-x-contain"
            data-cleaning-timeline
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDragging}
            onPointerCancel={finishDragging}
          >
            <div className="min-w-full" style={{ width: timelineMinWidth }}>
              <div className="flex items-center gap-5 border-b border-slate-100 px-4 py-2 text-[11px] font-medium text-slate-500">
                <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 bg-slate-400" /> Observed</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 bg-blue-600" /> Cleaned</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-red-100" /> Needs review</span>
              </div>
              <div
                data-cleaning-chart
                className={cn('touch-pan-y select-none', isDragging ? 'cursor-grabbing' : 'cursor-grab')}
              >
                <OutlierChart
                  data={chartData}
                  selectedSKU={selectedSKU}
                  onDateClick={handleChartDateClick}
                  highlightedDate={highlightedDate}
                  height={expanded ? 390 : 300}
                />
              </div>
              <OutlierDataTable
                data={periodData}
                highlightedDate={highlightedDate}
                onSelectDate={onSelectDate}
              />
            </div>
          </div>
        </div>

        <CleaningInspector
          dataPoint={selectedDataPoint}
          value={draftValue}
          note={draftNote}
          saveState={saveState}
          saveError={saveError}
          exceptionPosition={exceptionPosition}
          exceptionCount={exceptionCount}
          canUndo={canUndo}
          onValueChange={onValueChange}
          onNoteChange={onNoteChange}
          onPreviousException={onPreviousException}
          onNextException={onNextException}
          onRestoreOriginal={onRestoreOriginal}
          onUndo={onUndo}
        />
      </div>
    </section>
  );
};
