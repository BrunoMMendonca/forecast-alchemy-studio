import { modelFactory } from '../models/index.js';
import { getModelDefinition } from '../models/registry.js';
import { classifyDemand } from './DemandClassifier.js';
import { createSearchStrategy } from './SearchStrategies.js';
import {
  createEvaluationPlan,
  scoreForecastMetrics,
  TimeSeriesEvaluator
} from './TimeSeriesEvaluator.js';

export class OptimizationCancelledError extends Error {
  constructor(message = 'Optimization was cancelled.') {
    super(message);
    this.name = 'OptimizationCancelledError';
    this.code = 'OPTIMIZATION_CANCELLED';
  }
}

export class OptimizationBudgetError extends Error {
  constructor(message, code = 'OPTIMIZATION_BUDGET_EXCEEDED') {
    super(message);
    this.name = 'OptimizationBudgetError';
    this.code = code;
  }
}

export class GridOptimizer {
  constructor() {
    this.modelFactory = modelFactory;
    this.evaluator = new TimeSeriesEvaluator({ modelFactory });
  }

  scoreResults(results, metricWeights = null) {
    for (const result of results) {
      if (!result.success) {
        result.compositeScore = -Infinity;
        continue;
      }
      const scored = scoreForecastMetrics({
        wape: result.wape ?? (Number.isFinite(result.mape) ? result.mape / 100 : null),
        rmsse: result.rmsse ?? null,
        mase: result.mase ?? null,
        biasPercent: result.biasPercent ?? null
      }, metricWeights);
      result.compositeScore = scored.score;
      result.metricWeights = scored.weights;
      result.objectiveLoss = scored.loss;
    }
    return results;
  }

  // Get parameter grids dynamically from model metadata
  getParameterGrids() {
    const grids = {};
    const availableModels = this.modelFactory.getAvailableModels();
    
    for (const modelId of availableModels) {
      const modelClass = this.modelFactory.getModelClass(modelId);
      if (modelClass && modelClass.metadata && modelClass.metadata.optimizationParameters) {
        // Special handling for SARIMA to use dynamic seasonal periods
        if (modelId === 'sarima') {
          // SARIMA parameters will be generated dynamically in runGridSearch
          grids[modelId] = []; // Placeholder - will be replaced
        } else {
          grids[modelId] = modelClass.metadata.optimizationParameters;
        }
      }
    }
    
    return grids;
  }

  // Generate SARIMA parameters with the correct seasonal period
  async generateSARIMAParameters() {
    // Get seasonal period from global settings (this should match the dataset frequency)
    try {
      const { pgPool } = await import('../db.js');
      const result = await pgPool.query("SELECT value FROM settings WHERE key = 'global_seasonalPeriods'", []);
      
      if (result.rows.length > 0) {
            try {
          const seasonalPeriods = JSON.parse(result.rows[0].value);
          return this.createSARIMAParameters(seasonalPeriods);
            } catch (e) {
              console.error('Error parsing seasonal periods setting:', e);
              // Fallback: try to get from frequency setting
          const freqResult = await pgPool.query("SELECT value FROM settings WHERE key = 'global_frequency'", []);
          if (freqResult.rows.length > 0) {
                  try {
              const frequency = JSON.parse(freqResult.rows[0].value);
                    const seasonalPeriods = this.getSeasonalPeriodsFromFrequency(frequency);
              return this.createSARIMAParameters(seasonalPeriods);
                  } catch (e) {
                    console.error('Error parsing frequency setting:', e);
                    // Default to monthly (12)
              return this.createSARIMAParameters(12);
                  }
                } else {
                  // Default to monthly (12)
            return this.createSARIMAParameters(12);
                }
            }
          } else {
            // Fallback: try to get from frequency setting
        const freqResult = await pgPool.query("SELECT value FROM settings WHERE key = 'global_frequency'", []);
        if (freqResult.rows.length > 0) {
                try {
            const frequency = JSON.parse(freqResult.rows[0].value);
                  const seasonalPeriods = this.getSeasonalPeriodsFromFrequency(frequency);
            return this.createSARIMAParameters(seasonalPeriods);
                } catch (e) {
                  console.error('Error parsing frequency setting:', e);
                  // Default to monthly (12)
            return this.createSARIMAParameters(12);
                }
              } else {
                // Default to monthly (12)
          return this.createSARIMAParameters(12);
              }
          }
      } catch (error) {
        console.error('Error getting seasonal periods for SARIMA:', error);
        // Default to monthly (12)
      return this.createSARIMAParameters(12);
      }
  }

