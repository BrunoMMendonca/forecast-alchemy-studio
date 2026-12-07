import crypto from 'node:crypto';

export const CLEANING_ENGINE_VERSION = '2.0.0';

export const DEFAULT_CLEANING_CONFIG = Object.freeze({
  threshold: 3.5,
  minimumScaleRatio: 0.02,
  intermittentZeroRate: 0.35,
  unexpectedZeroNeighborRate: 0.75,
  levelShiftRelativeThreshold: 0.4,
});

const FREQUENCY_CONFIG = Object.freeze({
  daily: { seasonalPeriod: 7, rollingWindow: 15, levelShiftWindow: 7 },
  weekly: { seasonalPeriod: 52, rollingWindow: 13, levelShiftWindow: 6 },
  monthly: { seasonalPeriod: 12, rollingWindow: 7, levelShiftWindow: 3 },
  quarterly: { seasonalPeriod: 4, rollingWindow: 5, levelShiftWindow: 2 },
  yearly: { seasonalPeriod: 1, rollingWindow: 5, levelShiftWindow: 2 },
});

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const round = value => {
  if (!Number.isFinite(value)) return null;
  return Number(value.toFixed(6));
};

export const median = values => {
  const numeric = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (numeric.length === 0) return 0;
  const middle = Math.floor(numeric.length / 2);
  return numeric.length % 2 === 0
    ? (numeric[middle - 1] + numeric[middle]) / 2
    : numeric[middle];
};

