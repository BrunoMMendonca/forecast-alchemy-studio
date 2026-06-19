import assert from 'node:assert/strict';
import { GridOptimizer } from '../src/backend/optimization/GridOptimizer.js';
import { modelFactory } from '../src/backend/models/index.js';
import { BaseModel } from '../src/backend/models/BaseModel.js';
import {
  getCanonicalModelId,
  getEngineModelId,
  getMinimumTrainingObservations,
  getModelDefinitions,
  getPublicModelMetadata
} from '../src/backend/models/registry.js';

const definitions = getModelDefinitions();
assert.equal(new Set(definitions.map(model => model.id)).size, definitions.length);
assert.equal(new Set(definitions.map(model => model.engineId)).size, definitions.length);
assert.equal(getCanonicalModelId('holt-winters'), 'holt_winters');
assert.equal(getEngineModelId('holt_winters'), 'holt-winters');
assert.equal(getCanonicalModelId('exponential_smoothing'), 'simple_exponential_smoothing');
assert.equal(getMinimumTrainingObservations('holt_winters', 12), 24);
assert.equal(getMinimumTrainingObservations('seasonal_naive', 52), 52);

const metadata = getPublicModelMetadata(12);
assert.equal(metadata.length, definitions.length);
assert(metadata.every(model => Array.isArray(model.parameters)));
assert(metadata.every(model => model.defaultParameters && model.capabilities));
assert.equal(metadata.find(model => model.id === 'arima').enabled, false);
assert.equal(metadata.find(model => model.id === 'moving_average').enabled, true);
assert(metadata.every(model => model.capabilities.fitPredictContract === 1));
assert(metadata.every(model => model.capabilities.supportsSerialization === true));
assert(metadata.every(model => model.capabilities.featureSchema.target === 'Sales'));

const serializableNaive = await modelFactory.createModel('naive');
await serializableNaive.fit([{ Sales: 2 }, { Sales: 5 }], {
  featureSchema: { target: 'Sales', exogenous: [] }
});
const naiveArtifact = serializableNaive.serialize();
const restoredNaive = modelFactory.deserializeModel('naive', naiveArtifact);
assert.deepEqual(restoredNaive.predict(3), [5, 5, 5]);
assert.equal(naiveArtifact.artifactFormat, 'forecast-alchemy-model/v1');

class FixtureMLModel extends BaseModel {
  static metadata = {
    id: 'fixture-ml',
    parameters: [],
    defaultParameters: {},
    optimizationParameters: {}
  };

  fit(rows, context = {}) {
    this.modelContext = context;
    this.mean = rows.reduce((sum, row) => sum + row.Sales, 0) / rows.length;
    this.trained = true;
    return this;
  }

  predict(periods) {
    return new Array(periods).fill(this.mean);
  }
}
const fixtureML = new FixtureMLModel();
fixtureML.fit([{ Sales: 4 }, { Sales: 8 }], {
  featureSchema: { target: 'Sales', exogenous: ['promotion'] },
  randomSeed: 19
});
const restoredFixtureML = FixtureMLModel.deserialize(fixtureML.serialize());
assert.deepEqual(restoredFixtureML.predict(2), [6, 6]);
assert.deepEqual(
  restoredFixtureML.modelContext.featureSchema.exogenous,
  ['promotion']
);
await assert.rejects(
  () => modelFactory.createModel('simple_exponential_smoothing', { alpha: 0 }),
  /Parameter validation failed/
);
await assert.rejects(
  () => modelFactory.createModel('moving_average', { window: 2.5 }),
  /Parameter validation failed/
);
const multiplicative = await modelFactory.createModel(
  'holt_winters',
  { alpha: 0.3, beta: 0.1, gamma: 0.1, type: 'multiplicative' },
  2
);
assert.throws(
  () => multiplicative.train([
    { Sales: 10 },
    { Sales: 0 },
    { Sales: 12 },
    { Sales: 13 }
  ]),
  /strictly positive/
);
const tsb = await modelFactory.createModel('tsb', { alpha: 0.2, beta: 0.2 });
assert.throws(
  () => tsb.train([{ Sales: 1 }, { Sales: -1 }]),
  /non-negative/
);

const optimizer = new GridOptimizer();
const monthlyData = Array.from({ length: 36 }, (_, index) => ({
  'Material Code': 'REGISTRY-TEST',
  Date: new Date(Date.UTC(2023 + Math.floor(index / 12), index % 12, 1))
    .toISOString()
    .slice(0, 10),
  Sales: 100 + (index * 2) + [0, 20, -5, 15, 0, 25, -10, 10, 5, 30, -5, 10][index % 12]
}));

for (const modelId of definitions.filter(model => model.defaultEnabled).map(model => model.id)) {
  const modelData = modelId === 'tsb'
    ? Array.from({ length: 36 }, (_, index) => ({
        'Material Code': 'REGISTRY-TEST',
        Date: new Date(Date.UTC(2023 + Math.floor(index / 12), index % 12, 1))
          .toISOString()
          .slice(0, 10),
        Sales: index % 5 === 0 ? 100 + index : 0
      }))
    : monthlyData;
  const result = await optimizer.runGridSearch(
    modelData,
    [getEngineModelId(modelId)],
    null,
    'monthly',
    12,
    { mape: 0.4, rmse: 0.3, mae: 0.2, accuracy: 0.1 }
  );
  assert(result.results.some(item => item.success), `${modelId} produced no successful result`);
  assert(Number.isFinite(result.bestResult.compositeScore), `${modelId} has no composite score`);
}

const weightedResults = [
  { success: true, wape: 0.12, rmsse: 0.8, mase: 0.7, biasPercent: 0.04 },
  { success: true, wape: 0.04, rmsse: 0.6, mase: 0.5, biasPercent: 0.01 }
];
optimizer.scoreResults(weightedResults);
assert(weightedResults[1].compositeScore > weightedResults[0].compositeScore);

console.log(`Model foundation checks passed for ${definitions.length} registered models.`);
