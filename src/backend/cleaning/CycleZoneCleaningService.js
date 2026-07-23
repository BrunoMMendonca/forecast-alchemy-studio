import { appendTenantScopeFilter } from '../auth.js';

export const CLEANING_DECISIONS = new Set([
  'unresolved',
  'accept_suggestion',
  'keep_observed',
  'custom',
  'exclude',
]);

const finiteOrNull = value => {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

const toIsoTimestamp = value => value instanceof Date ? value.toISOString() : value;

const serializeDate = value => {
  if (typeof value === 'string') return value.slice(0, 10);
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return null;
  return [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, '0'),
    String(value.getDate()).padStart(2, '0'),
  ].join('-');
};

const serializeRevision = revision => revision ? ({
  id: Number(revision.id),
  cycleZoneId: Number(revision.cycle_zone_id),
  revisionNumber: Number(revision.revision_number),
  datasetVersionId: Number(revision.dataset_version_id),
  status: revision.status,
  analysisMethod: revision.analysis_method,
  analysisVersion: revision.analysis_version,
  analysisConfig: revision.analysis_config || {},
  analysisSummary: revision.analysis_summary || {},
  seriesHash: revision.series_hash,
  inheritedFromRevisionId: revision.inherited_from_revision_id
    ? Number(revision.inherited_from_revision_id)
    : null,
  createdAt: toIsoTimestamp(revision.created_at),
  updatedAt: toIsoTimestamp(revision.updated_at),
  approvedAt: toIsoTimestamp(revision.approved_at),
  approvedBy: revision.approved_by ? Number(revision.approved_by) : null,
}) : null;

const serializeDecision = decision => ({
  id: Number(decision.id),
  revisionId: Number(decision.revision_id),
  skuCode: decision.sku_code,
  date: serializeDate(decision.period_date),
  decision: decision.decision,
  isException: Boolean(decision.is_exception),
  reviewRequired: Boolean(decision.review_required),
  originalValue: Number(decision.original_value),
  expectedValue: finiteOrNull(decision.expected_value),
  lowerBound: finiteOrNull(decision.lower_bound),
  upperBound: finiteOrNull(decision.upper_bound),
  score: finiteOrNull(decision.score),
  confidence: finiteOrNull(decision.confidence),
  suggestedValue: finiteOrNull(decision.suggested_value),
  acceptedValue: finiteOrNull(decision.accepted_value),
  reasonCode: decision.reason_code,
  explanation: decision.explanation,
  note: decision.note,
  method: decision.method,
  methodVersion: decision.method_version,
  updatedAt: toIsoTimestamp(decision.updated_at),
});

export class CleaningConflictError extends Error {
  constructor(message, code = 'CLEANING_REVISION_CONFLICT') {
    super(message);
    this.name = 'CleaningConflictError';
    this.code = code;
  }
}

export class CleaningValidationError extends Error {
  constructor(message, code = 'INVALID_CLEANING_DECISION') {
    super(message);
    this.name = 'CleaningValidationError';
    this.code = code;
  }
}

export async function loadCycleZoneForCleaning(client, req, cycleId, salesZoneId, {
  forUpdate = false,
} = {}) {
  const params = [cycleId, salesZoneId, req.authz?.companyId || req.user.company_id];
  const scopeFilter = appendTenantScopeFilter(req, params, {
    division: 'cycle.division_id',
    salesZone: 'zone.sales_zone_id',
  });
  const result = await client.query(
    `SELECT
       zone.*,
       cycle.status AS cycle_status,
       cycle.is_completed AS cycle_is_completed,
       cycle.frequency AS cycle_frequency,
       cycle.division_id,
       dataset.dataset_hash
     FROM forecast_cycle_zones zone
     JOIN sop_cycles cycle ON cycle.id = zone.sop_cycle_id
     LEFT JOIN datasets dataset ON dataset.id = zone.dataset_version_id
     WHERE zone.sop_cycle_id = $1
       AND zone.sales_zone_id = $2
       AND zone.company_id = $3
       ${scopeFilter}
     ${forUpdate ? 'FOR UPDATE OF zone' : ''}`,
    params
  );
  return result.rows[0] || null;
}

