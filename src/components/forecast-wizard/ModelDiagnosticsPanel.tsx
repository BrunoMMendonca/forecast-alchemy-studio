import React from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

interface ModelDiagnosticsPanelProps {
  diagnostics?: any;
}

const number = (value: unknown, digits = 2) =>
  Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : 'Not available';
const percent = (value: unknown) =>
  Number.isFinite(Number(value)) ? `${(Number(value) * 100).toFixed(1)}%` : 'Not available';

export const ModelDiagnosticsPanel: React.FC<ModelDiagnosticsPanelProps> = ({ diagnostics }) => {
  if (!diagnostics?.available) {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
        <div>
          <p className="font-medium">Diagnostics unavailable</p>
          <p className="text-sm">
            {diagnostics?.unavailableReason || 'Run optimization to create a canonical backtest snapshot.'}
          </p>
        </div>
      </div>
    );
  }

  const residuals = diagnostics.residuals || [];
  const maxAbsoluteResidual = Math.max(1, ...residuals.map(item => Math.abs(item.residual)));
  const points = residuals.map((item, index) => {
    const x = residuals.length <= 1 ? 50 : (index / (residuals.length - 1)) * 100;
    const y = 50 - ((item.residual / maxAbsoluteResidual) * 42);
    return `${x},${y}`;
  }).join(' ');
  const coverage = diagnostics.intervalCalibration?.coverage;
  const comparison = diagnostics.baselineComparison;

  return (
    <div className="space-y-5" data-testid="model-diagnostics">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Bias</p>
          <p className="text-xl font-semibold">{number(diagnostics.metrics?.bias)}</p>
          <p className="text-xs text-muted-foreground">{percent(diagnostics.metrics?.biasPercent)} of volume</p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Interval coverage</p>
          <p className="text-xl font-semibold">{percent(coverage)}</p>
          <p className="text-xs text-muted-foreground">
            {diagnostics.intervalCalibration?.observations ?? 0} backtest observations
          </p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">WAPE</p>
          <p className="text-xl font-semibold">{percent(diagnostics.metrics?.wape)}</p>
          <p className="text-xs text-muted-foreground">Final holdout</p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Backtest folds</p>
          <p className="text-xl font-semibold">{diagnostics.folds?.length || 0}</p>
          <p className="text-xs text-muted-foreground">Canonical final evaluation</p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border p-4">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="font-medium">Residuals</h4>
            <Badge variant="outline">Actual − forecast</Badge>
          </div>
          {residuals.length > 0 ? (
            <svg
              aria-label="Residual plot"
              className="h-40 w-full overflow-visible"
              preserveAspectRatio="none"
              viewBox="0 0 100 100"
            >
              <line x1="0" x2="100" y1="50" y2="50" stroke="currentColor" strokeDasharray="3 3" opacity="0.35" />
              <polyline fill="none" points={points} stroke="hsl(var(--primary))" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </svg>
          ) : (
            <p className="text-sm text-muted-foreground">No residual points were persisted.</p>
          )}
        </div>

        <div className="rounded-lg border p-4">
          <h4 className="mb-3 font-medium">Baseline comparison</h4>
          {comparison?.available ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                {comparison.beatsBaseline
                  ? <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  : <AlertCircle className="h-5 w-5 text-amber-600" />}
                <span className="font-medium">
                  {comparison.isBaseline
                    ? 'Reference baseline'
                    : comparison.beatsBaseline ? 'Beats baseline' : 'Does not beat baseline'}
                </span>
              </div>
              <p className="text-sm text-muted-foreground">
                Compared with {comparison.baselineDisplayName}.
              </p>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <dt>Score difference</dt><dd className="text-right">{number(comparison.scoreDelta)}</dd>
                <dt>WAPE difference</dt><dd className="text-right">{percent(comparison.wapeDelta)}</dd>
                <dt>RMSE difference</dt><dd className="text-right">{number(comparison.rmseDelta)}</dd>
              </dl>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {comparison?.reason || 'No comparable persisted baseline is available.'}
            </p>
          )}
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="px-3 py-2">Fold</th>
              <th className="px-3 py-2">Training observations</th>
              <th className="px-3 py-2">Validation observations</th>
              <th className="px-3 py-2">MAE</th>
              <th className="px-3 py-2">RMSE</th>
              <th className="px-3 py-2">Bias</th>
            </tr>
          </thead>
          <tbody>
            {(diagnostics.folds || []).map((fold: any) => (
              <tr className="border-t" key={fold.fold}>
                <td className="px-3 py-2">{fold.fold}</td>
                <td className="px-3 py-2">{fold.trainingEnd - fold.trainingStart}</td>
                <td className="px-3 py-2">{fold.validationEnd - fold.validationStart}</td>
                <td className="px-3 py-2">{number(fold.metrics?.mae)}</td>
                <td className="px-3 py-2">{number(fold.metrics?.rmse)}</td>
                <td className="px-3 py-2">{number(fold.metrics?.bias)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
