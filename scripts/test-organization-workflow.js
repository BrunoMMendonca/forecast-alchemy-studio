import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { pgPool } from '../src/backend/db.js';

const companyName = `Organization Workflow Test ${crypto.randomUUID()}`;

async function main() {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    const company = await client.query(
      `INSERT INTO companies (name) VALUES ($1) RETURNING id`,
      [companyName]
    );
    const companyId = company.rows[0].id;
    const user = await client.query(
      `INSERT INTO users (company_id, username, email, password_hash)
       VALUES ($1, $2, $3, 'test') RETURNING id`,
      [
        companyId,
        `org_test_${companyId}`,
        `org-test-${companyId}@example.com`,
      ]
    );
    const userId = user.rows[0].id;
    const fields = await client.query(
      `INSERT INTO aggregatable_field_defs (
         company_id, field_name, field_type, created_by
       ) VALUES
         ($1, 'Brand', 'aggregatable', $2),
         ($1, 'Color', 'aggregatable', $2)
       RETURNING id, field_name, field_type`,
      [companyId, userId]
    );
    assert.deepEqual(
      fields.rows.map(field => field.field_name).sort(),
      ['Brand', 'Color']
    );
    assert.ok(fields.rows.every(field => field.field_type === 'aggregatable'));
    for (const field of fields.rows) {
      await client.query(
        `INSERT INTO dataset_aggregatable_field_map (
           company_id, field_def_id, dataset_column, created_by
         ) VALUES ($1, $2, $3, $4)`,
        [
          companyId,
          field.id,
          field.field_name === 'Brand' ? 'Brand Name' : 'Product Color',
          userId,
        ]
      );
    }
    const configuredFields = await client.query(
      `SELECT definition.field_name, mapping.dataset_column
       FROM aggregatable_field_defs definition
       JOIN dataset_aggregatable_field_map mapping
         ON mapping.field_def_id = definition.id
       WHERE definition.company_id = $1
       ORDER BY definition.field_name`,
      [companyId]
    );
    assert.deepEqual(configuredFields.rows, [
      { field_name: 'Brand', dataset_column: 'Brand Name' },
      { field_name: 'Color', dataset_column: 'Product Color' },
    ]);
    const divisions = await client.query(
      `INSERT INTO divisions (company_id, name, created_by)
       VALUES ($1, 'Beverages', $2), ($1, 'Foods', $2)
       RETURNING id, name`,
      [companyId, userId]
    );
    const divisionIds = Object.fromEntries(
      divisions.rows.map(row => [row.name, row.id])
    );
    const divisionId = divisionIds.Beverages;
    const zones = await client.query(
      `INSERT INTO sales_zones (company_id, name, created_by)
       VALUES ($1, 'Portugal', $2), ($1, 'Spain', $2)
       RETURNING id, name`,
      [companyId, userId]
    );
    for (const zone of zones.rows) {
      const assignedDivisionIds = zone.name === 'Portugal'
        ? [divisionIds.Beverages, divisionIds.Foods]
        : [divisionIds.Beverages];
      for (const assignedDivisionId of assignedDivisionIds) {
        await client.query(
          `INSERT INTO division_sales_zones (
             company_id, division_id, sales_zone_id, assigned_by
           ) VALUES ($1, $2, $3, $4)`,
          [companyId, assignedDivisionId, zone.id, userId]
        );
      }
      await client.query(
        `INSERT INTO dataset_sources (
           company_id, division_id, sales_zone_id, name, created_by
         ) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [companyId, divisionId, zone.id, `Beverages · ${zone.name}`, userId]
      );
      const source = await client.query(
        `SELECT id FROM dataset_sources
         WHERE company_id = $1 AND division_id = $2 AND sales_zone_id = $3`,
        [companyId, divisionId, zone.id]
      );
      await client.query(
        `INSERT INTO datasets (
           company_id, division_id, sales_zone_id, source_id, version_number,
           name, file_path, created_by
         ) VALUES
           ($1, $2, $3, $4, 1, $5, 'test-v1.csv', $7),
           ($1, $2, $3, $4, 2, $6, 'test-v2.csv', $7)`,
        [
          companyId, divisionId, zone.id, source.rows[0].id,
          `${zone.name} v1`, `${zone.name} v2`, userId
        ]
      );
    }
    const sharedZoneAssignments = await client.query(
      `SELECT COUNT(*)::integer AS count
       FROM division_sales_zones dsz
       JOIN sales_zones sz ON sz.id = dsz.sales_zone_id
       WHERE dsz.company_id = $1 AND sz.name = 'Portugal'`,
      [companyId]
    );
    assert.equal(sharedZoneAssignments.rows[0].count, 2);
    const cycle = await client.query(
      `INSERT INTO sop_cycles (
         company_id, division_id, name, start_date, frequency, created_by
       ) VALUES ($1, $2, 'July 2026', '2026-07-01', 'monthly', $3)
       RETURNING id`,
      [companyId, divisionId, userId]
    );
    const latestVersions = await client.query(
      `SELECT ds.id AS source_id, ds.sales_zone_id, d.id AS version_id
       FROM dataset_sources ds
       JOIN LATERAL (
         SELECT id FROM datasets
         WHERE source_id = ds.id ORDER BY version_number DESC LIMIT 1
       ) d ON TRUE
       WHERE ds.company_id = $1 AND ds.division_id = $2`,
      [companyId, divisionId]
    );
    for (const version of latestVersions.rows) {
      await client.query(
        `INSERT INTO forecast_cycle_zones (
           company_id, sop_cycle_id, sales_zone_id, dataset_source_id,
           dataset_version_id
         ) VALUES ($1, $2, $3, $4, $5)`,
        [companyId, cycle.rows[0].id, version.sales_zone_id, version.source_id, version.version_id]
      );
    }
    const coverage = await client.query(
      `SELECT COUNT(*)::integer AS count
       FROM forecast_cycle_zones WHERE sop_cycle_id = $1`,
      [cycle.rows[0].id]
    );
    assert.equal(coverage.rows[0].count, 2);
    const selectedVersions = await client.query(
      `SELECT MIN(d.version_number)::integer AS minimum_version
       FROM forecast_cycle_zones fcz
       JOIN datasets d ON d.id = fcz.dataset_version_id
       WHERE fcz.sop_cycle_id = $1`,
      [cycle.rows[0].id]
    );
    assert.equal(selectedVersions.rows[0].minimum_version, 2);
    await client.query('ROLLBACK');
    console.log('Organization workflow integration test passed.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pgPool.end();
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
