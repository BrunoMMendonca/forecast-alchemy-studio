import { ARIMAModel } from './ARIMA.js';
import { HoltLinearTrend } from './HoltLinearTrend.js';
import { HoltWinters } from './HoltWinters.js';
import { LinearTrend } from './LinearTrend.js';
import { MovingAverage } from './MovingAverage.js';
import { Naive } from './Naive.js';
import { Drift } from './Drift.js';
import { SARIMAModel } from './SARIMA.js';
import { SeasonalMovingAverage } from './SeasonalMovingAverage.js';
import { SeasonalNaive } from './SeasonalNaive.js';
import { SimpleExponentialSmoothing } from './SimpleExponentialSmoothing.js';
import { TSB } from './TSB.js';

const definitions = [
  {
    id: 'naive',
    engineId: 'naive',
    aliases: [],
    ModelClass: Naive,
    category: 'Baseline',
    description: 'Repeats the most recent observed demand.',
    defaultEnabled: true,
    minimumTrainingObservations: 1,
    demandPatterns: ['all_zero', 'constant', 'smooth', 'erratic', 'intermittent', 'lumpy']
  },
  {
    id: 'drift',
    engineId: 'drift',
    aliases: [],
    ModelClass: Drift,
    category: 'Baseline',
    description: 'Extends the average historical change from the first to last observation.',
    defaultEnabled: true,
    minimumTrainingObservations: 2,
    demandPatterns: ['constant', 'smooth', 'erratic']
  },
  {
    id: 'moving_average',
    engineId: 'moving-average',
    aliases: ['moving-average'],
    ModelClass: MovingAverage,
    category: 'Baseline',
    description: 'Forecasts from the average of the most recent observations.',
    defaultEnabled: true,
    minimumTrainingObservations: 2,
    demandPatterns: ['constant', 'smooth', 'erratic']
  },
  {
    id: 'simple_exponential_smoothing',
    engineId: 'simple-exponential-smoothing',
    aliases: ['simple-exponential-smoothing', 'exponential_smoothing', 'exponential-smoothing'],
    ModelClass: SimpleExponentialSmoothing,
    category: 'Level',
    description: 'Smooths level-only series while giving more weight to recent observations.',
    defaultEnabled: true,
    minimumTrainingObservations: 2,
    demandPatterns: ['constant', 'smooth', 'erratic']
  },
  {
    id: 'double_exponential_smoothing',
    engineId: 'holt-linear-trend',
    aliases: ['holt-linear-trend', 'double-exponential-smoothing'],
    ModelClass: HoltLinearTrend,
    category: 'Trend',
    description: 'Holt smoothing for series with level and trend but no seasonality.',
    defaultEnabled: true,
    minimumTrainingObservations: 2,
    demandPatterns: ['constant', 'smooth', 'erratic']
  },
  {
    id: 'linear_trend',
    engineId: 'linear-trend',
    aliases: ['linear-trend'],
    ModelClass: LinearTrend,
    category: 'Trend',
    description: 'Fits and extrapolates a linear least-squares trend.',
    defaultEnabled: true,
    minimumTrainingObservations: 2,
    demandPatterns: ['smooth', 'erratic']
  },
  {
    id: 'seasonal_moving_average',
    engineId: 'seasonal-moving-average',
    aliases: ['seasonal-moving-average'],
    ModelClass: SeasonalMovingAverage,
    category: 'Seasonal',
    description: 'Combines moving averages with recurring seasonal indices.',
    defaultEnabled: true,
    minimumTrainingObservations: seasonalPeriod => seasonalPeriod,
    demandPatterns: ['smooth', 'erratic']
  },
  {
    id: 'holt_winters',
    engineId: 'holt-winters',
    aliases: ['holt-winters'],
    ModelClass: HoltWinters,
    category: 'Seasonal',
    description: 'Triple exponential smoothing for level, trend, and seasonality.',
    defaultEnabled: true,
    minimumTrainingObservations: seasonalPeriod => seasonalPeriod * 2,
    demandPatterns: ['smooth', 'erratic']
  },
  {
    id: 'seasonal_naive',
    engineId: 'seasonal-naive',
    aliases: ['seasonal-naive'],
    ModelClass: SeasonalNaive,
    category: 'Baseline',
    description: 'Repeats the corresponding value from the previous season.',
    defaultEnabled: true,
    minimumTrainingObservations: seasonalPeriod => seasonalPeriod,
    demandPatterns: ['smooth', 'erratic', 'intermittent', 'lumpy']
  },
  {
    id: 'tsb',
    engineId: 'tsb',
    aliases: ['croston_tsb'],
    ModelClass: TSB,
    category: 'Intermittent',
    description: 'Forecasts demand size and occurrence probability separately.',
    defaultEnabled: true,
    minimumTrainingObservations: 2,
    demandPatterns: ['all_zero', 'intermittent', 'lumpy']
  },
  {
    id: 'arima',
    engineId: 'arima',
    aliases: [],
    ModelClass: ARIMAModel,
    category: 'Advanced',
    description: 'Autoregressive integrated moving-average model for non-seasonal series.',
    defaultEnabled: false,
    minimumTrainingObservations: 10
  },
  {
    id: 'sarima',
    engineId: 'sarima',
    aliases: [],
    ModelClass: SARIMAModel,
    category: 'Advanced',
    description: 'Seasonal ARIMA model for autocorrelated series with recurring patterns.',
    defaultEnabled: false,
    minimumTrainingObservations: seasonalPeriod => seasonalPeriod * 2
  }
];

