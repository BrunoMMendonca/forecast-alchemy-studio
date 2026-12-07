import { pgPool } from '../db.js';
import {
  getEngineModelId,
  getModelDefinitions,
  getMinimumTrainingObservations
} from './registry.js';

// Helper function to get seasonal periods from frequency
function getSeasonalPeriodsFromFrequency(frequency) {
  switch (frequency) {
    case 'daily': return 7; // weekly seasonality
    case 'weekly': return 52; // yearly seasonality
    case 'monthly': return 12; // yearly seasonality
    case 'quarterly': return 4; // yearly seasonality
    case 'yearly': return 1; // no seasonality
    default: return 12; // default to monthly
  }
}

// Helper function to get seasonal period from global settings
async function getSeasonalPeriodFromSettings() {
  try {
    const result = await pgPool.query("SELECT value FROM settings WHERE key = 'global_seasonalPeriods'", []);
    if (result.rows.length > 0) {
        try {
        const seasonalPeriods = JSON.parse(result.rows[0].value);
        return seasonalPeriods;
        } catch (e) {
          console.error('Error parsing seasonal periods setting:', e);
        return 12; // default to monthly
        }
      } else {
        // Fallback: try to get from frequency setting
      const freqResult = await pgPool.query("SELECT value FROM settings WHERE key = 'global_frequency'", []);
      if (freqResult.rows.length > 0) {
            try {
          const frequency = JSON.parse(freqResult.rows[0].value);
              const seasonalPeriods = getSeasonalPeriodsFromFrequency(frequency);
          return seasonalPeriods;
            } catch (e) {
              console.error('Error parsing frequency setting:', e);
          return 12; // default to monthly
            }
          } else {
        return 12; // default to monthly
          }
    }
  } catch (error) {
    console.error('Error getting seasonal period from settings:', error);
    return 12; // default to monthly
  }
}

// Model factory for creating and managing forecasting models
export class ModelFactory {
  constructor() {
    this.models = new Map();
    this.metadata = new Map();
    this.registerAllModels();
  }

  // Dynamically register all models
  registerAllModels() {
    for (const definition of getModelDefinitions()) {
      const { ModelClass, engineId } = definition;
      this.models.set(engineId, ModelClass);
      this.metadata.set(engineId, ModelClass.metadata);
    }
  }

  // Create a model instance with automatic seasonal period handling
  async createModel(modelType, parameters = {}, seasonalPeriod = null) {
    const engineModelId = getEngineModelId(modelType) || modelType;
    const ModelClass = this.models.get(engineModelId);
    if (!ModelClass) {
      throw new Error(`Unknown model type: ${modelType}`);
    }
    const issues = this.validateParameterRanges(engineModelId, parameters);
    if (issues.length > 0) {
      throw new Error(`Parameter validation failed for ${modelType}: ${issues.join('; ')}`);
    }
    const modelInfo = this.metadata.get(engineModelId);
    if (modelInfo && modelInfo.isSeasonal) {
      if (!seasonalPeriod) throw new Error('seasonalPeriod is required for seasonal models');
      const model = new ModelClass(parameters, seasonalPeriod);
      model.modelContext = { seasonalPeriod };
      return model;
    } else {
      const model = new ModelClass(parameters);
      model.modelContext = { seasonalPeriod: seasonalPeriod || null };
      return model;
    }
  }

  deserializeModel(modelType, artifact) {
    const engineModelId = getEngineModelId(modelType) || modelType;
    const ModelClass = this.models.get(engineModelId);
    if (!ModelClass || typeof ModelClass.deserialize !== 'function') {
      throw new Error(`Model ${modelType} does not support artifact deserialization.`);
    }
    return ModelClass.deserialize(artifact);
  }

  // Synchronous version for cases where async is not available
  createModelSync(modelType, parameters = {}, seasonalPeriod = 12) {
    const engineModelId = getEngineModelId(modelType) || modelType;
    const ModelClass = this.models.get(engineModelId);
    
    if (!ModelClass) {
      throw new Error(`Unknown model type: ${modelType}`);
    }
    const issues = this.validateParameterRanges(engineModelId, parameters);
    if (issues.length > 0) {
      throw new Error(`Parameter validation failed for ${modelType}: ${issues.join('; ')}`);
    }
    
    // Check if this is a seasonal model
    const modelInfo = this.metadata.get(engineModelId);
    if (modelInfo && modelInfo.isSeasonal) {
      return new ModelClass(parameters, seasonalPeriod);
    } else {
      // For non-seasonal models, create normally
      return new ModelClass(parameters);
    }
  }

  // Get available model types
  getAvailableModels() {
    return Array.from(this.models.keys());
  }

  // Get model information
  getModelInfo(modelType) {
    return this.metadata.get(getEngineModelId(modelType) || modelType) || null;
  }

  // Get model class
  getModelClass(modelType) {
    return this.models.get(getEngineModelId(modelType) || modelType) || null;
  }

  // Get all model information
  getAllModelInfo() {
    return Array.from(this.metadata.values());
  }

  // Validate model parameters
  validateParameters(modelType, parameters) {
    const engineModelId = getEngineModelId(modelType) || modelType;
    const ModelClass = this.models.get(engineModelId);
    
    if (!ModelClass) {
      throw new Error(`Unknown model type: ${modelType}`);
    }
    
    // Validate parameter ranges before creating model
    const issues = this.validateParameterRanges(engineModelId, parameters);
    
    if (issues.length > 0) {
      const errorMessage = `Parameter validation failed for ${modelType}:\n${issues.join('\n')}`;
      console.error(`[ModelFactory] ❌ ${errorMessage}`);
      throw new Error(errorMessage);
    }
    
    // Create instance to validate parameters using the sync method
    const instance = this.createModelSync(modelType, parameters);
    return instance.getParameters();
  }

