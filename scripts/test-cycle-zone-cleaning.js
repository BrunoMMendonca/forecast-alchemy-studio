import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pgPool } from '../src/backend/db.js';

const baseUrl = process.env.API_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3001}/api`;
const fixtureCompanyIds = [];

const createTenant = async label => {
  const company = await pgPool.query(
    `INSERT INTO companies (name, setup_completed)
     VALUES ($1, TRUE)
     RETURNING id`,
    [`Cleaning ${label} ${crypto.randomUUID()}`]
  );
  const companyId = company.rows[0].id;
  fixtureCompanyIds.push(companyId);
  const user = await pgPool.query(
    `INSERT INTO users (
       company_id, username, email, password_hash, is_active, setup_completed
     ) VALUES ($1, $2, $3, 'test', TRUE, TRUE)
     RETURNING id`,
    [
      companyId,
      `cleaning_${label}_${companyId}`,
      `cleaning-${label}-${companyId}@example.com`,
    ]
  );
  await pgPool.query(
    `INSERT INTO user_roles (user_id, company_id, role_type, is_active)
     VALUES ($1, $2, 'company_admin', TRUE)`,
    [user.rows[0].id, companyId]
  );
  const token = jwt.sign(
    { userId: user.rows[0].id },
    process.env.JWT_SECRET || 'your-secret-key-change-in-production',
    { expiresIn: '10m' }
  );
  await pgPool.query(
    `INSERT INTO user_sessions (
       user_id, session_token, refresh_token, expires_at
     ) VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')`,
    [user.rows[0].id, token, crypto.randomBytes(32).toString('hex')]
  );
  return {
    companyId,
    userId: user.rows[0].id,
    token,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  };
};

