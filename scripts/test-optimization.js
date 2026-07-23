import assert from 'node:assert/strict';
import {
  applyCleaningSnapshot,
  canonicalizeTimeSeries
} from '../src/backend/optimization/TimeSeriesCanonicalizer.js';
import {
  calculateForecastMetrics,
  createEvaluationPlan,
  scoreForecastMetrics,
  TimeSeriesEvaluator
} from '../src/backend/optimization/TimeSeriesEvaluator.js';
import {
  selectComparableRows,
  selectOptimizationWinner
} from '../src/backend/optimization/OptimizationComparison.js';
import { classifyDemand } from '../src/backend/optimization/DemandClassifier.js';
import {
  GridOptimizer,
  OptimizationBudgetError,
  OptimizationCancelledError
} from '../src/backend/optimization/GridOptimizer.js';

const unsortedWithDuplicateAndGap = [
  { 'Material Code': 'SKU-1', Date: '2024-04-01', Sales: 40 },
  { 'Material Code': 'SKU-1', Date: '2024-01-01', Sales: 10 },
  { 'Material Code': 'SKU-1', Date: '2024-02-01', Sales: 15 },
  { 'Material Code': 'SKU-1', Date: '2024-02-01', Sales: 5 }
];
const canonical = canonicalizeTimeSeries(unsortedWithDuplicateAndGap, {
  frequency: 'monthly'
});
assert.deepEqual(
  canonical.data.map(row => [row.Date, row.Sales]),
  [
    ['2024-01-01', 10],
    ['2024-02-01', 20],
    ['2024-03-01', 0],
    ['2024-04-01', 40]
  ]
);
assert.equal(canonical.snapshot.duplicateRows, 1);
assert.equal(canonical.snapshot.missingPeriods, 1);
assert.equal(canonical.snapshot.duplicatePolicy, 'sum');
assert.equal(canonical.snapshot.missingPeriodPolicy, 'zero');

assert.throws(
  () => canonicalizeTimeSeries([
    { Date: '2024-01-01', Sales: 1 },
    { Date: '2024-02-15', Sales: 2 }
  ], { frequency: 'monthly' }),
  /Frequency mismatch/
);
assert.throws(
  () => canonicalizeTimeSeries([{ Date: 'not-a-date', Sales: 1 }], {
    frequency: 'monthly'
  }),
  /Invalid time-series date/
);
assert.throws(
  () => canonicalizeTimeSeries([
    { Date: '2024-01-01', Sales: -1 }
  ], { frequency: 'monthly' }),
  /Negative demand/
);

const original = [
  { 'Material Code': 'SKU-1', Date: new Date('2024-01-01T00:00:00Z'), Sales: 10 }
];
const frozenSnapshot = {
  activeCorrections: {
    'SKU-1': {
      '2024-01-01': { correctedValue: 25, note: 'approved correction' }
    }
  }
};
assert.equal(applyCleaningSnapshot(original, frozenSnapshot)[0].Sales, 25);
const laterMutableSnapshot = structuredClone(frozenSnapshot);
laterMutableSnapshot.activeCorrections['SKU-1']['2024-01-01'].correctedValue = 99;
assert.equal(applyCleaningSnapshot(original, frozenSnapshot)[0].Sales, 25);
const exclusionSnapshot = {
  exclusions: {
    'SKU-1': {
      '2024-01-01': {
        originalValue: 10,
        replacementValue: 18,
        note: 'Observation excluded; robust expectation preserves continuity.'
      }
    }
  }
};
const excludedObservation = applyCleaningSnapshot(original, exclusionSnapshot)[0];
assert.equal(excludedObservation.Sales, 18);
assert.equal(excludedObservation._excludedObservation, true);

const metrics = calculateForecastMetrics({
  actual: [10, 20],
  predicted: [12, 18],
  training: [5, 10, 15],
  seasonalPeriod: 1
});
assert.equal(metrics.mae, 2);
assert.equal(metrics.rmse, 2);
assert.equal(metrics.wape, 2 / 15);
assert.equal(metrics.mase, 0.4);
assert.equal(metrics.rmsse, 0.4);
assert.equal(metrics.bias, 0);

const plan = createEvaluationPlan({
  dataLength: 30,
  minTrainingObservations: 6,
  horizon: 3,
  tuningFolds: 3,
  finalFolds: 1
});
assert.deepEqual(plan.tuning.map(fold => fold.validationStart), [18, 21, 24]);
assert.equal(plan.final[0].validationStart, 27);
assert(plan.tuning.every(fold => fold.validationEnd <= plan.final[0].validationStart));