export const quantile = (values, probability) => {
  const numeric = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (numeric.length === 0) return 0;
  if (numeric.length === 1) return numeric[0];
  const index = clamp(probability, 0, 1) * (numeric.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;
  return numeric[lower] * (1 - weight) + numeric[upper] * weight;
};

const robustScale = (residuals, values, minimumScaleRatio) => {
  const residualMedian = median(residuals);
  const mad = median(residuals.map(value => Math.abs(value - residualMedian)));
  const iqr = quantile(residuals, 0.75) - quantile(residuals, 0.25);
  const typicalValue = median(values.map(Math.abs));
  return Math.max(
    mad * 1.4826,
    iqr / 1.349,
    typicalValue * minimumScaleRatio,
    1e-6
  );
};

const normalizeSeries = rows => rows.map(row => {
  const date = String(row.date ?? row.Date ?? '');
  const value = Number(row.value ?? row.Sales ?? row.sales);
  if (!date || Number.isNaN(new Date(date).getTime())) {
    throw new Error(`Cleaning analysis received an invalid date: ${date || 'missing'}.`);
  }
  if (!Number.isFinite(value)) {
    throw new Error(`Cleaning analysis received an invalid value for ${date}.`);
  }
  return { date: new Date(date).toISOString().slice(0, 10), value };
}).sort((left, right) => left.date.localeCompare(right.date));

const rollingExpectations = (values, window) => {
  const radius = Math.max(2, Math.floor(window / 2));
  return values.map((value, index) => {
    const neighbors = [];
    for (
      let cursor = Math.max(0, index - radius);
      cursor <= Math.min(values.length - 1, index + radius);
      cursor += 1
    ) {
      if (cursor !== index) neighbors.push({ index: cursor, value: values[cursor] });
    }
    if (neighbors.length < 2) return median(values);
    const slopes = [];
    for (let left = 0; left < neighbors.length - 1; left += 1) {
      for (let right = left + 1; right < neighbors.length; right += 1) {
        const distance = neighbors[right].index - neighbors[left].index;
        if (distance !== 0) {
          slopes.push((neighbors[right].value - neighbors[left].value) / distance);
        }
      }
    }
    const slope = median(slopes);
    const intercept = median(
      neighbors.map(neighbor => neighbor.value - slope * neighbor.index)
    );
    return intercept + slope * index;
  });
};

const seasonalExpectations = (values, seasonalPeriod) => {
  const seasonalChanges = [];
  for (let index = seasonalPeriod; index < values.length; index += 1) {
    seasonalChanges.push((values[index] - values[index - seasonalPeriod]) / seasonalPeriod);
  }
  const slope = median(seasonalChanges);
  const detrended = values.map((value, index) => value - slope * index);
  const seasonalLevels = Array.from({ length: seasonalPeriod }, (_, position) => (
    median(detrended.filter((_, index) => index % seasonalPeriod === position))
  ));
  return values.map((_, index) => slope * index + seasonalLevels[index % seasonalPeriod]);
};

const iqrExpectations = values => values.map(() => median(values));

const localNonZeroRate = (values, index, radius = 2) => {
  const neighbors = [];
  for (
    let cursor = Math.max(0, index - radius);
    cursor <= Math.min(values.length - 1, index + radius);
    cursor += 1
  ) {
    if (cursor !== index) neighbors.push(values[cursor]);
  }
  if (neighbors.length === 0) return 0;
  return neighbors.filter(value => value > 0).length / neighbors.length;
};

const findLevelShiftBoundaries = (values, expected, scale, window, relativeThreshold) => {
  const boundaries = new Set();
  let previousBoundary = -2;
  for (let index = window; index <= values.length - window; index += 1) {
    const before = values.slice(index - window, index);
    const after = values.slice(index, index + window);
    const beforeMedian = median(before);
    const afterMedian = median(after);
    const difference = Math.abs(afterMedian - beforeMedian);
    const minimumDifference = Math.max(
      scale * 4,
      Math.max(Math.abs(beforeMedian), 1) * relativeThreshold
    );
    const afterDirection = Math.sign(afterMedian - beforeMedian);
    const persistent = after.filter(value => (
      Math.sign(value - beforeMedian) === afterDirection
      && Math.abs(value - beforeMedian) >= minimumDifference * 0.5
    )).length >= Math.ceil(after.length * 0.67);
    const expectedHasNotAdapted = Math.abs(values[index] - expected[index]) >= scale * 2;
    if (
      difference >= minimumDifference
      && persistent
      && expectedHasNotAdapted
      && index !== previousBoundary + 1
    ) {
      boundaries.add(index);
      previousBoundary = index;
    }
  }
  return boundaries;
};

const confidenceFromScore = (score, threshold) => (
  round(clamp(0.5 + ((score - threshold) / Math.max(threshold * 2, 1)), 0.5, 0.99))
);

const reasonExplanation = ({ reasonCode, expected, lowerBound, upperBound }) => {
  const range = `${round(lowerBound)}–${round(upperBound)}`;
  switch (reasonCode) {
    case 'unexpected_zero':
      return `Demand dropped to zero while nearby periods and the expected range (${range}) remain positive.`;
    case 'level_shift_candidate':
      return 'Demand moved to a persistent new level. Review the structural change instead of correcting one point.';
    case 'outside_seasonal_range':
      return `Observed demand is outside its trend- and seasonality-adjusted range (${range}).`;
    case 'outside_local_range':
      return `Observed demand is outside the robust local range (${range}).`;
    case 'outside_iqr_range':
      return `Observed demand is outside the short-history robust range (${range}).`;
    default:
      return `Observed demand is within the expected range around ${round(expected)}.`;
  }
};

export const globalZScoreBaseline = (rows, threshold = 3.5) => {
  const values = normalizeSeries(rows).map(point => point.value);
  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  const variance = values.reduce(
    (total, value) => total + ((value - mean) ** 2),
    0
  ) / Math.max(values.length, 1);
  const deviation = Math.sqrt(variance);
  if (deviation === 0) return values.map(() => false);
  return values.map(value => Math.abs((value - mean) / deviation) >= threshold);
};

export function analyzeTimeSeries(rows, {
  frequency = 'monthly',
  ...overrides
} = {}) {
  const series = normalizeSeries(rows);
  const frequencyConfig = FREQUENCY_CONFIG[frequency] || FREQUENCY_CONFIG.monthly;
  const config = {
    ...DEFAULT_CLEANING_CONFIG,
    ...frequencyConfig,
    ...overrides,
    frequency,
  };
  config.threshold = clamp(Number(config.threshold) || DEFAULT_CLEANING_CONFIG.threshold, 2, 8);
  const values = series.map(point => point.value);
  if (series.length < 3) {
    const expected = median(values);
    const scale = Math.max(Math.abs(expected) * config.minimumScaleRatio, 1e-6);
    const points = series.map(point => ({
      date: point.date,
      observedValue: round(point.value),
      expectedValue: round(expected),
      lowerBound: round(Math.max(0, expected - config.threshold * scale)),
      upperBound: round(expected + config.threshold * scale),
      score: round(Math.abs(point.value - expected) / scale),
      confidence: 0.1,
      isException: false,
      suggestedValue: round(point.value),
      reasonCode: 'insufficient_history',
      explanation: 'Not enough history is available for reliable exception detection.',
      method: 'insufficient_history',
      methodVersion: CLEANING_ENGINE_VERSION,
    }));
    return {
      method: 'insufficient_history',
      version: CLEANING_ENGINE_VERSION,
      config,
      intermittent: values.some(value => value === 0),
      points,
      summary: {
        observations: points.length,
        exceptions: 0,
        zeroRate: round(values.filter(value => value === 0).length / values.length),
        scale: round(scale),
        reasonCounts: {},
      },
      seriesHash: crypto.createHash('sha256').update(JSON.stringify({
        version: CLEANING_ENGINE_VERSION,
        config,
        series: series.map(point => [point.date, point.value]),
      })).digest('hex'),
    };
  }
  const nonNegative = values.every(value => value >= 0);
  const zeroRate = values.filter(value => value === 0).length / values.length;
  const intermittent = zeroRate >= config.intermittentZeroRate;

  let method;
  let expected;
  if (
    config.seasonalPeriod > 1
    && values.length >= config.seasonalPeriod * 3
  ) {
    const seasonalCandidate = seasonalExpectations(values, config.seasonalPeriod);
    const rollingCandidate = rollingExpectations(values, config.rollingWindow);
    const seasonalError = median(values.map(
      (value, index) => Math.abs(value - seasonalCandidate[index])
    ));
    const rollingError = median(values.map(
      (value, index) => Math.abs(value - rollingCandidate[index])
    ));
    if (seasonalError <= rollingError * 0.85) {
      method = 'seasonal_robust_residual';
      expected = seasonalCandidate;
    } else {
      method = 'rolling_median_mad';
      expected = rollingCandidate;
    }
  } else if (values.length >= 7) {
    method = 'rolling_median_mad';
    expected = rollingExpectations(values, config.rollingWindow);
  } else {
    method = 'iqr_short_history';
    expected = iqrExpectations(values);
  }

  const residuals = values.map((value, index) => value - expected[index]);
  const scale = robustScale(residuals, values, config.minimumScaleRatio);
  const levelShifts = findLevelShiftBoundaries(
    values,
    expected,
    scale,
    Math.min(config.levelShiftWindow, Math.floor(values.length / 2)),
    config.levelShiftRelativeThreshold
  );
  const points = series.map((point, index) => {
    const expectedValue = expected[index];
    const rawLowerBound = expectedValue - config.threshold * scale;
    const lowerBound = nonNegative ? Math.max(0, rawLowerBound) : rawLowerBound;
    const upperBound = expectedValue + config.threshold * scale;
    let score = Math.abs(point.value - expectedValue) / scale;
    const unexpectedZero = point.value === 0
      && expectedValue > 0
      && lowerBound > 0
      && localNonZeroRate(values, index) >= config.unexpectedZeroNeighborRate;
    let isException = score >= config.threshold;
    let reasonCode = method === 'seasonal_robust_residual'
      ? 'outside_seasonal_range'
      : method === 'rolling_median_mad'
        ? 'outside_local_range'
        : 'outside_iqr_range';
    let suggestedValue = expectedValue;

    if (levelShifts.has(index)) {
      isException = true;
      reasonCode = 'level_shift_candidate';
      suggestedValue = point.value;
      score = Math.max(score, config.threshold);
    } else if (unexpectedZero) {
      isException = true;
      reasonCode = 'unexpected_zero';
    } else if (intermittent && point.value === 0) {
      isException = false;
    }
    if (!isException) reasonCode = 'within_expected_range';

    return {
      date: point.date,
      observedValue: round(point.value),
      expectedValue: round(expectedValue),
      lowerBound: round(lowerBound),
      upperBound: round(upperBound),
      score: round(score),
      confidence: isException ? confidenceFromScore(score, config.threshold) : round(
        clamp(1 - score / Math.max(config.threshold, 1), 0.1, 0.99)
      ),
      isException,
      suggestedValue: round(suggestedValue),
      reasonCode,
      explanation: reasonExplanation({
        reasonCode,
        expected: expectedValue,
        lowerBound,
        upperBound,
      }),
      method,
      methodVersion: CLEANING_ENGINE_VERSION,
    };
  });

  const exceptionPoints = points.filter(point => point.isException);
  const reasonCounts = exceptionPoints.reduce((counts, point) => {
    counts[point.reasonCode] = (counts[point.reasonCode] || 0) + 1;
    return counts;
  }, {});
  return {
    method,
    version: CLEANING_ENGINE_VERSION,
    config,
    intermittent,
    points,
    summary: {
      observations: points.length,
      exceptions: exceptionPoints.length,
      zeroRate: round(zeroRate),
      scale: round(scale),
      reasonCounts,
    },
    seriesHash: crypto.createHash('sha256').update(JSON.stringify({
      version: CLEANING_ENGINE_VERSION,
      config,
      series: series.map(point => [point.date, point.value]),
    })).digest('hex'),
  };
}

export function analyzeDatasetSeries(rows, options = {}) {
  const grouped = new Map();
  for (const row of rows) {
    const skuCode = String(row.skuCode ?? row.sku_code ?? row['Material Code'] ?? '').trim();
    if (!skuCode) throw new Error('Cleaning analysis requires a SKU code for every observation.');
    if (!grouped.has(skuCode)) grouped.set(skuCode, []);
    grouped.get(skuCode).push(row);
  }
  const series = [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([skuCode, skuRows]) => ({
      skuCode,
      ...analyzeTimeSeries(skuRows, options),
    }));
  const summary = series.reduce((total, item) => {
    total.skus += 1;
    total.observations += item.summary.observations;
    total.exceptions += item.summary.exceptions;
    total.methods[item.method] = (total.methods[item.method] || 0) + 1;
    for (const [reason, count] of Object.entries(item.summary.reasonCounts)) {
      total.reasonCounts[reason] = (total.reasonCounts[reason] || 0) + count;
    }
    return total;
  }, {
    skus: 0,
    observations: 0,
    exceptions: 0,
    methods: {},
    reasonCounts: {},
  });
  return {
    version: CLEANING_ENGINE_VERSION,
    config: { ...DEFAULT_CLEANING_CONFIG, ...options },
    summary,
    series,
    analysisHash: crypto.createHash('sha256').update(JSON.stringify(
      series.map(item => [item.skuCode, item.seriesHash])
    )).digest('hex'),
  };
}