export async function getLatestCleaningRevision(client, cycleZoneId) {
  const result = await client.query(
    `SELECT *
     FROM cycle_zone_cleaning_revisions
     WHERE cycle_zone_id = $1
     ORDER BY revision_number DESC
     LIMIT 1`,
    [cycleZoneId]
  );
  return result.rows[0] || null;
}

async function copyRevisionDecisions(client, {
  companyId,
  sourceRevisionId,
  targetRevisionId,
  actorId,
  inherited,
}) {
  const inserted = await client.query(
    `INSERT INTO cycle_zone_cleaning_decisions (
       company_id, revision_id, sku_code, period_date, decision,
       is_exception, review_required, original_value, expected_value,
       lower_bound, upper_bound, score, confidence, suggested_value,
       accepted_value, reason_code, explanation, note, method,
       method_version, updated_by
     )
     SELECT
       $1, $2, sku_code, period_date, decision,
       is_exception,
       CASE WHEN $5::boolean THEN is_exception ELSE review_required END,
       original_value, expected_value, lower_bound, upper_bound, score,
       confidence, suggested_value, accepted_value, reason_code,
       explanation, note, method, method_version, $4
     FROM cycle_zone_cleaning_decisions
     WHERE revision_id = $3
     RETURNING *`,
    [companyId, targetRevisionId, sourceRevisionId, actorId, inherited]
  );
  if (inserted.rows.length > 0) {
    await client.query(
      `INSERT INTO cycle_zone_cleaning_decision_events (
         company_id, revision_id, decision_id, sku_code, period_date,
         event_type, new_value, changed_by
       )
       SELECT
         $1, $2, decision.id, decision.sku_code, decision.period_date,
         $3, to_jsonb(decision), $4
       FROM cycle_zone_cleaning_decisions decision
       WHERE decision.revision_id = $2`,
      [
        companyId,
        targetRevisionId,
        inherited ? 'inherited' : 'decision_changed',
        actorId,
      ]
    );
  }
}

export async function inheritApprovedCleaningRevision(client, {
  companyId,
  sourceCycleId,
  salesZoneId,
  targetCycleZoneId,
  datasetVersionId,
  actorId,
}) {
  if (!sourceCycleId || !datasetVersionId) return null;
  const source = await client.query(
    `SELECT revision.*
     FROM cycle_zone_cleaning_revisions revision
     JOIN forecast_cycle_zones zone ON zone.id = revision.cycle_zone_id
     WHERE zone.company_id = $1
       AND zone.sop_cycle_id = $2
       AND zone.sales_zone_id = $3
       AND revision.dataset_version_id = $4
       AND revision.status = 'approved'
     ORDER BY revision.revision_number DESC
     LIMIT 1`,
    [companyId, sourceCycleId, salesZoneId, datasetVersionId]
  );
  if (source.rows.length === 0) return null;

  const inherited = await client.query(
    `INSERT INTO cycle_zone_cleaning_revisions (
       company_id, cycle_zone_id, revision_number, dataset_version_id,
       status, analysis_method, analysis_version, analysis_config,
       analysis_summary, series_hash, inherited_from_revision_id,
       created_by, updated_by
     )
     SELECT
       $1, $2, 1, $3, 'draft', analysis_method, analysis_version,
       analysis_config,
       analysis_summary || jsonb_build_object(
         'inherited', TRUE,
         'inheritedFromCycleId', $4::integer
       ),
       series_hash, id, $5, $5
     FROM cycle_zone_cleaning_revisions
     WHERE id = $6
     ON CONFLICT (cycle_zone_id, revision_number) DO NOTHING
     RETURNING *`,
    [
      companyId,
      targetCycleZoneId,
      datasetVersionId,
      sourceCycleId,
      actorId,
      source.rows[0].id,
    ]
  );
  if (inherited.rows.length === 0) return null;
  await copyRevisionDecisions(client, {
    companyId,
    sourceRevisionId: source.rows[0].id,
    targetRevisionId: inherited.rows[0].id,
    actorId,
    inherited: true,
  });
  return inherited.rows[0];
}

