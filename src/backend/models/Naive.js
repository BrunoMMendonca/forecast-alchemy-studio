import { BaseModel } from './BaseModel.js';

export class Naive extends BaseModel {
  static metadata = {
    id: 'naive',
    displayName: 'Naive',
    shortName: 'Naive',
    parameters: [],
    get defaultParameters() {
      return {};
    },
    optimizationParameters: {},
    isSeasonal: false,
    className: 'Naive',
    enabled: true
  };

  static getGridSearchParameters() {
    return [{}];
  }

  train(data) {
    const values = this.extractSalesData(data).map(Number);
    if (values.length < 1 || !values.every(Number.isFinite)) {
      throw new Error('Naive model requires at least one finite observation.');
    }
    this.lastValue = values.at(-1);
    this.trained = true;
    return this;
  }

  predict(periods) {
    if (!this.trained) throw new Error('Model must be trained before prediction.');
    return new Array(periods).fill(this.lastValue);
  }
}
