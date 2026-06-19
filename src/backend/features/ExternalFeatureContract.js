import crypto from 'node:crypto';

const dateKey = value => new Date(value).toISOString().slice(0, 10);

export function buildFeatureSchema(records = []) {
  const fields = new Map();
  for (const record of records) {
    fields.set(record.name, {
      name: record.name,
      role: record.role || 'generic',
      dataType: record.dataType || record.data_type || 'number'
    });
  }
  return {
    version: 1,
    target: 'Sales',
    timestamp: 'Date',
    entity: 'Material Code',
    exogenous: [...fields.values()].sort((a, b) => a.name.localeCompare(b.name))
  };
}

export function selectAvailableFeatureRecords(records = [], forecastOrigin) {
  const cutoff = new Date(forecastOrigin);
  if (Number.isNaN(cutoff.getTime())) throw new Error('A valid forecast origin is required.');
  const selected = new Map();
  for (const record of records) {
    const availableAt = new Date(record.availableAt || record.available_at);
    if (Number.isNaN(availableAt.getTime()) || availableAt > cutoff) continue;
    const key = `${record.skuCode || record.sku_code}|${dateKey(record.featureDate || record.feature_date)}|${record.name}`;
    const existing = selected.get(key);
    if (!existing || new Date(existing.availableAt || existing.available_at) < availableAt) {
      selected.set(key, record);
    }
  }
  return [...selected.values()];
}

export function prepareFeatureContext({
  targetRows = [],
  records = [],
  forecastOrigin,
  skuCode = null
}) {
  const schema = buildFeatureSchema(records);
  const available = selectAvailableFeatureRecords(records, forecastOrigin);
  const byDate = new Map();
  for (const record of available) {
    const recordSku = String(record.skuCode || record.sku_code);
    if (skuCode !== null && recordSku !== String(skuCode)) continue;
    const key = dateKey(record.featureDate || record.feature_date);
    if (!byDate.has(key)) byDate.set(key, {});
    byDate.get(key)[record.name] = record.value;
  }
  const rows = targetRows.map(row => ({
    date: dateKey(row.Date || row.date || forecastOrigin),
    values: Object.fromEntries(schema.exogenous.map(field => [
      field.name,
      byDate.get(dateKey(row.Date || row.date || forecastOrigin))?.[field.name] ?? null
    ]))
  }));
  const hashPayload = available.map(record => ({
    sku: record.skuCode || record.sku_code,
    date: dateKey(record.featureDate || record.feature_date),
    name: record.name,
    value: record.value,
    availableAt: new Date(record.availableAt || record.available_at).toISOString()
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {
    schema,
    rows,
    forecastOrigin: new Date(forecastOrigin).toISOString(),
    availableRecordCount: available.length,
    excludedUnavailableCount: records.length - available.length,
    snapshotHash: crypto.createHash('sha256')
      .update(JSON.stringify(hashPayload))
      .digest('hex')
  };
}
