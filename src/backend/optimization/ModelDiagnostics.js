const finiteOrNull = value => Number.isFinite(Number(value)) ? Number(value) : null;

export function createPersistedModelDiagnostics(results = []) {
  const models = {};
  for (const result of results.filter(item => item?.success && item?.isParameterWinner)) {
    const folds = Array.isArray(result.folds) ? result.folds.map((fold, foldIndex) => {
      const actual = Array.isArray(fold.actual) ? fold.actual.map(Number) : [];
      const predictions = Array.isArray(fold.predictions) ? fold.predictions.map(Number) : [];
      return {
        fold: foldIndex + 1,
        trainingStart: fold.trainingStart,
        trainingEnd: fold.trainingEnd,
        validationStart: fold.validationStart,
        validationEnd: fold.validationEnd,
        actual,
        predictions,
        residuals: actual.map((value, index) => value - predictions[index]),
        featureSnapshot: fold.featureSnapshot || null,
        metrics: fold.metrics || {}
      };
    }) : [];
    const residuals = folds.flatMap(fold => fold.residuals.map((residual, index) => ({
      fold: fold.fold,
      period: index + 1,
      actual: fold.actual[index],
      prediction: fold.predictions[index],
      residual
    })));
    models[result.modelType] = {
      version: 1,
      available: folds.length > 0,
      source: 'canonical_final_backtest',
      modelId: result.modelType,
      metrics: {
        mae: finiteOrNull(result.mae),
        rmse: finiteOrNull(result.rmse),
        wape: finiteOrNull(result.wape),
        mase: finiteOrNull(result.mase),
        rmsse: finiteOrNull(result.rmsse),
        bias: finiteOrNull(result.bias),
        biasPercent: finiteOrNull(result.biasPercent),
        compositeScore: finiteOrNull(result.compositeScore)
      },
      residuals,
      intervalCalibration: result.intervalCalibration || null,
      folds,
      baselineComparison: null,
      unavailableReason: folds.length > 0
        ? null
        : 'This canonical evaluation did not persist final backtest folds.'
    };
  }
  return {
    version: 1,
    generatedFrom: 'canonical_evaluation_snapshot',
    models
  };
}

export function getPersistedModelDiagnostics(snapshot, modelId) {
  const diagnostics = snapshot?.diagnostics?.models?.[modelId];
  if (diagnostics) return diagnostics;
  return {
    version: 1,
    available: false,
    source: 'canonical_evaluation_snapshot',
    modelId,
    unavailableReason: 'Diagnostics are unavailable for this older optimization result.'
  };
}

export function attachBaselineComparisons(modelGroups = []) {
  const candidates = modelGroups.flatMap(model => model.methods.map(method => ({
    model,
    method,
    result: method.bestResult,
    diagnostics: method.bestResult?.diagnostics
  }))).filter(candidate => candidate.result && candidate.diagnostics?.available);
  const baseline = candidates
    .filter(candidate => candidate.model.category === 'Baseline')
    .sort(
      (a, b) => (b.result.compositeScore ?? -Infinity)
        - (a.result.compositeScore ?? -Infinity)
    )[0];

  for (const candidate of candidates) {
    if (!baseline) {
      candidate.diagnostics.baselineComparison = {
        available: false,
        reason: 'No comparable baseline model completed this evaluation batch.'
      };
      continue;
    }
    const modelMetrics = candidate.diagnostics.metrics || {};
    const baselineMetrics = baseline.diagnostics.metrics || {};
    const modelScore = finiteOrNull(candidate.result.compositeScore);
    const baselineScore = finiteOrNull(baseline.result.compositeScore);
    candidate.diagnostics.baselineComparison = {
      available: true,
      isBaseline: candidate === baseline,
      baselineModelId: baseline.model.modelType,
      baselineDisplayName: baseline.model.displayName,
      baselineScore,
      modelScore,
      scoreDelta: modelScore === null || baselineScore === null
        ? null
        : modelScore - baselineScore,
      wapeDelta: modelMetrics.wape === null || baselineMetrics.wape === null
        ? null
        : modelMetrics.wape - baselineMetrics.wape,
      rmseDelta: modelMetrics.rmse === null || baselineMetrics.rmse === null
        ? null
        : modelMetrics.rmse - baselineMetrics.rmse,
      beatsBaseline: modelScore !== null && baselineScore !== null
        ? modelScore > baselineScore
        : null
    };
  }
  return modelGroups;
}