class ValidationTrapModel {
  fit(rows) {
    this.lastValue = rows.at(-1).Sales;
  }
  predict(periods) {
    return new Array(periods).fill(this.lastValue);
  }
  validate() {
    throw new Error('Model-specific validate must never be called.');
  }
}
const evaluator = new TimeSeriesEvaluator({
  modelFactory: {
    async createModel() {
      return new ValidationTrapModel();
    }
  }
});
const evaluatorResult = await evaluator.evaluate({
  modelType: 'validation-trap',
  parameters: {},
  data: Array.from({ length: 12 }, (_, index) => ({
    Date: `2024-${String(index + 1).padStart(2, '0')}-01`,
    Sales: index + 1
  })),
  folds: [{
    trainingStart: 0,
    trainingEnd: 9,
    validationStart: 9,
    validationEnd: 12
  }],
  seasonalPeriod: 1
});
assert.equal(evaluatorResult.folds[0].predictions.length, 3);
assert.equal(evaluatorResult.intervalCalibration.method, 'empirical_residual_normal');
assert.equal(evaluatorResult.intervalCalibration.observations, 3);
assert(Number.isFinite(evaluatorResult.intervalCalibration.coverage));
const nonFiniteEvaluator = new TimeSeriesEvaluator({
  modelFactory: {
    async createModel() {
      return {
        fit() {},
        predict(periods) {
          return new Array(periods).fill(Infinity);
        }
      };
    }
  }
});
await assert.rejects(
  () => nonFiniteEvaluator.evaluate({
    modelType: 'non-finite',
    parameters: {},
    data: Array.from({ length: 6 }, (_, index) => ({ Sales: index + 1 })),
    folds: [{
      trainingStart: 0,
      trainingEnd: 4,
      validationStart: 4,
      validationEnd: 6
    }],
    seasonalPeriod: 1
  }),
  /invalid predictions/
);

const weakScore = scoreForecastMetrics({
  wape: 0.6,
  rmsse: 4,
  mase: 4,
  biasPercent: 0.5
}).score;
const strongScore = scoreForecastMetrics({
  wape: 0.05,
  rmsse: 0.7,
  mase: 0.6,
  biasPercent: 0.01
}).score;
assert(strongScore > weakScore);

const underForecastScore = scoreForecastMetrics({
  wape: 0.1,
  rmsse: 0.8,
  mase: 0.8,
  biasPercent: -0.1,
  underForecastRate: 0.1,
  overForecastRate: 0
}, {
  businessCostWeight: 1,
  underForecastCost: 5,
  overForecastCost: 1
}).score;
const overForecastScore = scoreForecastMetrics({
  wape: 0.1,
  rmsse: 0.8,
  mase: 0.8,
  biasPercent: 0.1,
  underForecastRate: 0,
  overForecastRate: 0.1
}, {
  businessCostWeight: 1,
  underForecastCost: 5,
  overForecastCost: 1
}).score;
assert(overForecastScore > underForecastScore);

const comparable = selectComparableRows([
  {
    batch_id: 'batch-new',
    evaluation_snapshot: { comparisonContextHash: 'context-a' }
  },
  {
    batch_id: 'batch-new',
    evaluation_snapshot: { comparisonContextHash: 'context-a' }
  },
  {
    batch_id: 'batch-new',
    evaluation_snapshot: { comparisonContextHash: 'context-b' }
  },
  {
    batch_id: 'batch-old',
    evaluation_snapshot: { comparisonContextHash: 'context-a' }
  }
]);
assert.equal(comparable.rows.length, 2);
assert.equal(comparable.excludedContextMismatches, 1);
assert.equal(comparable.batchId, 'batch-new');
assert.equal(selectOptimizationWinner([
  { modelId: 'weak-single', compositeScore: weakScore, isBaseline: true },
  { modelId: 'strong', compositeScore: strongScore, isBaseline: false }
]).modelId, 'strong');
assert.equal(selectOptimizationWinner([
  { modelId: 'baseline', compositeScore: 80, isBaseline: true },
  { modelId: 'complex', compositeScore: 80.5, isBaseline: false }
], { baselineImprovementThreshold: 0.01 }).modelId, 'baseline');

assert.equal(classifyDemand(new Array(12).fill(0)).classification, 'all_zero');
assert.equal(classifyDemand(new Array(12).fill(7)).classification, 'constant');
assert.equal(
  classifyDemand([10, 0, 0, 0, 12, 0, 0, 0, 11, 0, 0, 0]).classification,
  'intermittent'
);