try {
  const owner = await createTenant('owner');
  const attacker = await createTenant('attacker');
  const division = await pgPool.query(
    `INSERT INTO divisions (company_id, name, is_active, created_by)
     VALUES ($1, 'Cleaning Division', TRUE, $2)
     RETURNING id`,
    [owner.companyId, owner.userId]
  );
  const zone = await pgPool.query(
    `INSERT INTO sales_zones (company_id, name, is_active, created_by)
     VALUES ($1, 'Cleaning Zone', TRUE, $2)
     RETURNING id`,
    [owner.companyId, owner.userId]
  );
  await pgPool.query(
    `INSERT INTO division_sales_zones (
       company_id, division_id, sales_zone_id, assigned_by
     ) VALUES ($1, $2, $3, $4)`,
    [owner.companyId, division.rows[0].id, zone.rows[0].id, owner.userId]
  );
  const source = await pgPool.query(
    `INSERT INTO dataset_sources (
       company_id, division_id, sales_zone_id, name, status, created_by
     ) VALUES ($1, $2, $3, 'Cleaning Source', 'active', $4)
     RETURNING id`,
    [owner.companyId, division.rows[0].id, zone.rows[0].id, owner.userId]
  );
  const datasetMetadata = {
    immutableFixture: true,
    columns: ['Material Code', 'Date', 'Sales'],
  };
  const dataset = await pgPool.query(
    `INSERT INTO datasets (
       company_id, division_id, sales_zone_id, source_id, version_number,
       name, file_path, dataset_hash, source_type, metadata, status, created_by
     ) VALUES (
       $1, $2, $3, $4, 1, 'Cleaning Dataset', '/fixtures/cleaning.csv',
       $5, 'manual', $6, 'active', $7
     )
     RETURNING id`,
    [
      owner.companyId,
      division.rows[0].id,
      zone.rows[0].id,
      source.rows[0].id,
      crypto.randomUUID().replaceAll('-', ''),
      datasetMetadata,
      owner.userId,
    ]
  );
  const cycle = await pgPool.query(
    `INSERT INTO sop_cycles (
       company_id, division_id, name, start_date, status, frequency, created_by
     ) VALUES ($1, $2, 'Cleaning Source Cycle', '2097-01-01', 'draft', 'monthly', $3)
     RETURNING id`,
    [owner.companyId, division.rows[0].id, owner.userId]
  );
  const cycleZone = await pgPool.query(
    `INSERT INTO forecast_cycle_zones (
       company_id, sop_cycle_id, sales_zone_id, dataset_source_id,
       dataset_version_id, status
     ) VALUES ($1, $2, $3, $4, $5, 'draft')
     RETURNING id`,
    [
      owner.companyId,
      cycle.rows[0].id,
      zone.rows[0].id,
      source.rows[0].id,
      dataset.rows[0].id,
    ]
  );
  const sku = await pgPool.query(
    `INSERT INTO skus (company_id, division_id, sku_code, created_by)
     VALUES ($1, $2, 'SKU-CLEAN', $3)
     RETURNING id`,
    [owner.companyId, division.rows[0].id, owner.userId]
  );
  await pgPool.query(
    `INSERT INTO time_series_data (
       company_id, dataset_id, sku_id, sku_code, date, value
     )
     SELECT
       $1, $2, $3, 'SKU-CLEAN',
       (DATE '2025-01-01' + (period_index || ' months')::interval)::date,
       CASE WHEN period_index = 5 THEN 300 ELSE 60 + (period_index % 3) END
     FROM generate_series(0, 11) period_index`,
    [owner.companyId, dataset.rows[0].id, sku.rows[0].id]
  );
  const cleaningUrl = `${baseUrl}/sop-cycles/${cycle.rows[0].id}/zones/${zone.rows[0].id}/cleaning`;
  const analysisResponse = await fetch(`${cleaningUrl}/analyze`, {
    method: 'POST',
    headers: owner.headers,
    body: JSON.stringify({ threshold: 3.5 }),
  });
  const analysisBody = await analysisResponse.json();
  assert.equal(analysisResponse.status, 201, JSON.stringify(analysisBody));
  assert.equal(analysisBody.cleaning.revision.analysisMethod, 'adaptive_robust');
  assert.equal(analysisBody.cleaning.datasetVersionId, dataset.rows[0].id);
  assert(analysisBody.cleaning.counts.exceptions >= 1);
  const analyzedException = analysisBody.cleaning.decisions.find(
    decision => decision.isException
  );
  assert.equal(analyzedException.decision, 'unresolved');
  assert.equal(analyzedException.acceptedValue, null);
  assert.equal(analyzedException.reviewRequired, true);
  for (const field of [
    'expectedValue',
    'lowerBound',
    'upperBound',
    'score',
    'confidence',
    'suggestedValue',
    'reasonCode',
    'explanation',
    'method',
    'methodVersion',
  ]) {
    assert.notEqual(analyzedException[field], undefined, `Analysis API is missing ${field}.`);
  }
  await pgPool.query(
    'DELETE FROM cycle_zone_cleaning_revisions WHERE cycle_zone_id = $1',
    [cycleZone.rows[0].id]
  );
  const revision = await pgPool.query(
    `INSERT INTO cycle_zone_cleaning_revisions (
       company_id, cycle_zone_id, revision_number, dataset_version_id,
       status, analysis_method, analysis_version, series_hash,
       created_by, updated_by
     ) VALUES ($1, $2, 1, $3, 'draft', 'fixture', '1', $4, $5, $5)
     RETURNING *`,
    [
      owner.companyId,
      cycleZone.rows[0].id,
      dataset.rows[0].id,
      crypto.randomUUID().replaceAll('-', ''),
      owner.userId,
    ]
  );
  await pgPool.query(
    `INSERT INTO cycle_zone_cleaning_decisions (
       company_id, revision_id, sku_code, period_date, decision,
       is_exception, review_required, original_value, expected_value,
       lower_bound, upper_bound, score, confidence, suggested_value,
       accepted_value, reason_code, explanation, method, method_version,
       updated_by
     ) VALUES
       ($1, $2, 'SKU-CLEAN', '2025-07-01', 'unresolved', TRUE, TRUE,
        100, 60, 45, 75, 5.1, 0.97, 60, NULL, 'outside_expected_range',
        'Observed demand is above the expected range.', 'fixture', '1', $3),
       ($1, $2, 'SKU-CLEAN', '2025-08-01', 'keep_observed', FALSE, FALSE,
        65, 65, 50, 80, 0, 0.1, 65, 65, 'within_expected_range',
        'Observed demand is within the expected range.', 'fixture', '1', $3)`,
    [owner.companyId, revision.rows[0].id, owner.userId]
  );

  const loadResponse = await fetch(cleaningUrl, { headers: owner.headers });
  const loaded = await loadResponse.json();
  assert.equal(loadResponse.status, 200, JSON.stringify(loaded));
  assert.equal(loaded.cleaning.counts.unresolved, 1);
  assert.equal(loaded.cleaning.revision.status, 'draft');
  assert.equal(
    loaded.cleaning.decisions.find(decision => decision.isException).date,
    '2025-07-01',
    'Calendar dates must not shift backward when the server is in daylight-saving time.'
  );
  assert.equal(loaded.cleaning.skuCounts[0].skuCode, 'SKU-CLEAN');
  assert.equal(loaded.cleaning.skuCounts[0].unresolved, 1);

  const retiredDatasetWrite = await fetch(`${baseUrl}/save-cleaned-data`, {
    method: 'POST',
    headers: owner.headers,
    body: JSON.stringify({
      datasetId: dataset.rows[0].id,
      cleaningMetadata: { version: 1, operations: [], activeCorrections: {} },
    }),
  });
  assert.equal(retiredDatasetWrite.status, 410);
  assert.equal(
    (await retiredDatasetWrite.json()).code,
    'CYCLE_ZONE_CLEANING_REQUIRED'
  );

  const crossTenant = await fetch(cleaningUrl, { headers: attacker.headers });
  assert.equal(crossTenant.status, 404);

  const blockedApproval = await fetch(
    `${baseUrl}/sop-cycles/${cycle.rows[0].id}/zones/${zone.rows[0].id}/approve-cleaning`,
    { method: 'POST', headers: owner.headers, body: '{}' }
  );
  assert.equal(blockedApproval.status, 400);
  assert.equal((await blockedApproval.json()).code, 'UNRESOLVED_CLEANING_EXCEPTIONS');

  const decisionResponse = await fetch(`${cleaningUrl}/decisions`, {
    method: 'PATCH',
    headers: owner.headers,
    body: JSON.stringify({
      revisionId: revision.rows[0].id,
      decisions: [{
        skuCode: 'SKU-CLEAN',
        date: '2025-07-01',
        decision: 'accept_suggestion',
      }],
    }),
  });
  const decisionBody = await decisionResponse.json();
  assert.equal(decisionResponse.status, 200, JSON.stringify(decisionBody));
  assert.equal(decisionBody.decisions[0].acceptedValue, 60);
  const appliedResponse = await fetch(cleaningUrl, { headers: owner.headers });
  const appliedBody = await appliedResponse.json();
  assert.equal(appliedBody.cleaning.appliedDecisions.length, 1);
  assert.equal(appliedBody.cleaning.appliedDecisions[0].skuCode, 'SKU-CLEAN');

  const metadataBeforeApproval = await pgPool.query(
    'SELECT metadata FROM datasets WHERE id = $1',
    [dataset.rows[0].id]
  );
  const approvalResponse = await fetch(
    `${baseUrl}/sop-cycles/${cycle.rows[0].id}/zones/${zone.rows[0].id}/approve-cleaning`,
    { method: 'POST', headers: owner.headers, body: '{}' }
  );
  const approvalBody = await approvalResponse.json();
  assert.equal(approvalResponse.status, 200, JSON.stringify(approvalBody));
  assert.equal(approvalBody.snapshot.version, 2);
  assert.equal(
    approvalBody.snapshot.activeCorrections['SKU-CLEAN']['2025-07-01'].correctedValue,
    60
  );

  const editApproved = await fetch(`${cleaningUrl}/decisions`, {
    method: 'PATCH',
    headers: owner.headers,
    body: JSON.stringify({
      revisionId: revision.rows[0].id,
      decisions: [{
        skuCode: 'SKU-CLEAN',
        date: '2025-07-01',
        decision: 'custom',
        acceptedValue: 58,
        note: 'Planner confirmed the corrected shipment quantity.',
      }],
    }),
  });
  const editBody = await editApproved.json();
  assert.equal(editApproved.status, 200, JSON.stringify(editBody));
  assert.equal(editBody.revision.revisionNumber, 2);
  const staleZone = await pgPool.query(
    'SELECT status, stale_skus FROM forecast_cycle_zones WHERE id = $1',
    [cycleZone.rows[0].id]
  );
  assert.equal(staleZone.rows[0].status, 'stale');
  assert.deepEqual(staleZone.rows[0].stale_skus, ['SKU-CLEAN']);

  const staleRevisionWrite = await fetch(`${cleaningUrl}/decisions`, {
    method: 'PATCH',
    headers: owner.headers,
    body: JSON.stringify({
      revisionId: revision.rows[0].id,
      decisions: [{
        skuCode: 'SKU-CLEAN',
        date: '2025-07-01',
        decision: 'accept_suggestion',
      }],
    }),
  });
  assert.equal(staleRevisionWrite.status, 409);

  const inheritedCycleResponse = await fetch(`${baseUrl}/sop-cycles`, {
    method: 'POST',
    headers: owner.headers,
    body: JSON.stringify({
      name: `Cleaning inheritance ${crypto.randomUUID()}`,
      startDate: '2098-01-01',
      frequency: 'monthly',
      divisionId: division.rows[0].id,
      inheritFromCycleId: cycle.rows[0].id,
    }),
  });
  const inheritedCycle = await inheritedCycleResponse.json();
  assert.equal(inheritedCycleResponse.status, 201, JSON.stringify(inheritedCycle));
  const inheritedZone = inheritedCycle.cycle.zones.find(
    item => Number(item.sales_zone_id) === Number(zone.rows[0].id)
  );
  const inheritedRevision = await pgPool.query(
    `SELECT revision.*, decision.review_required
     FROM cycle_zone_cleaning_revisions revision
     JOIN cycle_zone_cleaning_decisions decision
       ON decision.revision_id = revision.id
      AND decision.sku_code = 'SKU-CLEAN'
      AND decision.period_date = '2025-07-01'
     WHERE revision.cycle_zone_id = $1`,
    [inheritedZone.id]
  );
  assert.equal(inheritedRevision.rows.length, 1);
  assert.equal(inheritedRevision.rows[0].status, 'draft');
  assert.equal(inheritedRevision.rows[0].dataset_version_id, dataset.rows[0].id);
  assert.equal(inheritedRevision.rows[0].review_required, true);
  assert(inheritedRevision.rows[0].inherited_from_revision_id);

  await pgPool.query(
    `UPDATE forecast_cycle_zones SET status = 'finalized' WHERE id = $1`,
    [cycleZone.rows[0].id]
  );
  const finalizedWrite = await fetch(`${cleaningUrl}/decisions`, {
    method: 'PATCH',
    headers: owner.headers,
    body: JSON.stringify({
      revisionId: editBody.revision.id,
      decisions: [{
        skuCode: 'SKU-CLEAN',
        date: '2025-07-01',
        decision: 'custom',
        acceptedValue: 57,
        note: 'This must be rejected after finalization.',
      }],
    }),
  });
  assert.equal(finalizedWrite.status, 409);
  assert.equal((await finalizedWrite.json()).code, 'FINALIZED_CLEANING_IMMUTABLE');

  const metadataAfter = await pgPool.query(
    'SELECT metadata FROM datasets WHERE id = $1',
    [dataset.rows[0].id]
  );
  assert.deepEqual(metadataAfter.rows[0].metadata, metadataBeforeApproval.rows[0].metadata);

  const events = await pgPool.query(
    `SELECT event_type, changed_by
     FROM cycle_zone_cleaning_decision_events
     WHERE company_id = $1
     ORDER BY id`,
    [owner.companyId]
  );
  assert(events.rows.some(row => row.event_type === 'decision_changed'));
  assert(events.rows.some(row => row.event_type === 'inherited'));
  assert(events.rows.every(row => Number(row.changed_by) === owner.userId));

  console.log(
    'Cycle-zone cleaning persistence, tenancy, inheritance, audit, staleness, and immutability checks passed.'
  );
} finally {
  for (const companyId of fixtureCompanyIds.reverse()) {
    await pgPool.query(
      'DELETE FROM sop_cycle_extensions WHERE company_id = $1',
      [companyId]
    );
    await pgPool.query(
      'DELETE FROM forecast_cycle_zones WHERE company_id = $1',
      [companyId]
    );
    await pgPool.query('DELETE FROM sop_cycles WHERE company_id = $1', [companyId]);
    await pgPool.query('DELETE FROM datasets WHERE company_id = $1', [companyId]);
    await pgPool.query('DELETE FROM dataset_sources WHERE company_id = $1', [companyId]);
    await pgPool.query('DELETE FROM division_sales_zones WHERE company_id = $1', [companyId]);
    await pgPool.query(
      `DELETE FROM user_sessions
       WHERE user_id IN (SELECT id FROM users WHERE company_id = $1)`,
      [companyId]
    );
    await pgPool.query('DELETE FROM user_roles WHERE company_id = $1', [companyId]);
    await pgPool.query('DELETE FROM skus WHERE company_id = $1', [companyId]);
    await pgPool.query('DELETE FROM audit_logs WHERE company_id = $1', [companyId]);
    await pgPool.query('DELETE FROM users WHERE company_id = $1', [companyId]);
    await pgPool.query('DELETE FROM sales_zones WHERE company_id = $1', [companyId]);
    await pgPool.query('DELETE FROM divisions WHERE company_id = $1', [companyId]);
    const cleanup = await pgPool.connect();
    try {
      await cleanup.query('BEGIN');
      await cleanup.query(`SET LOCAL session_replication_role = 'replica'`);
      await cleanup.query('DELETE FROM companies WHERE id = $1', [companyId]);
      await cleanup.query('COMMIT');
    } catch (error) {
      await cleanup.query('ROLLBACK');
      throw error;
    } finally {
      cleanup.release();
    }
  }
  await pgPool.end();
}
