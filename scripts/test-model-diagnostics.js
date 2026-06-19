import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  attachBaselineComparisons,
  createPersistedModelDiagnostics,
  getPersistedModelDiagnostics
} from '../src/backend/optimization/ModelDiagnostics.js';

const fold = {
  trainingStart: 0,
  trainingEnd: 12,
  validationStart: 12,
  validationEnd: 15,
  actual: [100, 120, 80],
  predictions: [90, 130, 80],
  metrics: { mae: 6.67, rmse: 8.16, wape: 0.0667, bias: 0 }
};
const diagnosticsSnapshot = createPersistedModelDiagnostics([{
  modelType: 'linear-trend',
  success: true,
  isParameterWinner: true,
  folds: [fold],
  mae: 6.67,
  rmse: 8.16,
  wape: 0.0667,
  mase: 0.8,
  rmsse: 0.9,
  bias: 0,
  biasPercent: 0,
  compositeScore: 91,
  intervalCalibration: { coverage: 2 / 3, observations: 3 }
}]);
const persisted = getPersistedModelDiagnostics(
  { diagnostics: diagnosticsSnapshot },
  'linear-trend'
);
assert.equal(persisted.available, true);
assert.deepEqual(persisted.residuals.map(item => item.residual), [10, -10, 0]);
assert.equal(persisted.folds.length, 1);
assert.equal(persisted.intervalCalibration.coverage, 2 / 3);

const groups = [{
  modelType: 'seasonal-naive',
  displayName: 'Seasonal Naive',
  category: 'Baseline',
  methods: [{
    method: 'grid',
    bestResult: {
      compositeScore: 80,
      diagnostics: {
        available: true,
        metrics: { compositeScore: 80, wape: 0.2, rmse: 20 }
      }
    }
  }]
}, {
  modelType: 'linear-trend',
  displayName: 'Linear Trend',
  category: 'Trend',
  methods: [{
    method: 'grid',
    bestResult: {
      compositeScore: 91,
      diagnostics: persisted
    }
  }]
}];
attachBaselineComparisons(groups);
const comparison = groups[1].methods[0].bestResult.diagnostics.baselineComparison;
assert.equal(comparison.available, true);
assert.equal(comparison.beatsBaseline, true);
assert.equal(comparison.scoreDelta, 11);

const legacy = getPersistedModelDiagnostics({}, 'legacy-model');
assert.equal(legacy.available, false);
assert.match(legacy.unavailableReason, /older optimization/i);

const worker = fs.readFileSync('src/backend/worker.js', 'utf8');
const api = fs.readFileSync('src/backend/api/jobs.js', 'utf8');
const review = fs.readFileSync('src/components/forecast-wizard/ReviewTuneStep.tsx', 'utf8');
const panel = fs.readFileSync('src/components/forecast-wizard/ModelDiagnosticsPanel.tsx', 'utf8');
assert.match(worker, /evaluationSnapshot\.diagnostics\s*=\s*createPersistedModelDiagnostics/);
assert.match(api, /getPersistedModelDiagnostics/);
assert.match(api, /attachBaselineComparisons/);
assert.match(review, /<ModelDiagnosticsPanel/);
assert.doesNotMatch(review, /Diagnostic charts coming soon/);
for (const label of ['Residuals', 'Bias', 'Interval coverage', 'Backtest folds', 'Baseline comparison']) {
  assert.match(panel, new RegExp(label));
}

console.log('Persisted model diagnostics contract and review UI checks passed.');