const optimizer = new GridOptimizer();
const zeroSeries = Array.from({ length: 12 }, (_, index) => ({
  Date: `2024-${String(index + 1).padStart(2, '0')}-01`,
  Sales: 0
}));
const zeroResult = await optimizer.runGridSearch(
  zeroSeries,
  ['naive'],
  null,
  'monthly',
  12,
  null,
  { horizon: 2, tuningFolds: 2 }
);
assert.equal(zeroResult.bestResult.success, true);
assert.equal(zeroResult.bestResult.wape, 0);
const constantResult = await optimizer.runGridSearch(
  zeroSeries.map(row => ({ ...row, Sales: 7 })),
  ['naive'],
  null,
  'monthly',
  12,
  null,
  { horizon: 2, tuningFolds: 2 }
);
assert.equal(constantResult.bestResult.success, true);
assert.equal(constantResult.bestResult.wape, 0);

const intermittentSeries = Array.from({ length: 24 }, (_, index) => ({
  Date: new Date(Date.UTC(2024 + Math.floor(index / 12), index % 12, 1))
    .toISOString()
    .slice(0, 10),
  Sales: index % 4 === 0 ? 10 + index : 0
}));
const intermittentResult = await optimizer.runGridSearch(
  intermittentSeries,
  ['tsb'],
  null,
  'monthly',
  12,
  null,
  { horizon: 2, tuningFolds: 2 }
);
assert.equal(intermittentResult.bestResult.success, true);
assert(['intermittent', 'lumpy'].includes(intermittentResult.demandProfile.classification));
assert.equal(intermittentResult.evaluationConfig.maxCandidates, 500);
assert.equal(intermittentResult.evaluationConfig.maxRuntimeMs, 300000);
assert.equal(intermittentResult.evaluationConfig.maxHeapMb, 1024);

const randomSearchA = await optimizer.runGridSearch(
  intermittentSeries,
  ['tsb'],
  null,
  'monthly',
  12,
  null,
  {
    horizon: 2,
    tuningFolds: 2,
    searchStrategy: 'random',
    randomSeed: 73,
    randomCandidates: 3
  }
);
const randomSearchB = await optimizer.runGridSearch(
  intermittentSeries,
  ['tsb'],
  null,
  'monthly',
  12,
  null,
  {
    horizon: 2,
    tuningFolds: 2,
    searchStrategy: 'random',
    randomSeed: 73,
    randomCandidates: 3
  }
);
assert.equal(randomSearchA.searchStrategy.id, 'random');
assert.equal(randomSearchA.searchStrategy.candidatesEvaluated, 3);
assert.deepEqual(
  randomSearchA.results.map(result => result.parameters),
  randomSearchB.results.map(result => result.parameters)
);

await assert.rejects(
  () => optimizer.runGridSearch(
    intermittentSeries,
    ['tsb'],
    null,
    'monthly',
    12,
    null,
    { horizon: 2, tuningFolds: 2, maxCandidates: 2 }
  ),
  error => error instanceof OptimizationBudgetError
    && error.code === 'OPTIMIZATION_BUDGET_EXCEEDED'
);

await assert.rejects(
  () => optimizer.runGridSearch(
    intermittentSeries,
    ['tsb'],
    null,
    'monthly',
    12,
    null,
    { horizon: 2, tuningFolds: 2, maxRuntimeMs: 100 },
    {
      shouldCancel: async () => {
        await new Promise(resolve => setTimeout(resolve, 110));
        return false;
      }
    }
  ),
  error => error instanceof OptimizationBudgetError
    && error.code === 'OPTIMIZATION_TIMEOUT'
);

let cancellationChecks = 0;
await assert.rejects(
  () => optimizer.runGridSearch(
    Array.from({ length: 18 }, (_, index) => ({
      Date: new Date(Date.UTC(2024 + Math.floor(index / 12), index % 12, 1))
        .toISOString()
        .slice(0, 10),
      Sales: index + 1
    })),
    ['naive'],
    null,
    'monthly',
    12,
    null,
    { horizon: 2, tuningFolds: 2 },
    {
      shouldCancel: async () => {
        cancellationChecks += 1;
        return cancellationChecks >= 2;
      }
    }
  ),
  error => error instanceof OptimizationCancelledError
    && error.code === 'OPTIMIZATION_CANCELLED'
);

console.log('Optimization canonical-series checks passed.');
