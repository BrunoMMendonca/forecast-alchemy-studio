import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { pgPool } from '../src/backend/db.js';

const { Client } = pg;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationPath = path.join(
  root,
  'database',
  'migrations',
  '20260619_retire_legacy_cycle_dataset_schema.sql'
);
const migrationSql = fs.readFileSync(migrationPath, 'utf8');
const forbiddenRuntimePatterns = [
  /\bcluster_id\b/,
  /\bsop_cycle_datasets\b/,
  /\bparent_dataset_id\b/,
  /\b(?:FROM|JOIN|INSERT INTO|UPDATE|DELETE FROM)\s+clusters\b/i,
];

const runtimeFiles = [];
const collectRuntimeFiles = directory => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) collectRuntimeFiles(entryPath);
    else if (/\.(js|ts|tsx)$/.test(entry.name)) runtimeFiles.push(entryPath);
  }
};
collectRuntimeFiles(path.join(root, 'src', 'backend'));

for (const file of runtimeFiles) {
  const source = fs.readFileSync(file, 'utf8');
  for (const pattern of forbiddenRuntimePatterns) {
    assert.equal(
      pattern.test(source),
      false,
      `${path.relative(root, file)} still depends on ${pattern}.`
    );
  }
}

const client = await pgPool.connect();
try {
  await client.query('BEGIN');
  const legacySchema = await client.query(
    `SELECT to_regclass('public.clusters') AS clusters`
  );
  if (legacySchema.rows[0].clusters) {
    await client.query(migrationSql);
  }

  const retired = await client.query(
    `SELECT
       to_regclass('public.clusters') AS clusters,
       to_regclass('public.sop_cycle_datasets') AS cycle_datasets,
       to_regclass('public.dataset_lineage') AS lineage,
       to_regclass('public.sku_cluster_assignments') AS sku_clusters`
  );
  assert.deepEqual(retired.rows[0], {
    clusters: null,
    cycle_datasets: null,
    lineage: null,
    sku_clusters: null,
  });

  const legacyColumns = await client.query(
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND column_name IN ('cluster_id', 'parent_dataset_id')`
  );
  assert.equal(legacyColumns.rows.length, 0);

  const validation = await client.query(
    `SELECT
       (SELECT COUNT(*)::integer FROM datasets
        WHERE division_id IS NULL OR sales_zone_id IS NULL
           OR source_id IS NULL OR version_number IS NULL) AS datasets,
       (SELECT COUNT(*)::integer FROM optimization_jobs
        WHERE sop_cycle_id IS NULL OR sales_zone_id IS NULL OR cycle_zone_id IS NULL) AS jobs,
       (SELECT COUNT(*)::integer FROM forecasts
        WHERE sop_cycle_id IS NULL OR sales_zone_id IS NULL OR cycle_zone_id IS NULL) AS forecasts`
  );
  assert.deepEqual(validation.rows[0], { datasets: 0, jobs: 0, forecasts: 0 });

  const roleSchema = await client.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'user_roles'
       AND column_name = 'sales_zone_id'`
  );
  assert.equal(roleSchema.rows.length, 1);

  console.log('Legacy-schema retirement dry run and runtime contract checks passed.');
} finally {
  await client.query('ROLLBACK');
  client.release();
  await pgPool.end();
}

const temporaryDatabase = `forecast_alchemy_schema_${crypto.randomBytes(5).toString('hex')}`;
const connectionForDatabase = database => {
  if (process.env.DATABASE_URL) {
    const url = new URL(process.env.DATABASE_URL);
    url.pathname = `/${database}`;
    return { connectionString: url.toString() };
  }
  return {
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || '',
    database,
  };
};

const admin = new Client(connectionForDatabase('postgres'));
await admin.connect();
try {
  await admin.query(`CREATE DATABASE ${temporaryDatabase}`);
  const fresh = new Client(connectionForDatabase(temporaryDatabase));
  await fresh.connect();
  try {
    await fresh.query(fs.readFileSync(path.join(root, 'database', 'schema.sql'), 'utf8'));
    const migrations = fs.readdirSync(path.join(root, 'database', 'migrations'))
      .filter(file => file.endsWith('.sql'))
      .sort();
    for (const migration of migrations) {
      await fresh.query(
        fs.readFileSync(path.join(root, 'database', 'migrations', migration), 'utf8')
      );
    }
    const freshLegacy = await fresh.query(
      `SELECT
         to_regclass('public.clusters') AS clusters,
         to_regclass('public.sop_cycle_datasets') AS cycle_datasets,
         to_regclass('public.dataset_lineage') AS lineage,
         to_regclass('public.sku_cluster_assignments') AS sku_clusters`
    );
    assert.deepEqual(freshLegacy.rows[0], {
      clusters: null,
      cycle_datasets: null,
      lineage: null,
      sku_clusters: null,
    });
  } finally {
    await fresh.end();
  }
} finally {
  await admin.query(`DROP DATABASE IF EXISTS ${temporaryDatabase} WITH (FORCE)`);
  await admin.end();
}

console.log('Fresh and upgraded schemas converge on the legacy-free model.');
