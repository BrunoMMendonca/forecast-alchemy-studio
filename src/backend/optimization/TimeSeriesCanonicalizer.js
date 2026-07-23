import crypto from 'crypto';

const SUPPORTED_FREQUENCIES = new Set([
  'daily',
  'weekly',
  'monthly',
  'quarterly',
  'yearly'
]);

function toUtcDate(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid time-series date: ${String(value)}`);
  }
  return new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate()
  ));
}

function extractValue(row) {
  const value = typeof row === 'object'
    ? row.Sales ?? row.sales ?? row.value ?? row.amount
    : row;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    throw new Error(`Invalid time-series value: ${String(value)}`);
  }
  return numeric;
}

function getAlignment(date, frequency) {
  switch (frequency) {
    case 'weekly':
      return { weekday: date.getUTCDay() };
    case 'monthly':
      return { day: date.getUTCDate() };
    case 'quarterly':
      return { day: date.getUTCDate(), quarterOffset: date.getUTCMonth() % 3 };
    case 'yearly':
      return { month: date.getUTCMonth(), day: date.getUTCDate() };
    default:
      return {};
  }
}

function assertAlignment(date, alignment, frequency) {
  const actual = getAlignment(date, frequency);
  for (const [field, expected] of Object.entries(alignment)) {
    if (actual[field] !== expected) {
      throw new Error(
        `Frequency mismatch: ${date.toISOString().slice(0, 10)} is not aligned `
        + `to the declared ${frequency} series (${field} expected ${expected}, got ${actual[field]}).`
      );
    }
  }
}

function periodKey(date, frequency) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  switch (frequency) {
    case 'daily':
    case 'weekly':
      return date.toISOString().slice(0, 10);
    case 'monthly':
      return `${year}-${String(month + 1).padStart(2, '0')}`;
    case 'quarterly':
      return `${year}-Q${Math.floor(month / 3) + 1}`;
    case 'yearly':
      return String(year);
    default:
      throw new Error(`Unsupported frequency: ${frequency}`);
  }
}

function addPeriod(date, frequency) {
  const next = new Date(date.getTime());
  switch (frequency) {
    case 'daily':
      next.setUTCDate(next.getUTCDate() + 1);
      break;
    case 'weekly':
      next.setUTCDate(next.getUTCDate() + 7);
      break;
    case 'monthly':
      next.setUTCMonth(next.getUTCMonth() + 1);
      break;
    case 'quarterly':
      next.setUTCMonth(next.getUTCMonth() + 3);
      break;
    case 'yearly':
      next.setUTCFullYear(next.getUTCFullYear() + 1);
      break;
  }
  return next;
}

function stableHash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function canonicalizeTimeSeries(rows, {
  frequency,
  duplicatePolicy = 'sum',
  missingPeriodPolicy = 'zero',
  negativeValuePolicy = 'reject',
  maxPeriods = 10000
} = {}) {
  if (!SUPPORTED_FREQUENCIES.has(frequency)) {
    throw new Error(`Unsupported or missing dataset frequency: ${String(frequency)}`);
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Time series cannot be empty.');
  }
  if (duplicatePolicy !== 'sum') {
    throw new Error(`Unsupported duplicate policy: ${duplicatePolicy}`);
  }
  if (missingPeriodPolicy !== 'zero') {
    throw new Error(`Unsupported missing-period policy: ${missingPeriodPolicy}`);
  }
  if (negativeValuePolicy !== 'reject') {
    throw new Error(`Unsupported negative-value policy: ${negativeValuePolicy}`);
  }

  const parsed = rows.map((row, sourceIndex) => ({
    sourceIndex,
    source: row,
    date: toUtcDate(row?.Date ?? row?.date),
    value: extractValue(row)
  })).sort((a, b) => a.date - b.date || a.sourceIndex - b.sourceIndex);
  if (parsed.some(item => item.value < 0)) {
    throw new Error('Negative demand values are not supported by the active canonicalization policy.');
  }

  const alignment = getAlignment(parsed[0].date, frequency);
  parsed.forEach(item => assertAlignment(item.date, alignment, frequency));

  const periods = new Map();
  let duplicateRows = 0;
  for (const item of parsed) {
    const key = periodKey(item.date, frequency);
    const existing = periods.get(key);
    if (existing) {
      existing.value += item.value;
      existing.sourceRows++;
      duplicateRows++;
    } else {
      periods.set(key, {
        date: item.date,
        value: item.value,
        sourceRows: 1,
        source: item.source
      });
    }
  }

  const first = [...periods.values()][0].date;
  const last = [...periods.values()].at(-1).date;
  const canonical = [];
  let cursor = first;
  let missingPeriods = 0;

  while (cursor <= last) {
    if (canonical.length >= maxPeriods) {
      throw new Error(`Canonical series exceeds the ${maxPeriods}-period safety limit.`);
    }
    const key = periodKey(cursor, frequency);
    const existing = periods.get(key);
    if (existing) {
      canonical.push({
        ...existing.source,
        Date: existing.date.toISOString().slice(0, 10),
        Sales: existing.value
      });
    } else {
      missingPeriods++;
      canonical.push({
        ...(parsed[0].source?.['Material Code']
          ? { 'Material Code': parsed[0].source['Material Code'] }
          : {}),
        Date: cursor.toISOString().slice(0, 10),
        Sales: 0,
        _imputed: true
      });
    }
    cursor = addPeriod(cursor, frequency);
  }

  const snapshot = {
    version: 1,
    frequency,
    alignment,
    duplicatePolicy,
    missingPeriodPolicy,
    negativeValuePolicy,
    sourceRows: rows.length,
    canonicalPeriods: canonical.length,
    duplicateRows,
    missingPeriods,
    firstPeriod: canonical[0].Date,
    lastPeriod: canonical.at(-1).Date,
    seriesHash: stableHash(canonical.map(row => [row.Date, row.Sales]))
  };

  return { data: canonical, snapshot };
}

export function applyCleaningSnapshot(rows, cleaningSnapshot) {
  const corrections = cleaningSnapshot?.activeCorrections || {};
  const exclusions = cleaningSnapshot?.exclusions || {};
  return rows.map(row => {
    const sku = String(row['Material Code'] ?? row.sku_code ?? '');
    const date = toUtcDate(row.Date ?? row.date).toISOString().slice(0, 10);
    const exclusion = exclusions?.[sku]?.[date];
    if (exclusion) {
      const replacementValue = Number(exclusion.replacementValue);
      if (!Number.isFinite(replacementValue)) {
        throw new Error(`Cleaning snapshot contains an invalid exclusion replacement for ${sku} on ${date}.`);
      }
      return {
        ...row,
        Date: date,
        Sales: replacementValue,
        note: exclusion.note,
        _excludedObservation: true
      };
    }
    const correction = corrections?.[sku]?.[date];
    if (!correction) return row;
    const correctedValue = Number(correction.correctedValue);
    if (!Number.isFinite(correctedValue)) {
      throw new Error(`Cleaning snapshot contains an invalid correction for ${sku} on ${date}.`);
    }
    return {
      ...row,
      Date: date,
      Sales: correctedValue,
      note: correction.note
    };
  });
}