async function createEditableDraft(client, zone, latestRevision, actorId) {
  if (latestRevision?.status === 'draft'
    && Number(latestRevision.dataset_version_id) === Number(zone.dataset_version_id)) {
    return latestRevision;
  }
  const revisionNumber = Number(latestRevision?.revision_number || 0) + 1;
  const sourceRevision = latestRevision
    && Number(latestRevision.dataset_version_id) === Number(zone.dataset_version_id)
    ? latestRevision
    : null;
  const created = await client.query(
    `INSERT INTO cycle_zone_cleaning_revisions (
       company_id, cycle_zone_id, revision_number, dataset_version_id,
       status, analysis_method, analysis_version, analysis_config,
       analysis_summary, series_hash, inherited_from_revision_id,
       created_by, updated_by
     ) VALUES (
       $1, $2, $3, $4, 'draft', $5, $6, $7, $8, $9, $10, $11, $11
     )
     RETURNING *`,
    [
      zone.company_id,
      zone.id,
      revisionNumber,
      zone.dataset_version_id,
      sourceRevision?.analysis_method || 'pending',
      sourceRevision?.analysis_version || 'pending',
      sourceRevision?.analysis_config || {},
      sourceRevision?.analysis_summary || {},
      zone.dataset_hash || sourceRevision?.series_hash || null,
      sourceRevision?.id || null,
      actorId,
    ]
  );
  if (sourceRevision) {
    await copyRevisionDecisions(client, {
      companyId: zone.company_id,
      sourceRevisionId: sourceRevision.id,
      targetRevisionId: created.rows[0].id,
      actorId,
      inherited: false,
    });
  }
  return created.rows[0];
}

export async function loadCleaningState(client, req, cycleId, salesZoneId, {
  skuCode,
} = {}) {
  const zone = await loadCycleZoneForCleaning(client, req, cycleId, salesZoneId);
  if (!zone) return null;
  const revision = await getLatestCleaningRevision(client, zone.id);
  if (!revision) {
    return {
      zone,
      revision: null,
      decisions: [],
      counts: { total: 0, exceptions: 0, unresolved: 0, changed: 0, excluded: 0 },
      skuCounts: [],
      appliedDecisions: [],
    };
  }
  const params = [revision.id];
  let skuFilter = '';
  if (skuCode) {
    params.push(skuCode);
    skuFilter = ` AND sku_code = $${params.length}`;
  }
  const [decisions, counts, skuCounts, appliedDecisions] = await Promise.all([
    client.query(
      `SELECT *
       FROM cycle_zone_cleaning_decisions
       WHERE revision_id = $1
         ${skuFilter}
       ORDER BY sku_code, period_date`,
      params
    ),
    client.query(
      `SELECT
         COUNT(*)::integer AS total,
         COUNT(*) FILTER (WHERE is_exception)::integer AS exceptions,
         COUNT(*) FILTER (
           WHERE is_exception
             AND (decision = 'unresolved' OR review_required)
         )::integer AS unresolved,
         COUNT(*) FILTER (
           WHERE decision IN ('accept_suggestion', 'custom')
             AND accepted_value IS DISTINCT FROM original_value
         )::integer AS changed,
         COUNT(*) FILTER (WHERE decision = 'exclude')::integer AS excluded
       FROM cycle_zone_cleaning_decisions
       WHERE revision_id = $1`,
      [revision.id]
    ),
    client.query(
      `SELECT
         sku_code,
         COUNT(*)::integer AS total,
         COUNT(*) FILTER (WHERE is_exception)::integer AS exceptions,
         COUNT(*) FILTER (
           WHERE is_exception
             AND (decision = 'unresolved' OR review_required)
         )::integer AS unresolved,
         COUNT(*) FILTER (
           WHERE decision IN ('accept_suggestion', 'custom')
             AND accepted_value IS DISTINCT FROM original_value
         )::integer AS changed,
         COUNT(*) FILTER (WHERE decision = 'exclude')::integer AS excluded
       FROM cycle_zone_cleaning_decisions
       WHERE revision_id = $1
       GROUP BY sku_code
       ORDER BY
         COUNT(*) FILTER (
           WHERE is_exception
             AND (decision = 'unresolved' OR review_required)
         ) DESC,
         sku_code`,
      [revision.id]
    ),
    client.query(
      `SELECT *
       FROM cycle_zone_cleaning_decisions
       WHERE revision_id = $1
         AND (
           decision = 'exclude'
           OR (
             decision IN ('accept_suggestion', 'custom')
             AND accepted_value IS DISTINCT FROM original_value
           )
         )
       ORDER BY sku_code, period_date`,
      [revision.id]
    ),
  ]);
  return {
    zone,
    revision: serializeRevision(revision),
    decisions: decisions.rows.map(serializeDecision),
    counts: counts.rows[0],
    skuCounts: skuCounts.rows.map(row => ({
      skuCode: row.sku_code,
      total: Number(row.total),
      exceptions: Number(row.exceptions),
      unresolved: Number(row.unresolved),
      changed: Number(row.changed),
      excluded: Number(row.excluded),
    })),
    appliedDecisions: appliedDecisions.rows.map(serializeDecision),
  };
}