const byAnyId = new Map();
for (const definition of definitions) {
  for (const id of [definition.id, definition.engineId, ...definition.aliases]) {
    byAnyId.set(id, definition);
  }
}

export function getModelDefinitions() {
  return definitions;
}

export function getModelDefinition(modelId) {
  return byAnyId.get(modelId) || null;
}

export function getCanonicalModelId(modelId) {
  return getModelDefinition(modelId)?.id || null;
}

export function getEngineModelId(modelId) {
  return getModelDefinition(modelId)?.engineId || null;
}

export function getMinimumTrainingObservations(modelId, seasonalPeriod = 12) {
  const definition = getModelDefinition(modelId);
  if (!definition) return null;
  const requirement = definition.minimumTrainingObservations;
  return typeof requirement === 'function'
    ? requirement(seasonalPeriod)
    : requirement;
}

export function getPublicModelMetadata(seasonalPeriod = 12) {
  return definitions.map(definition => {
    const metadata = definition.ModelClass.metadata || {};
    const minObservations = getMinimumTrainingObservations(definition.id, seasonalPeriod);
    return {
      id: definition.id,
      engineId: definition.engineId,
      displayName: metadata.displayName || metadata.shortName || definition.id,
      name: metadata.displayName || metadata.shortName || definition.id,
      description: definition.description,
      category: definition.category,
      isSeasonal: Boolean(metadata.isSeasonal),
      enabled: definition.defaultEnabled,
      defaultEnabled: definition.defaultEnabled,
      parameters: metadata.parameters || [],
      defaultParameters: metadata.defaultParameters || {},
      capabilities: {
        optimization: 'grid',
        probabilistic: false,
        machineLearning: false,
        fitPredictContract: 1,
        artifactFormat: 'forecast-alchemy-model/v1',
        supportsSerialization: true,
        supportsExogenousData: false,
        featureSchema: {
          target: 'Sales',
          timestamp: 'Date',
          entity: 'Material Code',
          exogenous: []
        },
        requiresSeasonality: Boolean(metadata.isSeasonal),
        demandPatterns: definition.demandPatterns || []
      },
      requirements: {
        minObservations,
        minTrainingObservations: minObservations,
        seasonalPeriod
      }
    };
  });
}
