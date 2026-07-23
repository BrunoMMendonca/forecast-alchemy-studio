import assert from 'node:assert/strict';
import {
  analyzeDatasetSeries,
  analyzeTimeSeries,
  CLEANING_ENGINE_VERSION,
  globalZScoreBaseline,
} from '../src/backend/cleaning/CleaningIntelligenceEngine.js';

const monthlyRows = values => values.map((value, index) => ({
  date: `${2022 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`,
  value,
}));

const seasonalValues = Array.from({ length: 48 }, (_, index) => {
  const seasonal = [45, 48, 52, 58, 66, 78, 95, 220, 88, 70, 58, 50][index % 12];
  return seasonal + Math.floor(index / 12) * 4;
});
const seasonal = analyzeTimeSeries(monthlyRows(seasonalValues), {
  frequency: 'monthly',
  threshold: 2.5,
});
const seasonalBaseline = globalZScoreBaseline(monthlyRows(seasonalValues), 2.5);
assert.equal(seasonal.method, 'seasonal_robust_residual');
assert(
  seasonal.points.filter(point => point.isException).length
    < seasonalBaseline.filter(Boolean).length,
  'Seasonal robust residuals must produce fewer false positives than global Z-score.'
);

const trendValues = Array.from({ length: 36 }, (_, index) => Math.round(30 * (1.08 ** index)));
const trend = analyzeTimeSeries(monthlyRows(trendValues), {
  frequency: 'monthly',
  threshold: 2.5,
});
const trendBaseline = globalZScoreBaseline(monthlyRows(trendValues), 2.5);
assert(
  trend.points.filter(point => point.isException).length
    <= trendBaseline.filter(Boolean).length,
  'Rolling robust detection must not create more trend false positives than global Z-score.'
);

const unexpectedZeroValues = [92, 96, 101, 99, 103, 0, 98, 104, 102, 100, 97, 101];
const unexpectedZero = analyzeTimeSeries(monthlyRows(unexpectedZeroValues), {
  frequency: 'monthly',
});
const zeroPoint = unexpectedZero.points[5];
assert.equal(zeroPoint.isException, true);
assert.equal(zeroPoint.reasonCode, 'unexpected_zero');
assert(zeroPoint.lowerBound > 0);
assert(zeroPoint.suggestedValue > 0);

const intermittentValues = [0, 0, 8, 0, 0, 12, 0, 0, 9, 0, 0, 11, 0, 0, 10];
const intermittent = analyzeTimeSeries(monthlyRows(intermittentValues), {
  frequency: 'monthly',
});
assert.equal(intermittent.intermittent, true);
assert(
  intermittent.points
    .filter(point => point.observedValue === 0)
    .every(point => point.reasonCode !== 'unexpected_zero'),
  'Normal intermittent zeroes must not be treated as unexpected zeroes.'
);

const levelShiftValues = [
  ...Array.from({ length: 12 }, (_, index) => 48 + (index % 3)),
  ...Array.from({ length: 12 }, (_, index) => 98 + (index % 3)),
];
const levelShift = analyzeTimeSeries(monthlyRows(levelShiftValues), {
  frequency: 'monthly',
});
const shiftCandidates = levelShift.points.filter(
  point => point.reasonCode === 'level_shift_candidate'
);
assert(shiftCandidates.length >= 1, 'Persistent level shifts need an explicit explanation.');
assert(
  shiftCandidates.every(point => point.suggestedValue === point.observedValue),
  'A level shift must be reviewed rather than silently corrected.'
);

const shortHistory = analyzeTimeSeries(monthlyRows([10, 11, 9, 10, 80]), {
  frequency: 'monthly',
});
assert.equal(shortHistory.method, 'iqr_short_history');
assert.equal(shortHistory.points.at(-1).isException, true);

const insufficientHistory = analyzeTimeSeries(monthlyRows([10, 12]), {
  frequency: 'monthly',
});
assert.equal(insufficientHistory.method, 'insufficient_history');
assert.equal(insufficientHistory.summary.exceptions, 0);

for (const result of [seasonal, trend, unexpectedZero, intermittent, levelShift, shortHistory]) {
  assert.equal(result.version, CLEANING_ENGINE_VERSION);
  for (const point of result.points) {
    for (const key of [
      'expectedValue',
      'lowerBound',
      'upperBound',
      'score',
      'confidence',
      'suggestedValue',
      'reasonCode',
      'explanation',
      'method',
      'methodVersion',
    ]) {
      assert.notEqual(point[key], undefined, `Cleaning point is missing ${key}.`);
    }
  }
  assert.deepEqual(
    analyzeTimeSeries(monthlyRows(result.points.map(point => point.observedValue)), {
      frequency: 'monthly',
      threshold: result.config.threshold,
    }),
    result,
    'The same engine version and configuration must be deterministic.'
  );
}

const datasetAnalysis = analyzeDatasetSeries([
  ...monthlyRows(unexpectedZeroValues).map(row => ({ ...row, sku_code: 'SKU-B' })),
  ...monthlyRows(seasonalValues).map(row => ({ ...row, sku_code: 'SKU-A' })),
], { frequency: 'monthly' });
assert.equal(datasetAnalysis.summary.skus, 2);
assert.equal(datasetAnalysis.series[0].skuCode, 'SKU-A');
assert.match(datasetAnalysis.analysisHash, /^[a-f0-9]{64}$/);

console.log(
  'Cleaning intelligence seasonal, trend, intermittent, zero, level-shift, short-history, explanation, and determinism checks passed.'
);