  // Helper function to get seasonal periods from frequency
  getSeasonalPeriodsFromFrequency(frequency) {
    switch (frequency) {
      case 'daily': return 7; // weekly seasonality
      case 'weekly': return 52; // yearly seasonality
      case 'monthly': return 12; // yearly seasonality
      case 'quarterly': return 4; // yearly seasonality
      case 'yearly': return 1; // no seasonality
      default: return 12; // default to monthly
    }
  }

  // Create SARIMA parameters with the correct seasonal period
  createSARIMAParameters(seasonalPeriod) {
    
    // If seasonal period is 1 (yearly), SARIMA doesn't make sense - return empty array
    if (seasonalPeriod === 1) {
      return [];
    }

    return [
      // Simple SARIMA configurations with the correct seasonal period
      { p: 1, d: 1, q: 1, P: 1, D: 0, Q: 0, s: seasonalPeriod, verbose: false },
      { p: 1, d: 1, q: 1, P: 0, D: 0, Q: 1, s: seasonalPeriod, verbose: false },
      { p: 1, d: 1, q: 1, P: 0, D: 1, Q: 0, s: seasonalPeriod, verbose: false },
      { p: 1, d: 1, q: 1, P: 1, D: 0, Q: 1, s: seasonalPeriod, verbose: false },
      { p: 2, d: 1, q: 2, P: 1, D: 0, Q: 1, s: seasonalPeriod, verbose: false },
      { p: 1, d: 0, q: 1, P: 1, D: 0, Q: 0, s: seasonalPeriod, verbose: false },
      { p: 2, d: 0, q: 2, P: 1, D: 0, Q: 1, s: seasonalPeriod, verbose: false },
      { p: 0, d: 1, q: 1, P: 0, D: 0, Q: 1, s: seasonalPeriod, verbose: false },
      { p: 1, d: 1, q: 0, P: 1, D: 0, Q: 0, s: seasonalPeriod, verbose: false },
      
      // AutoSARIMA with the correct seasonal period
      { auto: true, s: seasonalPeriod, verbose: false }
    ];
  }

  // Generate all parameter combinations for a model type
  generateParameterCombinations(modelType, seasonalPeriod = null) {
    // For ARIMA and SARIMA, only use auto configuration for grid search
    if (modelType === 'arima') {
      return [{ auto: true, verbose: false }];
    }
    if (modelType === 'sarima') {
      // Use correct seasonal period
      return [{ auto: true, s: seasonalPeriod || 12, verbose: false }];
    }

    // Get model class to check if it should be included in grid search
    const modelClass = this.modelFactory.getModelClass(modelType);
    if (!modelClass) {
      throw new Error(`Unknown model type: ${modelType}`);
    }

    // Check if model should be included in grid search
    if (!modelClass.shouldIncludeInGridSearch()) {
      return []; // Model opts out of grid search
    }

    // Get grid search parameters from the model itself
    const modelGridParams = modelClass.getGridSearchParameters(seasonalPeriod);
    if (modelGridParams !== null) {
      return modelGridParams; // Model provides its own grid search parameters
    }

    // Fall back to the standard grid search logic
    const grids = this._customGrids || this.getParameterGrids();
    const grid = grids[modelType];
    if (!grid) {
      throw new Error(`No parameter grid defined for model type: ${modelType}`);
    }
    
    // If the grid is an array of explicit configurations, return it directly.
    if (Array.isArray(grid)) {
      return grid;
    }
    const combinations = [];
    const keys = Object.keys(grid);
    // Generate cartesian product of all parameter values
    const generateCombinations = (current, index) => {
      if (index === keys.length) {
        combinations.push({ ...current });
        return;
      }
      const key = keys[index];
      const values = grid[key];
      for (const value of values) {
        current[key] = value;
        generateCombinations(current, index + 1);
      }
    };
    generateCombinations({}, 0);
    return combinations;
  }

