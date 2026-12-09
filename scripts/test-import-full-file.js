// The import must be decided by the server from the file itself.
//
// The import screens only ever hold a sample of the file (100 rows, 50
// columns). These checks post what the browser posts, a file larger than that
// sample plus the user's choices for the columns they could see, and assert
// that the whole file is stored, that rows supplied by the client are ignored,
// and that a problem anywhere in the file stops the import instead of being
// stored as zero.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pgPool } from '../src/backend/db.js';

const baseUrl = process.env.API_BASE_URL || 'http://127.0.0.1:3002/api';
const SKUS = 150;
const MONTHS = 60;
const VISIBLE_COLUMNS = 50;
const ATTRIBUTE_HEADERS = ['Division', 'Sales Zone', 'Material Code', 'Description', 'Brand'];
const ATTRIBUTE_ROLES = ['Division', 'Sales Zone', 'Material Code', 'Description', 'Brand'];

const months = Array.from({ length: MONTHS }, (_, index) =>
  new Date(Date.UTC(2021, index, 1)).toISOString().slice(0, 10));
const salesFor = (sku, month) => 100 + sku + ((month * 7) % 23);

const buildCsv = ({ prefix, separator = ',', formatValue = String, headers = months, tamper } = {}) => {
  const lines = [[...ATTRIBUTE_HEADERS, ...headers].join(separator)];
  for (let sku = 1; sku <= SKUS; sku += 1) {
    const values = months.map((_, month) => {
      const value = formatValue(salesFor(sku, month));
      return tamper ? tamper({ sku, month, value }) : value;
    });
    lines.push([
      'Beverages', 'Portugal', `${prefix}-${String(sku).padStart(4, '0')}`,
      `Item ${sku}`, 'Aurora', ...values,
    ].join(separator));
  }
  return `${lines.join('\n')}\n`;
};

// What the wizard knows: roles for the columns it displayed, and a date range
// that runs to the last date column of the file.
const visibleMappings = (headers = months) =>
  [...ATTRIBUTE_HEADERS, ...headers].slice(0, VISIBLE_COLUMNS).map((originalName, index) => ({
    originalName,
    role: index < ATTRIBUTE_ROLES.length ? ATTRIBUTE_ROLES[index] : 'Date',
  }));
const fullDateRange = { start: ATTRIBUTE_HEADERS.length, end: ATTRIBUTE_HEADERS.length + MONTHS - 1 };

let companyId;

