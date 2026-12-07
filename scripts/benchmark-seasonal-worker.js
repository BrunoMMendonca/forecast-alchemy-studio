import { parentPort, workerData } from 'node:worker_threads';
import { HoltWinters } from '../src/backend/models/HoltWinters.js';
import { SeasonalMovingAverage } from '../src/backend/models/SeasonalMovingAverage.js';
import { SeasonalNaive } from '../src/backend/models/SeasonalNaive.js';

const models = [
  ['seasonal_naive', () => new SeasonalNaive({}, 12)],
  ['seasonal_moving_average', () => new SeasonalMovingAverage({ window: 3 }, 12)],
  ['holt_winters', () => new HoltWinters({ alpha: 0.3, beta: 0.1, gamma: 0.1, type: 'additive' }, 12)],
];
const durations = [];
let failures = 0;
for (const series of workerData.series) {
  for (const [modelName, create] of models) {
    const started = performance.now();
    try {
      const model = create();
      model.train(series.values);
      const predictions = model.predict(12);
      if (predictions.length !== 12 || predictions.some(value => !Number.isFinite(value))) {
        throw new Error(`${modelName} returned invalid predictions.`);
      }
    } catch {
      failures++;
    }
    durations.push(performance.now() - started);
  }
}
parentPort.postMessage({ durations, failures, tasks: durations.length });
