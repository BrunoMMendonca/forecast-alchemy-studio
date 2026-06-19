export function selectComparableRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      batchId: null,
      comparisonContextHash: null,
      rows: [],
      excludedContextMismatches: 0
    };
  }
  const batchId = rows[0].batch_id || null;
  const batchRows = batchId
    ? rows.filter(row => row.batch_id === batchId)
    : rows.slice(0, 1);
  const comparisonContextHash =
    batchRows[0]?.evaluation_snapshot?.comparisonContextHash || null;
  const comparableRows = comparisonContextHash
    ? batchRows.filter(
        row => row.evaluation_snapshot?.comparisonContextHash === comparisonContextHash
      )
    : batchRows;
  return {
    batchId,
    comparisonContextHash,
    rows: comparableRows,
    excludedContextMismatches: batchRows.length - comparableRows.length
  };
}

export function selectOptimizationWinner(candidates, {
  baselineImprovementThreshold = 0.01
} = {}) {
  const eligible = candidates
    .filter(candidate => Number.isFinite(candidate.compositeScore))
    .sort((a, b) => b.compositeScore - a.compositeScore);
  const bestBaseline = eligible.find(candidate => candidate.isBaseline);
  const bestAlternative = eligible.find(candidate => !candidate.isBaseline);
  if (!bestBaseline) return bestAlternative || null;
  if (!bestAlternative) return bestBaseline;
  const requiredScore = bestBaseline.compositeScore
    * (1 + Math.max(0, Number(baselineImprovementThreshold) || 0));
  return bestAlternative.compositeScore >= requiredScore
    ? bestAlternative
    : bestBaseline;
}