  // Validate parameter ranges to prevent numerical issues
  validateParameterRanges(modelType, parameters) {
    const issues = [];
    
    // Define safe parameter ranges for each model type
    const parameterRanges = {
      'simple-exponential-smoothing': {
        alpha: { min: 0.01, max: 0.99, description: 'Smoothing factor' }
      },
      'holt-linear-trend': {
        alpha: { min: 0.01, max: 0.99, description: 'Level smoothing factor' },
        beta: { min: 0.01, max: 0.99, description: 'Trend smoothing factor' }
      },
      'holt-winters': {
        alpha: { min: 0.01, max: 0.99, description: 'Level smoothing factor' },
        beta: { min: 0.01, max: 0.99, description: 'Trend smoothing factor' },
        gamma: { min: 0.01, max: 0.99, description: 'Seasonal smoothing factor' }
      },
      'moving-average': {
        window: { min: 2, max: 50, description: 'Moving average window size' }
      },
      'seasonal-moving-average': {
        window: { min: 2, max: 20, description: 'Moving average window size' }
      },
      'arima': {
        p: { min: 0, max: 5, description: 'AR order' },
        d: { min: 0, max: 2, description: 'Differencing order' },
        q: { min: 0, max: 5, description: 'MA order' }
      },
      'sarima': {
        p: { min: 0, max: 3, description: 'AR order' },
        d: { min: 0, max: 1, description: 'Differencing order' },
        q: { min: 0, max: 3, description: 'MA order' },
        P: { min: 0, max: 2, description: 'Seasonal AR order' },
        D: { min: 0, max: 1, description: 'Seasonal differencing order' },
        Q: { min: 0, max: 2, description: 'Seasonal MA order' }
      }
    };

    const ranges = parameterRanges[modelType];
    if (ranges) {
      for (const [paramName, range] of Object.entries(ranges)) {
        if (parameters[paramName] !== undefined) {
          const value = parameters[paramName];
          
          // Check if value is a valid number
          if (typeof value !== 'number' || isNaN(value) || !isFinite(value)) {
            issues.push(`${paramName} (${range.description}): Invalid value "${value}" - must be a finite number`);
            continue;
          }
          
          // Check range
          if (value < range.min || value > range.max) {
            issues.push(`${paramName} (${range.description}): Value ${value} is outside safe range [${range.min}, ${range.max}]`);
          }
          
          // Additional checks for specific parameters
          if (paramName === 'alpha' || paramName === 'beta' || paramName === 'gamma') {
            if (value <= 0 || value >= 1) {
              issues.push(`${paramName} (${range.description}): Value ${value} should be between 0 and 1 (exclusive)`);
            }
          }
          
          if (paramName === 'window') {
            if (value < 2 || !Number.isInteger(value)) {
              issues.push(`${paramName} (${range.description}): Value ${value} must be an integer of at least 2`);
            }
          }
          
          if (paramName === 'p' || paramName === 'q' || paramName === 'P' || paramName === 'Q') {
            if (value < 0 || !Number.isInteger(value)) {
              issues.push(`${paramName} (${range.description}): Value ${value} must be a non-negative integer`);
            }
          }
          
          if (paramName === 'd' || paramName === 'D') {
            if (value < 0 || value > 2 || !Number.isInteger(value)) {
              issues.push(`${paramName} (${range.description}): Value ${value} must be 0, 1, or 2`);
            }
          }
        }
      }
    }

    const modelClass = this.models.get(modelType);
    for (const parameter of modelClass?.metadata?.parameters || []) {
      if (parameters[parameter.name] === undefined) continue;
      const value = parameters[parameter.name];
      if (parameter.type === 'number') {
        if (!Number.isFinite(Number(value))) {
          issues.push(`${parameter.name}: must be a finite number`);
          continue;
        }
        if (parameter.min !== undefined && Number(value) < parameter.min) {
          issues.push(`${parameter.name}: must be at least ${parameter.min}`);
        }
        if (parameter.max !== undefined && Number(value) > parameter.max) {
          issues.push(`${parameter.name}: must be at most ${parameter.max}`);
        }
      }
      if (
        parameter.type === 'select'
        && Array.isArray(parameter.options)
        && !parameter.options.some(option => (option.value ?? option) === value)
      ) {
        issues.push(`${parameter.name}: unsupported option "${value}"`);
      }
    }

    return issues;
  }

  // Get minimum data requirements for each model type
  getModelDataRequirements(seasonalPeriod = 12) {
    return Object.fromEntries(getModelDefinitions().flatMap(definition => {
      const minObservations = getMinimumTrainingObservations(definition.id, seasonalPeriod);
      const requirement = {
        minObservations,
        description: definition.ModelClass.metadata?.isSeasonal
          ? `Requires at least ${minObservations} training observations for seasonal period ${seasonalPeriod}`
          : `Requires at least ${minObservations} training observations`,
        isSeasonal: Boolean(definition.ModelClass.metadata?.isSeasonal)
      };
      return [
        [definition.id, requirement],
        [definition.engineId, requirement]
      ];
    }));
  }

  // Check if a model is compatible with the given data
  isModelCompatible(modelType, dataLength, seasonalPeriod = 12) {
    const requirements = this.getModelDataRequirements(seasonalPeriod);
    const modelReq = requirements[modelType];
    
    if (!modelReq) {
      // For unknown models, assume they need at least 5 observations
      return dataLength >= 5;
    }
    
    return dataLength >= modelReq.minObservations;
  }
}

// Export singleton instance
export const modelFactory = new ModelFactory();