try {
  const company = await pgPool.query(
    `INSERT INTO companies (name, setup_completed) VALUES ($1, TRUE) RETURNING id`,
    [`Import Full File ${crypto.randomUUID()}`]
  );
  companyId = company.rows[0].id;
  const user = await pgPool.query(
    `INSERT INTO users (
       company_id, username, email, password_hash, is_active, setup_completed
     ) VALUES ($1, $2, $3, 'test', TRUE, TRUE)
     RETURNING id`,
    [companyId, `import_full_${companyId}`, `import-full-${companyId}@example.com`]
  );
  const userId = user.rows[0].id;
  await pgPool.query(
    `INSERT INTO user_roles (user_id, company_id, role_type, is_active)
     VALUES ($1, $2, 'company_admin', TRUE)`,
    [userId, companyId]
  );
  const division = await pgPool.query(
    `INSERT INTO divisions (company_id, name, is_active, created_by)
     VALUES ($1, 'Beverages', TRUE, $2) RETURNING id`,
    [companyId, userId]
  );
  const zone = await pgPool.query(
    `INSERT INTO sales_zones (company_id, name, is_active, created_by)
     VALUES ($1, 'Portugal', TRUE, $2) RETURNING id`,
    [companyId, userId]
  );
  await pgPool.query(
    `INSERT INTO division_sales_zones (company_id, division_id, sales_zone_id, assigned_by)
     VALUES ($1, $2, $3, $4)`,
    [companyId, division.rows[0].id, zone.rows[0].id, userId]
  );
  await pgPool.query(
    `INSERT INTO company_settings (company_id, key, value, updated_by)
     VALUES ($1, 'organization_structure', $2, $3)`,
    [
      companyId,
      {
        hasMultipleDivisions: false,
        hasMultipleSalesZones: false,
        divisionUploadStyle: 'combined',
        salesZoneUploadStyle: 'combined',
        importLevel: 'company',
        divisionCsvType: 'withDivisionColumn',
      },
      userId,
    ]
  );
  const token = jwt.sign(
    { userId },
    process.env.JWT_SECRET || 'your-secret-key-change-in-production',
    { expiresIn: '10m' }
  );
  await pgPool.query(
    `INSERT INTO user_sessions (user_id, session_token, refresh_token, expires_at)
     VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')`,
    [userId, token, crypto.randomBytes(32).toString('hex')]
  );

  const postImport = async body => {
    const response = await fetch(`${baseUrl}/process-manual-import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const storedFor = async datasetId => (await pgPool.query(
    `SELECT count(DISTINCT sku_code)::int AS skus,
            count(DISTINCT date)::int AS periods,
            count(*)::int AS observations,
            min(date)::text AS first_period,
            max(date)::text AS last_period
     FROM time_series_data WHERE dataset_id = $1`,
    [datasetId]
  )).rows[0];
  const datasetCount = async () => (await pgPool.query(
    'SELECT count(*)::int AS count FROM datasets WHERE company_id = $1',
    [companyId]
  )).rows[0].count;
  const wholeFile = {
    skus: SKUS,
    periods: MONTHS,
    observations: SKUS * MONTHS,
    first_period: months[0],
    last_period: months[MONTHS - 1],
  };

  // 1. The whole file is stored, although the client only describes 50 columns.
  const first = await postImport({
    csvData: buildCsv({ prefix: 'ALL' }),
    separator: ',',
    dateFormat: 'yyyy-mm-dd',
    numberFormat: '1234',
    mappings: visibleMappings(),
    dateRange: fullDateRange,
    fileName: 'whole-file.csv',
  });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.deepEqual(await storedFor(first.body.datasetId), wholeFile);
  assert.equal(first.body.summary.skuCount, SKUS);
  assert.equal(first.body.summary.totalPeriods, MONTHS);
  assert.deepEqual(first.body.summary.dateRange, [months[0], months[MONTHS - 1]]);
  const oneValue = await pgPool.query(
    `SELECT value FROM time_series_data
     WHERE dataset_id = $1 AND sku_code = 'ALL-0140' AND date = $2`,
    [first.body.datasetId, months[57]]
  );
  assert.equal(Number(oneValue.rows[0].value), salesFor(140, 57));

  // 2. Rows sent by the client are not what gets imported.
  const forged = await postImport({
    csvData: buildCsv({ prefix: 'SRV' }),
    separator: ',',
    dateFormat: 'yyyy-mm-dd',
    numberFormat: '1234',
    mappings: visibleMappings(),
    dateRange: fullDateRange,
    headers: [...ATTRIBUTE_HEADERS, months[0]],
    data: [{
      Division: 'Beverages', 'Sales Zone': 'Portugal', 'Material Code': 'FORGED-1',
      Description: 'Not in the file', Brand: 'Aurora', [months[0]]: 999999,
    }],
    fileName: 'forged-rows.csv',
  });
  assert.equal(forged.status, 201, JSON.stringify(forged.body));
  assert.deepEqual(await storedFor(forged.body.datasetId), wholeFile);
  const forgedSku = await pgPool.query(
    `SELECT 1 FROM time_series_data WHERE dataset_id = $1 AND sku_code = 'FORGED-1'`,
    [forged.body.datasetId]
  );
  assert.equal(forgedSku.rowCount, 0, 'A row that is not in the file must not be stored.');

  const datasetsBeforeRejections = await datasetCount();

  const rowsOnly = await postImport({
    headers: [...ATTRIBUTE_HEADERS, months[0]],
    data: [{ 'Material Code': 'FORGED-2', [months[0]]: 1 }],
    mappings: visibleMappings().slice(0, 6),
    dateFormat: 'yyyy-mm-dd',
  });
  assert.equal(rowsOnly.status, 400, JSON.stringify(rowsOnly.body));
  assert.match(rowsOnly.body.error, /file/i);

  // 3. A bad value beyond the sample stops the import and says where it is.
  const badValue = await postImport({
    csvData: buildCsv({
      prefix: 'BAD',
      tamper: ({ sku, month, value }) => (sku === 140 && month === 57 ? 'n/a' : value),
    }),
    separator: ',',
    dateFormat: 'yyyy-mm-dd',
    numberFormat: '1234',
    mappings: visibleMappings(),
    dateRange: fullDateRange,
    fileName: 'bad-value.csv',
  });
  assert.equal(badValue.status, 400, JSON.stringify(badValue.body));
  assert.equal(badValue.body.problemCount, 1);
  assert.deepEqual(
    {
      row: badValue.body.problems[0].row,
      column: badValue.body.problems[0].column,
      value: badValue.body.problems[0].value,
      materialCode: badValue.body.problems[0].materialCode,
    },
    { row: 140, column: months[57], value: 'n/a', materialCode: 'BAD-0140' }
  );
  assert.match(badValue.body.error, /BAD-0140/);

  // 4. A date column beyond the sample whose header is not a date in the chosen format.
  const badHeaders = months.map((month, index) => (index === 58 ? 'Total' : month));
  const badHeader = await postImport({
    csvData: buildCsv({ prefix: 'HDR', headers: badHeaders }),
    separator: ',',
    dateFormat: 'yyyy-mm-dd',
    numberFormat: '1234',
    mappings: visibleMappings(badHeaders),
    columnRoles: [...ATTRIBUTE_ROLES, ...months.map(() => 'Date')],
    dateRange: fullDateRange,
    fileName: 'bad-header.csv',
  });
  assert.equal(badHeader.status, 400, JSON.stringify(badHeader.body));
  assert.equal(badHeader.body.problems[0].column, 'Total');

  // 5. Choices that describe a different file are refused.
  const shifted = visibleMappings();
  shifted[2] = { originalName: 'Some Other Column', role: 'Material Code' };
  const mismatch = await postImport({
    csvData: buildCsv({ prefix: 'MIS' }),
    separator: ',',
    dateFormat: 'yyyy-mm-dd',
    numberFormat: '1234',
    mappings: shifted,
    dateRange: fullDateRange,
    fileName: 'mismatch.csv',
  });
  assert.equal(mismatch.status, 400, JSON.stringify(mismatch.body));
  assert.match(mismatch.body.error, /does not match/i);

  assert.equal(
    await datasetCount(),
    datasetsBeforeRejections,
    'A rejected import must not leave a dataset behind.'
  );

  // 6. Separator and number format are applied by the server to every cell.
  const european = await postImport({
    csvData: buildCsv({
      prefix: 'EUR',
      separator: ';',
      formatValue: value => `${(value * 1000).toLocaleString('de-DE')},50`,
    }),
    separator: ';',
    dateFormat: 'yyyy-mm-dd',
    numberFormat: '1.234,56',
    mappings: visibleMappings(),
    dateRange: fullDateRange,
    fileName: 'european-numbers.csv',
  });
  assert.equal(european.status, 201, JSON.stringify(european.body));
  assert.deepEqual(await storedFor(european.body.datasetId), wholeFile);
  const europeanValue = await pgPool.query(
    `SELECT value FROM time_series_data
     WHERE dataset_id = $1 AND sku_code = 'EUR-0140' AND date = $2`,
    [european.body.datasetId, months[57]]
  );
  assert.equal(Number(europeanValue.rows[0].value), salesFor(140, 57) * 1000 + 0.5);

  // 7. The preview reports how much of the file it is showing.
  const preview = await fetch(`${baseUrl}/generate-preview`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      csvData: buildCsv({ prefix: 'PRE' }),
      separator: ',',
      dateFormat: 'yyyy-mm-dd',
      numberFormat: '1234',
    }),
  });
  const previewBody = await preview.json();
  assert.equal(preview.status, 200, JSON.stringify(previewBody));
  assert.equal(previewBody.previewRows.length, 100);
  assert.equal(previewBody.headers.length, VISIBLE_COLUMNS);
  assert.equal(previewBody.totalRows, SKUS);
  assert.equal(previewBody.totalColumns, ATTRIBUTE_HEADERS.length + MONTHS);

  console.log('Whole-file import, forged-row rejection, and full-file validation checks passed.');
} finally {
  if (companyId) {
    await pgPool.query(`SET session_replication_role = 'replica'`);
    for (const table of ['time_series_data', 'datasets', 'dataset_sources', 'skus']) {
      await pgPool.query(`DELETE FROM ${table} WHERE company_id = $1`, [companyId]);
    }
    await pgPool.query('DELETE FROM companies WHERE id = $1', [companyId]);
    await pgPool.query(`SET session_replication_role = 'origin'`);
  }
  await pgPool.end();
}