const normalizeDecisionUpdate = (input, existing) => {
  const decision = String(input.decision || '');
  if (!CLEANING_DECISIONS.has(decision)) {
    throw new CleaningValidationError(`Unsupported cleaning decision: ${decision || 'missing'}.`);
  }
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (['keep_observed', 'custom', 'exclude'].includes(decision) && !note) {
    throw new CleaningValidationError(
      'A decision note is required when keeping, customizing, or excluding an exception.',
      'CLEANING_NOTE_REQUIRED'
    );
  }
  let acceptedValue = null;
  if (decision === 'accept_suggestion') {
    acceptedValue = finiteOrNull(existing.suggested_value);
    if (acceptedValue === null) {
      throw new CleaningValidationError('This exception has no valid suggested value.');
    }
  } else if (decision === 'keep_observed') {
    acceptedValue = Number(existing.original_value);
  } else if (decision === 'custom') {
    acceptedValue = finiteOrNull(input.acceptedValue);
    if (acceptedValue === null) {
      throw new CleaningValidationError('A valid custom value is required.');
    }
  }
  return {
    decision,
    acceptedValue,
    note: note || null,
    reviewRequired: decision === 'unresolved',
  };
};

const mergeStaleSkus = async (client, zone, skuCodes) => {
  if (skuCodes.length === 0) return;
  await client.query(
    `UPDATE forecast_cycle_zones
     SET status = CASE
           WHEN status = 'draft' THEN 'draft'
           ELSE 'stale'
         END,
         stale_skus = COALESCE((
           SELECT jsonb_agg(DISTINCT value)
           FROM jsonb_array_elements_text(
             COALESCE(stale_skus, '[]'::jsonb) || $1::jsonb
           ) stale(value)
         ), '[]'::jsonb),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $2`,
    [JSON.stringify(skuCodes), zone.id]
  );
};

