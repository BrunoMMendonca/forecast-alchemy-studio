import { BaseModel } from './BaseModel.js';

export class TSB extends BaseModel {
  static metadata = {
    id: 'tsb',
    displayName: 'TSB Intermittent Demand',
    shortName: 'TSB',
    parameters: [
      {
        name: 'alpha',
        type: 'number',
        default: 0.2,
        min: 0.01,
        max: 0.99,
        step: 0.01,
        visible: true,
        label: 'Demand-size smoothing',
        description: 'Smoothing applied when non-zero demand occurs.'
      },
      {
        name: 'beta',
        type: 'number',
        default: 0.2,
        min: 0.01,
        max: 0.99,
        step: 0.01,
        visible: true,
        label: 'Occurrence smoothing',
        description: 'Smoothing applied to the probability of non-zero demand.'
      }
    ],
    get defaultParameters() {
      return Object.fromEntries(this.parameters.map(parameter => [
        parameter.name,
        parameter.default
      ]));
    },
    optimizationParameters: {
      alpha: [0.1, 0.2, 0.3, 0.5],
      beta: [0.1, 0.2, 0.3, 0.5]
    },
    isSeasonal: false,
    className: 'TSB',
    enabled: true
  };

  constructor(parameters = TSB.metadata.defaultParameters) {
    super(parameters);
    this.alpha = Number(parameters.alpha ?? 0.2);
    this.beta = Number(parameters.beta ?? 0.2);
  }

  train(data) {
    const values = this.extractSalesData(data).map(Number);
    if (values.length < 2 || !values.every(Number.isFinite)) {
      throw new Error('TSB requires at least two finite observations.');
    }
    if (values.some(value => value < 0)) {
      throw new Error('TSB requires non-negative demand.');
    }
    const firstNonZero = values.find(value => value > 0);
    this.demandSize = firstNonZero ?? 0;
    this.occurrenceProbability = values[0] > 0 ? 1 : 0;
    for (const value of values.slice(1)) {
      const occurred = value > 0 ? 1 : 0;
      this.occurrenceProbability =
        (this.beta * occurred) + ((1 - this.beta) * this.occurrenceProbability);
      if (occurred) {
        this.demandSize =
          (this.alpha * value) + ((1 - this.alpha) * this.demandSize);
      }
    }
    this.trained = true;
    return this;
  }

  predict(periods) {
    if (!this.trained) throw new Error('Model must be trained before prediction.');
    return new Array(periods).fill(this.demandSize * this.occurrenceProbability);
  }
}