  // Split data into training and validation sets
  splitData(data, validationRatio = 0.2) {
    const splitIndex = Math.floor(data.length * (1 - validationRatio));
    return {
      training: data.slice(0, splitIndex),
      validation: data.slice(splitIndex)
    };
  }

  // Validate and preprocess data before optimization
  validateAndPreprocessData(data) {
 
    
    // Extract sales values and log their types
    const salesValues = data.map((d, index) => {
      let sales;
      if (typeof d === 'object') {
        // Robust, case-insensitive sales extraction - fixed to handle zero values
        sales = d.Sales ?? d.sales ?? d.value ?? d.amount ?? undefined;
        if (sales === undefined) {
          console.error(`[GridOptimizer] 🚨 No sales property found at index ${index}. Available properties:`, Object.keys(d));
          console.error(`[GridOptimizer] 🚨 Row data:`, d);
          sales = 0;
        }
      } else {
        sales = d;
      }
      
      // Log any problematic values
      if (isNaN(sales) || !isFinite(sales)) {
        console.error(`[GridOptimizer] 🚨 Invalid value at index ${index}:`, {
          originalData: d,
          extractedSales: sales,
          type: typeof sales,
          isNaN: isNaN(sales),
          isFinite: isFinite(sales)
        });
      }
      
      return sales;
    });
    


    // Check for basic data quality issues
    const issues = [];
    
    // Check for NaN or Infinity
    const hasNaN = salesValues.some(v => isNaN(v));
    const hasInfinity = salesValues.some(v => !isFinite(v));
    
    if (hasNaN) {
      console.error(`[GridOptimizer] 🚨 Found NaN values in sales data`);
      // Log the specific indices where NaN values occur
      const nanIndices = salesValues.map((v, i) => isNaN(v) ? i : -1).filter(i => i !== -1);
      console.error(`[GridOptimizer] 🚨 NaN values found at indices:`, nanIndices.slice(0, 10)); // Limit to first 10
      issues.push('Data contains NaN values');
    }
    if (hasInfinity) {
      console.error(`[GridOptimizer] 🚨 Found Infinity values in sales data`);
      // Log the specific indices where Infinity values occur
      const infinityIndices = salesValues.map((v, i) => !isFinite(v) ? i : -1).filter(i => i !== -1);
      console.error(`[GridOptimizer] 🚨 Infinity values found at indices:`, infinityIndices.slice(0, 10)); // Limit to first 10
      issues.push('Data contains Infinity values');
    }

    // If there are critical issues, throw an error
    if (issues.length > 0) {
      const errorMessage = `Data validation failed:\n${issues.join('\n')}`;
      console.error(`[GridOptimizer] ❌ ${errorMessage}`);
      throw new Error(errorMessage);
    }

    // Preprocess data if needed
    let processedData = [...data];
    
    // Replace any remaining NaN/Infinity with 0 (shouldn't happen after validation, but just in case)
    processedData = processedData.map(d => {
      if (typeof d === 'object') {
        const sales = d.Sales ?? d.sales ?? d.value ?? d.amount ?? 0;
        if (isNaN(sales) || !isFinite(sales)) {
          return { ...d, sales: 0, Sales: 0, value: 0, amount: 0 };
        }
      } else if (isNaN(d) || !isFinite(d)) {
        return 0;
      }
      return d;
    });

    return processedData;
  }

