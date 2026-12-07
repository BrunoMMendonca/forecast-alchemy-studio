import { prepareFeatureContext } from '../features/ExternalFeatureContract.js';

function valuesFromRows(rows) {
  return rows.map(row => Number(
    typeof row === 'object'
      ? row.Sales ?? row.sales ?? row.value ?? row.amount
      : row
  ));
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function safeScale(training, lag, squared = false) {
  const differences = [];
  for (let index = lag; index < training.length; index++) {
    const difference = training[index] - training[index - lag];
    differences.push(squared ? difference ** 2 : Math.abs(difference));
  }
  if (differences.length === 0) return null;
  const scale = mean(differences);
  return scale > 0 && Number.isFinite(scale) ? scale : null;
}

export function calculateForecastMetrics({
  actual,
  predicted,
  training,
  seasonalPeriod = 1
}) {
  if (!Array.isArray(actual) || actual.length === 0 || actual.length !== predicted.length) {
    throw new Error('Actual and predicted values must be non-empty arrays of equal length.');
  }
  const numericActual = actual.map(Number);
  const numericPredicted = predicted.map(Number);
  const numericTraining = training.map(Number);
  if (![...numericActual, ...numericPredicted, ...numericTraining].every(Number.isFinite)) {
    throw new Error('Metrics require finite numeric values.');
  }

  const errors = numericPredicted.map((prediction, index) => prediction - numericActual[index]);
  const absoluteErrors = errors.map(Math.abs);
  const squaredErrors = errors.map(error => error ** 2);
  const mae = mean(absoluteErrors);
  const rmse = Math.sqrt(mean(squaredErrors));
  const actualVolume = numericActual.reduce((sum, value) => sum + Math.abs(value), 0);
  const wape = actualVolume > 0
    ? absoluteErrors.reduce((sum, value) => sum + value, 0) / actualVolume
    : (mae === 0 ? 0 : null);
  const bias = mean(errors);
  const biasPercent = actualVolume > 0
    ? errors.reduce((sum, value) => sum + value, 0) / actualVolume
    : (bias === 0 ? 0 : null);
  const underForecast = errors.reduce(
    (sum, error) => sum + Math.max(0, -error),
    0
  );
  const overForecast = errors.reduce(
    (sum, error) => sum + Math.max(0, error),
    0
  );
  const underForecastRate = actualVolume > 0
    ? underForecast / actualVolume
    : (underForecast === 0 ? 0 : null);
  const overForecastRate = actualVolume > 0
    ? overForecast / actualVolume
    : (overForecast === 0 ? 0 : null);
  const scaleLag = numericTraining.length > seasonalPeriod
    ? seasonalPeriod
    : 1;
  const maeScale = safeScale(numericTraining, scaleLag, false);
  const mseScale = safeScale(numericTraining, scaleLag, true);
  const mase = maeScale ? mae / maeScale : (mae === 0 ? 0 : null);
  const rmsse = mseScale ? rmse / Math.sqrt(mseScale) : (rmse === 0 ? 0 : null);

  return {
    mae,
    rmse,
    wape,
    mase,
    rmsse,
    bias,
    biasPercent,
    underForecast,
    overForecast,
    underForecastRate,
    overForecastRate
  };
}

export function normalizeMetricWeights(metricWeights = null) {
  const submitted = {
    wape: metricWeights?.wape ?? metricWeights?.mape ?? 0.4,
    rmsse: metricWeights?.rmsse ?? metricWeights?.rmse ?? 0.3,
    mase: metricWeights?.mase ?? metricWeights?.mae ?? 0.2,
    bias: metricWeights?.bias ?? metricWeights?.accuracy ?? 0.1
  };
  const total = Object.values(submitted).reduce(
    (sum, value) => sum + Math.max(0, Number(value) || 0),
    0
  ) || 1;
  return Object.fromEntries(
    Object.entries(submitted).map(([key, value]) => [
      key,
      Math.max(0, Number(value) || 0) / total
    ])
  );
}

export function scoreForecastMetrics(metrics, metricWeights = null) {
  const weights = normalizeMetricWeights(metricWeights);
  const businessCostWeight = Math.min(
    1,
    Math.max(0, Number(metricWeights?.businessCostWeight || 0))
  );
  const underForecastCost = Math.max(
    0,
    Number(metricWeights?.underForecastCost ?? 1)
  );
  const overForecastCost = Math.max(
    0,
    Number(metricWeights?.overForecastCost ?? 1)
  );
  const penalties = {
    wape: metrics.wape ?? 10,
    rmsse: metrics.rmsse ?? 10,
    mase: metrics.mase ?? 10,
    bias: Math.abs(metrics.biasPercent ?? 10)
  };
  const statisticalLoss = Object.entries(weights).reduce(
    (sum, [metric, weight]) => sum + (weight * penalties[metric]),
    0
  );
  const businessCostLoss =
    (metrics.underForecastRate ?? 10) * underForecastCost
    + (metrics.overForecastRate ?? 10) * overForecastCost;
  const loss = ((1 - businessCostWeight) * statisticalLoss)
    + (businessCostWeight * businessCostLoss);
  return {
    score: 100 / (1 + Math.max(0, loss)),
    loss,
    weights,
    objective: {
      version: 1,
      businessCostWeight,
      underForecastCost,
      overForecastCost
    }
  };
}

function aggregateFoldMetrics(folds, metricWeights) {
  const metricNames = [
    'mae',
    'rmse',
    'wape',
    'mase',
    'rmsse',
    'bias',
    'biasPercent',
    'underForecast',
    'overForecast',
    'underForecastRate',
    'overForecastRate'
  ];
  const metrics = Object.fromEntries(metricNames.map(metric => {
    const values = folds.map(fold => fold.metrics[metric]).filter(Number.isFinite);
    return [metric, values.length > 0 ? mean(values) : null];
  }));
  const residuals = folds.flatMap(fold =>
    fold.actual.map((actual, index) => actual - fold.predictions[index])
  );
  const residualMean = residuals.length > 0 ? mean(residuals) : 0;
  const residualVariance = residuals.length > 1
    ? residuals.reduce(
        (sum, residual) => sum + ((residual - residualMean) ** 2),
        0
      ) / (residuals.length - 1)
    : 0;
  const residualStdDev = Math.sqrt(residualVariance);
  const zScore = 1.96;
  const covered = folds.flatMap(fold => fold.actual.map((actual, index) => {
    const prediction = fold.predictions[index];
    return actual >= prediction - (zScore * residualStdDev)
      && actual <= prediction + (zScore * residualStdDev);
  })).filter(Boolean).length;
  return {
    metrics,
    intervalCalibration: {
      method: 'empirical_residual_normal',
      confidenceLevel: 0.95,
      residualMean,
      residualStdDev,
      coverage: residuals.length > 0 ? covered / residuals.length : null,
      observations: residuals.length
    },
    ...scoreForecastMetrics(metrics, metricWeights)
  };
}

export function createEvaluationPlan({
  dataLength,
  minTrainingObservations,
  horizon,
  tuningFolds = 3,
  finalFolds = 1
}) {
  if (!Number.isInteger(horizon) || horizon <= 0) {
    throw new Error('Validation horizon must be a positive integer.');
  }
  if (finalFolds !== 1) {
    throw new Error('The current unbiased evaluation contract requires exactly one final fold.');
  }
  const finalOrigin = dataLength - horizon;
  if (finalOrigin < minTrainingObservations) {
    throw new Error(
      `Insufficient history: final evaluation needs ${minTrainingObservations} training `
      + `observations plus a ${horizon}-period horizon, but only ${dataLength} periods are available.`
    );
  }
  const tuning = [];
  for (let offset = tuningFolds; offset >= 1; offset--) {
    const origin = finalOrigin - (offset * horizon);
    if (origin >= minTrainingObservations) {
      tuning.push({
        trainingStart: 0,
        trainingEnd: origin,
        validationStart: origin,
        validationEnd: origin + horizon
      });
    }
  }
  return {
    version: 1,
    horizon,
    minTrainingObservations,
    tuning,
    final: [{
      trainingStart: 0,
      trainingEnd: finalOrigin,
      validationStart: finalOrigin,
      validationEnd: dataLength
    }]
  };
}

export class TimeSeriesEvaluator {
  constructor({ modelFactory }) {
    this.modelFactory = modelFactory;
  }

  async evaluateFold({
    modelType,
    parameters,
    data,
    fold,
    seasonalPeriod,
    featureContext = null
  }) {
    const trainingRows = data.slice(fold.trainingStart, fold.trainingEnd);
    const validationRows = data.slice(fold.validationStart, fold.validationEnd);
    const forecastOrigin = trainingRows.at(-1)?.Date
      || trainingRows.at(-1)?.date
      || new Date(Date.UTC(2000, 0, fold.trainingEnd)).toISOString();
    const trainingFeatures = prepareFeatureContext({
      targetRows: trainingRows,
      records: featureContext?.records || [],
      forecastOrigin,
      skuCode: featureContext?.skuCode
    });
    const validationFeatures = prepareFeatureContext({
      targetRows: validationRows,
      records: featureContext?.records || [],
      forecastOrigin,
      skuCode: featureContext?.skuCode
    });
    const model = await this.modelFactory.createModel(modelType, parameters, seasonalPeriod);
    await model.fit(trainingRows, {
      seasonalPeriod,
      featureSchema: trainingFeatures.schema,
      externalFeatures: trainingFeatures
    });
    const predictions = (await model.predict(validationRows.length, {
      featureSchema: validationFeatures.schema,
      externalFeatures: validationFeatures
    })).map(Number);
    if (predictions.length !== validationRows.length || !predictions.every(Number.isFinite)) {
      throw new Error(`${modelType} returned invalid predictions.`);
    }
    const actual = valuesFromRows(validationRows);
    const training = valuesFromRows(trainingRows);
    return {
      ...fold,
      actual,
      predictions,
      featureSnapshot: {
        forecastOrigin: trainingFeatures.forecastOrigin,
        schema: trainingFeatures.schema,
        trainingSnapshotHash: trainingFeatures.snapshotHash,
        validationSnapshotHash: validationFeatures.snapshotHash,
        availableRecordCount: validationFeatures.availableRecordCount,
        excludedUnavailableCount: validationFeatures.excludedUnavailableCount
      },
      metrics: calculateForecastMetrics({
        actual,
        predicted: predictions,
        training,
        seasonalPeriod
      })
    };
  }

  async evaluate({
    modelType,
    parameters,
    data,
    folds,
    seasonalPeriod,
    metricWeights,
    shouldCancel = null,
    featureContext = null
  }) {
    if (!Array.isArray(folds) || folds.length === 0) {
      throw new Error('At least one evaluation fold is required.');
    }
    const evaluatedFolds = [];
    for (const fold of folds) {
      if (shouldCancel) {
        const cancelled = await shouldCancel();
        if (cancelled === true) {
          const error = new Error('Optimization was cancelled.');
          error.code = 'OPTIMIZATION_CANCELLED';
          throw error;
        }
      }
      evaluatedFolds.push(await this.evaluateFold({
        modelType,
        parameters,
        data,
        fold,
        seasonalPeriod,
        featureContext
      }));
    }
    return {
      folds: evaluatedFolds,
      ...aggregateFoldMetrics(evaluatedFolds, metricWeights)
    };
  }
}