export async function updateCleaningDecisions(client, req, cycleId, salesZoneId, payload) {
  const zone = await loadCycleZoneForCleaning(client, req, cycleId, salesZoneId, {
    forUpdate: true,
  });
  if (!zone) return null;
  if (!zone.dataset_version_id) {
    throw new CleaningValidationError('This cycle zone has no dataset version.');
  }
  if (zone.status === 'finalized' || zone.cycle_is_completed) {
    throw new CleaningConflictError(
      'Finalized cycle-zone cleaning is immutable.',
      'FINALIZED_CLEANING_IMMUTABLE'
    );
  }
  if (zone.status === 'excluded') {
    throw new CleaningConflictError(
      'Excluded cycle zones cannot be cleaned.',
      'CYCLE_ZONE_EXCLUDED'
    );
  }
  const updates = Array.isArray(payload.decisions) ? payload.decisions : [];
  if (updates.length === 0 || updates.length > 500) {
    throw new CleaningValidationError('Provide between 1 and 500 cleaning decisions.');
  }

  const latest = await getLatestCleaningRevision(client, zone.id);
  const requestedRevisionId = Number(payload.revisionId);
  if (!latest || !requestedRevisionId || Number(latest.id) !== requestedRevisionId) {
    throw new CleaningConflictError(
      'Cleaning changed in another session. Reload the latest revision before saving.'
    );
  }
  const draft = await createEditableDraft(client, zone, latest, req.user.id);
  const changedSkus = new Set();
  const saved = [];

  for (const input of updates) {
    const skuCode = typeof input.skuCode === 'string' ? input.skuCode.trim() : '';
    const date = typeof input.date === 'string' ? input.date : '';
    if (!skuCode || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new CleaningValidationError('Each decision requires a SKU code and ISO date.');
    }
    const existingResult = await client.query(
      `SELECT *
       FROM cycle_zone_cleaning_decisions
       WHERE revision_id = $1 AND sku_code = $2 AND period_date = $3
       FOR UPDATE`,
      [draft.id, skuCode, date]
    );
    const existing = existingResult.rows[0];
    if (!existing) {
      throw new CleaningValidationError(
        `No analyzed cleaning point exists for ${skuCode} on ${date}.`,
        'CLEANING_POINT_NOT_FOUND'
      );
    }
    if (input.expectedUpdatedAt
      && new Date(input.expectedUpdatedAt).getTime() !== new Date(existing.updated_at).getTime()) {
      throw new CleaningConflictError(
        `The cleaning decision for ${skuCode} on ${date} changed in another session.`
      );
    }
    const normalized = normalizeDecisionUpdate(input, existing);
    const result = await client.query(
      `UPDATE cycle_zone_cleaning_decisions
       SET decision = $1,
           accepted_value = $2,
           note = $3,
           review_required = $4,
           updated_by = $5,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $6
       RETURNING *`,
      [
        normalized.decision,
        normalized.acceptedValue,
        normalized.note,
        normalized.reviewRequired,
        req.user.id,
        existing.id,
      ]
    );
    await client.query(
      `INSERT INTO cycle_zone_cleaning_decision_events (
         company_id, revision_id, decision_id, sku_code, period_date,
         event_type, previous_value, new_value, changed_by
       ) VALUES ($1, $2, $3, $4, $5, 'decision_changed', $6, $7, $8)`,
      [
        zone.company_id,
        draft.id,
        existing.id,
        skuCode,
        date,
        existing,
        result.rows[0],
        req.user.id,
      ]
    );
    changedSkus.add(skuCode);
    saved.push(serializeDecision(result.rows[0]));
  }
  await client.query(
    `UPDATE cycle_zone_cleaning_revisions
     SET updated_by = $1, updated_at = CURRENT_TIMESTAMP
     WHERE id = $2`,
    [req.user.id, draft.id]
  );
  if (latest.status === 'approved' || zone.status !== 'draft') {
    await mergeStaleSkus(client, zone, [...changedSkus]);
  }
  return {
    revision: serializeRevision({
      ...draft,
      updated_by: req.user.id,
      updated_at: new Date(),
    }),
    decisions: saved,
  };
}