  // Validate which models can work with the given data
  validateModelCompatibility(
    data,
    modelTypes,
    seasonalPeriod = null,
    evaluationConfig = {},
    demandProfile = null
  ) {
    const dataLength = data.length;
    const horizon = Number(evaluationConfig.horizon || 3);
    const trainingDataLength = dataLength - horizon;
    
    const validModels = [];
    const invalidModels = [];


    // Get model requirements from ModelFactory for consistency
    const requirements = this.modelFactory.getModelDataRequirements(seasonalPeriod || 12);

    for (const modelType of modelTypes) {
      let isValid = true;
      let reason = '';
      const definition = getModelDefinition(modelType);
      const supportedPatterns = definition?.demandPatterns || [];
      if (
        demandProfile
        && supportedPatterns.length > 0
        && !supportedPatterns.includes(demandProfile.classification)
      ) {
        isValid = false;
        reason = `${definition.id} is not eligible for ${demandProfile.classification} demand.`;
      }

      const req = requirements[modelType];
      if (isValid && !req) {
        // For unknown models, assume they need at least 5 training observations
        if (trainingDataLength < 5) {
          isValid = false;
          reason = `${modelType} requires at least 5 training observations plus a ${horizon}-period final horizon`;
        }
      } else if (isValid) {
        const minTrain = Number(req.minObservations);
        if (trainingDataLength < minTrain) {
          isValid = false;
          reason = `${modelType} requires at least ${minTrain} training observations plus a ${horizon}-period final horizon`;
        }
      }

      if (isValid) {
        validModels.push(modelType);
      } else {
        invalidModels.push({ modelType, reason });
      }
    }

    if (validModels.length === 0) {
      throw new Error(`No models are compatible with the available data (${trainingDataLength} training points from ${dataLength} total points). Consider using models with lower data requirements or collecting more data.`);
    }

    if (invalidModels.length > 0) {
    }

    return {
      validModels,
      invalidModels,
      totalModels: modelTypes.length,
      compatibleModels: validModels.length
    };
  }

  // Evaluate a single model configuration
  async evaluateModel(
    modelType,
    parameters,
    data,
    folds,
    seasonalPeriod = null,
    metricWeights = null,
    shouldCancel = null,
    featureContext = null
  ) {
    const startTime = Date.now();
    try {
      const evaluation = await this.evaluator.evaluate({
        modelType,
        parameters,
        data,
        folds,
        seasonalPeriod,
        metricWeights,
        shouldCancel,
        featureContext
      });
      const duration = Date.now() - startTime;
      return {
        modelType,
        parameters,
        ...evaluation.metrics,
        mape: evaluation.metrics.wape === null ? null : evaluation.metrics.wape * 100,
        accuracy: evaluation.metrics.wape === null
          ? null
          : Math.max(0, 100 * (1 - evaluation.metrics.wape)),
        compositeScore: evaluation.score,
        objectiveLoss: evaluation.loss,
        metricWeights: evaluation.weights,
        objective: evaluation.objective,
        folds: evaluation.folds,
        intervalCalibration: evaluation.intervalCalibration,
        success: true,
        error: null,
        duration
      };
    } catch (error) {
      if (error.code === 'OPTIMIZATION_CANCELLED') {
        throw new OptimizationCancelledError(error.message);
      }
      if (error.code?.startsWith('OPTIMIZATION_')) {
        throw error;
      }
      const duration = Date.now() - startTime;
      console.error(`[GridOptimizer] ❌ ${modelType} evaluation failed in ${duration}ms`);
      console.error(`[GridOptimizer] Error details:`, {
        modelType,
        parameters: JSON.stringify(parameters),
        errorMessage: error.message,
        errorStack: error.stack,
        folds: folds.length
      });
      
      return {
        modelType,
        parameters,
        accuracy: 0,
        mape: Infinity,
        rmse: Infinity,
        mae: Infinity,
        success: false,
        error: error.message,
        duration
      };
    }
  }

