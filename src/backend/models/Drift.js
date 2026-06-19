import { BaseModel } from './BaseModel.js';

export class Drift extends BaseModel {
  static metadata = {
    id: 'drift',
    displayName: 'Drift',
    shortName: 'Drift',
    parameters: [],
    get defaultParameters() {
      return {};
    },
    optimizationParameters: {},
    isSeasonal: false,
    className: 'Drift',
    enabled: true
  };

  static getGridSearchParameters() {
    return [{}];
  }

  train(data) {
    const values = this.extractSalesData(data).map(Number);
    if (values.length < 2 || !values.every(Number.isFinite)) {
      throw new Error('Drift model requires at least two finite observations.');
    }
    this.firstValue = values[0];
    this.lastValue = values.at(-1);
    this.slope = (this.lastValue - this.firstValue) / (values.length - 1);
    this.trained = true;
    return this;
  }

  predict(periods) {
    if (!this.trained) throw new Error('Model must be trained before prediction.');
    return Array.from({ length: periods }, (_, index) =>
      Math.max(0, this.lastValue + ((index + 1) * this.slope))
    );
  }
}