export async function createCleaningAnalysisRevision(
  client,
  req,
  cycleId,
  salesZoneId,
  analysis
) {
  const zone = await loadCycleZoneForCleaning(client, req, cycleId, salesZoneId, {
    forUpdate: true,
  });
  if (!zone) return null;
  if (!zone.dataset_version_id) {
    throw new CleaningValidationError('This cycle zone has no dataset version.');
  }
  if (zone.status === 'finalized' || zone.cycle_is_completed) {
    throw new CleaningConflictError(
      'Finalized cycle-zone cleaning is immutable.',
      'FINALIZED_CLEANING_IMMUTABLE'
    );
  }
  if (zone.status === 'excluded') {
    throw new CleaningConflictError(
      'Excluded cycle zones cannot be analyzed.',
      'CYCLE_ZONE_EXCLUDED'
    );
  }
  if (!analysis?.version || !Array.isArray(analysis.series) || analysis.series.length === 0) {
    throw new CleaningValidationError('Cleaning analysis did not return any SKU series.');
  }
  if (Number(analysis.datasetVersionId) !== Number(zone.dataset_version_id)) {
    throw new CleaningConflictError(
      'The selected dataset version changed while cleaning analysis was running.',
      'CLEANING_DATASET_VERSION_CHANGED'
    );
  }

  const latest = await getLatestCleaningRevision(client, zone.id);
  let previousDecisions = new Map();
  if (
    latest
    && Number(latest.dataset_version_id) === Number(zone.dataset_version_id)
  ) {
    const previous = await client.query(
      `SELECT *
       FROM cycle_zone_cleaning_decisions
       WHERE revision_id = $1`,
      [latest.id]
    );
    previousDecisions = new Map(previous.rows.map(row => [
      `${row.sku_code}\u0000${serializeDate(row.period_date)}`,
      row,
    ]));
  }

  const revisionNumber = Number(latest?.revision_number || 0) + 1;
  const created = await client.query(
    `INSERT INTO cycle_zone_cleaning_revisions (
       company_id, cycle_zone_id, revision_number, dataset_version_id,
       status, analysis_method, analysis_version, analysis_config,
       analysis_summary, series_hash, inherited_from_revision_id,
       created_by, updated_by
     ) VALUES (
       $1, $2, $3, $4, 'draft', 'adaptive_robust', $5, $6, $7, $8,
       $9, $10, $10
     )
     RETURNING *`,
    [
      zone.company_id,
      zone.id,
      revisionNumber,
      zone.dataset_version_id,
      analysis.version,
      analysis.config || {},
      analysis.summary || {},
      analysis.analysisHash || null,
      latest?.id || null,
      req.user.id,
    ]
  );
  const revision = created.rows[0];
  const decisionRows = [];
  for (const skuSeries of analysis.series) {
    for (const point of skuSeries.points) {
      const key = `${skuSeries.skuCode}\u0000${point.date}`;
      const previous = previousDecisions.get(key);
      const previousDecision = previous?.decision || null;
      const preserveDecision = previousDecision && previousDecision !== 'unresolved';
      const suggestionChanged = preserveDecision
        && previousDecision === 'accept_suggestion'
        && Number(previous.suggested_value) !== Number(point.suggestedValue);
      decisionRows.push({
        skuCode: skuSeries.skuCode,
        date: point.date,
        decision: preserveDecision
          ? previousDecision
          : point.isException ? 'unresolved' : 'keep_observed',
        isException: point.isException,
        reviewRequired: point.isException
          ? Boolean(previous?.review_required || suggestionChanged || !preserveDecision)
          : Boolean(preserveDecision && previous?.review_required),
        originalValue: point.observedValue,
        expectedValue: point.expectedValue,
        lowerBound: point.lowerBound,
        upperBound: point.upperBound,
        score: point.score,
        confidence: point.confidence,
        suggestedValue: point.suggestedValue,
        acceptedValue: preserveDecision
          ? finiteOrNull(previous.accepted_value)
          : point.isException ? null : point.observedValue,
        reasonCode: point.reasonCode,
        explanation: point.explanation,
        note: preserveDecision ? previous.note : null,
        method: point.method,
        methodVersion: point.methodVersion,
      });
    }
  }

  const columnsPerRow = 21;
  const chunkSize = Math.floor(60000 / columnsPerRow);
  for (let offset = 0; offset < decisionRows.length; offset += chunkSize) {
    const chunk = decisionRows.slice(offset, offset + chunkSize);
    const values = [];
    const placeholders = chunk.map((row, index) => {
      const base = index * columnsPerRow;
      values.push(
        zone.company_id,
        revision.id,
        row.skuCode,
        row.date,
        row.decision,
        row.isException,
        row.reviewRequired,
        row.originalValue,
        row.expectedValue,
        row.lowerBound,
        row.upperBound,
        row.score,
        row.confidence,
        row.suggestedValue,
        row.acceptedValue,
        row.reasonCode,
        row.explanation,
        row.note,
        row.method,
        row.methodVersion,
        req.user.id
      );
      return `(${Array.from(
        { length: columnsPerRow },
        (_, column) => `$${base + column + 1}`
      ).join(', ')})`;
    });
    await client.query(
      `INSERT INTO cycle_zone_cleaning_decisions (
         company_id, revision_id, sku_code, period_date, decision,
         is_exception, review_required, original_value, expected_value,
         lower_bound, upper_bound, score, confidence, suggested_value,
         accepted_value, reason_code, explanation, note, method,
         method_version, updated_by
       ) VALUES ${placeholders.join(', ')}`,
      values
    );
  }

  await client.query(
    `INSERT INTO cycle_zone_cleaning_decision_events (
       company_id, revision_id, decision_id, sku_code, period_date,
       event_type, new_value, changed_by
     )
     SELECT
       decision.company_id, decision.revision_id, decision.id,
       decision.sku_code, decision.period_date, 'analyzed',
       to_jsonb(decision), $2
     FROM cycle_zone_cleaning_decisions decision
     WHERE decision.revision_id = $1
       AND (
         decision.is_exception
         OR decision.decision NOT IN ('keep_observed', 'unresolved')
       )`,
    [revision.id, req.user.id]
  );
  if (latest?.status === 'draft') {
    await client.query(
      `UPDATE cycle_zone_cleaning_revisions
       SET status = 'superseded',
           updated_by = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [req.user.id, latest.id]
    );
  }
  if (zone.status !== 'draft') {
    await mergeStaleSkus(
      client,
      zone,
      analysis.series.map(item => item.skuCode)
    );
  }
  const counts = {
    total: decisionRows.length,
    exceptions: decisionRows.filter(row => row.isException).length,
    unresolved: decisionRows.filter(
      row => row.isException && (row.decision === 'unresolved' || row.reviewRequired)
    ).length,
    changed: decisionRows.filter(
      row => ['accept_suggestion', 'custom'].includes(row.decision)
        && row.acceptedValue !== row.originalValue
    ).length,
    excluded: decisionRows.filter(row => row.decision === 'exclude').length,
  };
  return {
    zone,
    revision: serializeRevision(revision),
    decisions: decisionRows,
    counts,
  };
}

export async function approveCleaningRevision(client, req, cycleId, salesZoneId) {
  const zone = await loadCycleZoneForCleaning(client, req, cycleId, salesZoneId, {
    forUpdate: true,
  });
  if (!zone) return null;
  if (zone.status === 'finalized' || zone.cycle_is_completed) {
    throw new CleaningConflictError(
      'Finalized cycle-zone cleaning is immutable.',
      'FINALIZED_CLEANING_IMMUTABLE'
    );
  }
  const revision = await getLatestCleaningRevision(client, zone.id);
  if (!revision || revision.status !== 'draft') {
    throw new CleaningValidationError(
      'Run cleaning analysis before approving this cycle zone.',
      'CLEANING_DRAFT_REQUIRED'
    );
  }
  if (Number(revision.dataset_version_id) !== Number(zone.dataset_version_id)) {
    throw new CleaningConflictError(
      'The selected dataset version changed. Run cleaning analysis again.',
      'CLEANING_DATASET_VERSION_CHANGED'
    );
  }
  const unresolved = await client.query(
    `SELECT COUNT(*)::integer AS count
     FROM cycle_zone_cleaning_decisions
     WHERE revision_id = $1
       AND is_exception
       AND (decision = 'unresolved' OR review_required)`,
    [revision.id]
  );
  if (Number(unresolved.rows[0].count) > 0) {
    throw new CleaningValidationError(
      `${unresolved.rows[0].count} cleaning exception(s) still require a decision.`,
      'UNRESOLVED_CLEANING_EXCEPTIONS'
    );
  }
  const decisions = await client.query(
    `SELECT *
     FROM cycle_zone_cleaning_decisions
     WHERE revision_id = $1
     ORDER BY sku_code, period_date`,
    [revision.id]
  );
  const activeCorrections = {};
  const exclusions = {};
  const decisionAudit = [];
  for (const row of decisions.rows) {
    const serialized = serializeDecision(row);
    if (row.decision === 'exclude') {
      exclusions[row.sku_code] ||= {};
      exclusions[row.sku_code][serialized.date] = {
        originalValue: Number(row.original_value),
        replacementValue: finiteOrNull(row.suggested_value)
          ?? finiteOrNull(row.expected_value)
          ?? Number(row.original_value),
        note: row.note,
      };
    } else if (
      ['accept_suggestion', 'custom'].includes(row.decision)
      && Number.isFinite(Number(row.accepted_value))
      && Number(row.accepted_value) !== Number(row.original_value)
    ) {
      activeCorrections[row.sku_code] ||= {};
      activeCorrections[row.sku_code][serialized.date] = {
        originalValue: Number(row.original_value),
        correctedValue: Number(row.accepted_value),
        note: row.note || row.explanation || undefined,
      };
    }
    if (row.is_exception || row.decision !== 'keep_observed') {
      decisionAudit.push(serialized);
    }
  }
  const approvedAt = new Date().toISOString();
  const snapshot = {
    version: 2,
    revisionId: Number(revision.id),
    revisionNumber: Number(revision.revision_number),
    datasetVersionId: Number(zone.dataset_version_id),
    analysis: {
      method: revision.analysis_method,
      version: revision.analysis_version,
      config: revision.analysis_config || {},
      summary: revision.analysis_summary || {},
      seriesHash: revision.series_hash,
    },
    activeCorrections,
    exclusions,
    decisions: decisionAudit,
    approvedAt,
    approvedBy: req.user.id,
  };
  await client.query(
    `UPDATE cycle_zone_cleaning_revisions
     SET status = 'superseded'
     WHERE cycle_zone_id = $1
       AND status = 'approved'
       AND id <> $2`,
    [zone.id, revision.id]
  );
  const approved = await client.query(
    `UPDATE cycle_zone_cleaning_revisions
     SET status = 'approved',
         approved_by = $1,
         approved_at = $2,
         updated_by = $1,
         updated_at = $2
     WHERE id = $3
     RETURNING *`,
    [req.user.id, approvedAt, revision.id]
  );
  const updatedZone = await client.query(
    `UPDATE forecast_cycle_zones
     SET cleaning_snapshot = $1,
         cleaning_revision = $2,
         status = 'ready',
         stale_skus = '[]'::jsonb,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $3
     RETURNING *`,
    [
      JSON.stringify(snapshot),
      revision.revision_number,
      zone.id,
    ]
  );
  return {
    revision: serializeRevision(approved.rows[0]),
    zone: updatedZone.rows[0],
    snapshot,
  };
}

export const cleaningApiResponse = state => state ? ({
  cycleZoneId: Number(state.zone.id),
  cycleId: Number(state.zone.sop_cycle_id),
  salesZoneId: Number(state.zone.sales_zone_id),
  datasetVersionId: state.zone.dataset_version_id
    ? Number(state.zone.dataset_version_id)
    : null,
  zoneStatus: state.zone.status,
  revision: state.revision,
  counts: Object.fromEntries(
    Object.entries(state.counts || {}).map(([key, value]) => [key, Number(value)])
  ),
  skuCounts: state.skuCounts || [],
  appliedDecisions: state.appliedDecisions || [],
  decisions: state.decisions,
}) : null;