  // Run grid search optimization
  async runGridSearch(
    data,
    modelTypes = null,
    progressCallback = null,
    frequency = null,
    seasonalPeriod = null,
    metricWeights = null,
    evaluationConfig = {},
    control = {}
  ) {
    // Validate and preprocess data first
    const processedData = this.validateAndPreprocessData(data);

    // Use all available models if none specified
    if (!modelTypes) {
      modelTypes = this.modelFactory.getAvailableModels();
    }

    // Validate model compatibility with the data
    const resolvedEvaluationConfig = {
      horizon: Math.max(1, Number(evaluationConfig.horizon || 3)),
      tuningFolds: Math.max(1, Number(evaluationConfig.tuningFolds || 3)),
      finalFolds: 1,
      maxCandidates: Math.max(1, Number(evaluationConfig.maxCandidates || 500)),
      maxRuntimeMs: Math.max(100, Number(evaluationConfig.maxRuntimeMs || 300000)),
      maxHeapMb: Math.max(64, Number(evaluationConfig.maxHeapMb || 1024)),
      searchStrategy: evaluationConfig.searchStrategy || 'grid',
      randomSeed: Number(evaluationConfig.randomSeed || 42),
      randomCandidates: Math.max(1, Number(evaluationConfig.randomCandidates || 50))
    };
    const startedAt = Date.now();
    const deadline = startedAt + resolvedEvaluationConfig.maxRuntimeMs;
    const checkpoint = async () => {
      if (await control.shouldCancel?.()) {
        throw new OptimizationCancelledError();
      }
      if (Date.now() > deadline) {
        throw new OptimizationBudgetError(
          `Optimization exceeded its ${resolvedEvaluationConfig.maxRuntimeMs}ms runtime budget.`,
          'OPTIMIZATION_TIMEOUT'
        );
      }
      const heapUsedMb = process.memoryUsage().heapUsed / (1024 * 1024);
      if (heapUsedMb > resolvedEvaluationConfig.maxHeapMb) {
        throw new OptimizationBudgetError(
          `Optimization exceeded its ${resolvedEvaluationConfig.maxHeapMb}MB heap budget `
          + `(currently ${heapUsedMb.toFixed(1)}MB).`,
          'OPTIMIZATION_MEMORY_BUDGET_EXCEEDED'
        );
      }
    };
    const demandProfile = classifyDemand(processedData.map(row =>
      Number(typeof row === 'object'
        ? row.Sales ?? row.sales ?? row.value ?? row.amount
        : row)
    ));
    const compatibility = this.validateModelCompatibility(
      processedData,
      modelTypes,
      seasonalPeriod,
      resolvedEvaluationConfig,
      demandProfile
    );
    const validModelTypes = compatibility.validModels;

    if (validModelTypes.length === 0) {
      throw new Error('No models are compatible with the available data');
    }

    // Generate SARIMA parameters dynamically if SARIMA is included
    let sarimaParams = null;
    if (validModelTypes.includes('sarima')) {
      let period = seasonalPeriod;
      if (!period && frequency) {
        period = this.getSeasonalPeriodsFromFrequency(frequency);
      }
      if (!period) period = 12; // fallback
      sarimaParams = this.createSARIMAParameters(period);
      const grids = this.getParameterGrids();
      grids.sarima = sarimaParams;
      this._customGrids = grids; // Store for generateParameterCombinations
    } else {
      this._customGrids = null;
    }

    const results = [];
    let totalCombinations = 0;
    let completedCombinations = 0;
    const searchStrategy = createSearchStrategy(resolvedEvaluationConfig);
    const candidatesByModel = {};

    // Calculate total combinations
    for (const modelType of validModelTypes) {
      const combinations = searchStrategy.select(
        this.generateParameterCombinations(modelType, seasonalPeriod)
      );
      candidatesByModel[modelType] = combinations;
      totalCombinations += combinations.length;
    }
    if (totalCombinations > resolvedEvaluationConfig.maxCandidates) {
      throw new OptimizationBudgetError(
        `Optimization requested ${totalCombinations} candidates, exceeding the `
        + `${resolvedEvaluationConfig.maxCandidates}-candidate budget.`
      );
    }

    const evaluationPlans = {};
    for (const modelType of validModelTypes) {
      const combinations = candidatesByModel[modelType];
      const requirement = this.modelFactory.getModelDataRequirements(seasonalPeriod)[modelType];
      const plan = createEvaluationPlan({
        dataLength: processedData.length,
        minTrainingObservations: Number(requirement?.minObservations || 5),
        ...resolvedEvaluationConfig
      });
      evaluationPlans[modelType] = plan;
      if (combinations.length > 1 && plan.tuning.length === 0) {
        throw new Error(
          `${modelType} needs additional history to tune ${combinations.length} parameter configurations `
          + `without reusing the final evaluation fold.`
        );
      }
      
      for (const parameters of combinations) {
        await checkpoint();
        const result = await this.evaluateModel(
          modelType,
          parameters,
          processedData,
          plan.tuning.length > 0 ? plan.tuning : plan.final,
          seasonalPeriod,
          metricWeights,
          checkpoint,
          control.featureContext || null
        );
        result.evaluationStage = plan.tuning.length > 0 ? 'tuning' : 'final';
        results.push(result);
        
        completedCombinations++;
        
        // Report progress
        if (progressCallback) {
          const progress = {
            completed: completedCombinations,
            total: totalCombinations,
            percentage: Math.round((completedCombinations / totalCombinations) * 100),
            currentModel: modelType,
            currentParameters: parameters,
            latestResult: result
          };
          
          await progressCallback(progress);
        }
      }
    }

    results.sort(
      (a, b) => (b.compositeScore ?? b.accuracy) - (a.compositeScore ?? a.accuracy)
    );

    for (const modelType of validModelTypes) {
      await checkpoint();
      const modelResults = results.filter(result => result.modelType === modelType && result.success);
      if (modelResults.length === 0) continue;
      const tuningWinner = modelResults[0];
      const finalEvaluation = await this.evaluateModel(
        modelType,
        tuningWinner.parameters,
        processedData,
        evaluationPlans[modelType].final,
        seasonalPeriod,
        metricWeights,
        checkpoint,
        control.featureContext || null
      );
      Object.assign(tuningWinner, {
        ...finalEvaluation,
        tuningMetrics: {
          mae: tuningWinner.mae,
          rmse: tuningWinner.rmse,
          wape: tuningWinner.wape,
          mase: tuningWinner.mase,
          rmsse: tuningWinner.rmsse,
          bias: tuningWinner.bias,
          biasPercent: tuningWinner.biasPercent,
          compositeScore: tuningWinner.compositeScore
        },
        evaluationStage: 'final',
        isParameterWinner: true
      });
    }
    results.sort(
      (a, b) => Number(Boolean(b.isParameterWinner)) - Number(Boolean(a.isParameterWinner))
        || (b.compositeScore ?? -Infinity) - (a.compositeScore ?? -Infinity)
    );

    const successfulResults = results.filter(r => r.success);
    console.log(`[GridOptimizer] ✅ Grid search completed: ${successfulResults.length}/${results.length} successful (${((successfulResults.length/results.length)*100).toFixed(1)}%)`);

    return {
      results,
      bestResult: results[0],
      summary: this.generateSummary(results),
      evaluationPlans,
      evaluationConfig: resolvedEvaluationConfig,
      searchStrategy: {
        id: searchStrategy.id,
        seed: searchStrategy.seed || null,
        candidatesEvaluated: totalCombinations
      },
      demandProfile,
      modelCompatibility: compatibility
    };
  }

