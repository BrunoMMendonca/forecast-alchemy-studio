export function classifyDemand(values) {
  const numeric = values.map(Number);
  if (!numeric.every(Number.isFinite)) {
    throw new Error('Demand classification requires finite values.');
  }
  if (numeric.every(value => value === 0)) {
    return { classification: 'all_zero', adi: null, cvSquared: null };
  }
  if (new Set(numeric).size === 1) {
    return { classification: 'constant', adi: 1, cvSquared: 0 };
  }
  const nonZero = numeric.filter(value => value > 0);
  if (nonZero.length === 0) {
    return { classification: 'non_positive', adi: null, cvSquared: null };
  }
  const adi = numeric.length / nonZero.length;
  const average = nonZero.reduce((sum, value) => sum + value, 0) / nonZero.length;
  const variance = nonZero.reduce(
    (sum, value) => sum + ((value - average) ** 2),
    0
  ) / nonZero.length;
  const cvSquared = average === 0 ? null : variance / (average ** 2);
  let classification;
  if (adi >= 1.32) {
    classification = cvSquared !== null && cvSquared >= 0.49
      ? 'lumpy'
      : 'intermittent';
  } else {
    classification = cvSquared !== null && cvSquared >= 0.49
      ? 'erratic'
      : 'smooth';
  }
  return { classification, adi, cvSquared };
}