  // Generate summary statistics
  generateSummary(results) {
    const successfulResults = results.filter(r => r.success);
    
    if (successfulResults.length === 0) {
      return {
        totalModels: results.length,
        successfulModels: 0,
        averageAccuracy: 0,
        bestAccuracy: 0,
        worstAccuracy: 0
      };
    }

    const accuracies = successfulResults.map(r => r.accuracy);
    
    return {
      totalModels: results.length,
      successfulModels: successfulResults.length,
      averageAccuracy: accuracies.reduce((sum, acc) => sum + acc, 0) / accuracies.length,
      bestAccuracy: Math.max(...accuracies),
      worstAccuracy: Math.min(...accuracies),
      accuracyStdDev: this.calculateStandardDeviation(accuracies)
    };
  }

  // Calculate standard deviation
  calculateStandardDeviation(values) {
    const mean = values.reduce((sum, val) => sum + val, 0) / values.length;
    const squaredDiffs = values.map(val => Math.pow(val - mean, 2));
    const variance = squaredDiffs.reduce((sum, val) => sum + val, 0) / values.length;
    return Math.sqrt(variance);
  }

  // Get best model for a specific model type
  getBestModelForType(results, modelType) {
    const modelResults = results.filter(r => r.modelType === modelType && r.success);
    return modelResults.length > 0 ? modelResults[0] : null;
  }

  // Get top N results
  getTopResults(results, n = 5) {
    return results.filter(r => r.success).slice(0, n);
  }
}
