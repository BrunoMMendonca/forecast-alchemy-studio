-- Cycle-zone cleaning is operational planning state. Dataset versions remain immutable.

CREATE TABLE IF NOT EXISTS cycle_zone_cleaning_revisions (
    id BIGSERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    cycle_zone_id INTEGER NOT NULL REFERENCES forecast_cycle_zones(id) ON DELETE CASCADE,
    revision_number INTEGER NOT NULL,
    dataset_version_id INTEGER NOT NULL REFERENCES datasets(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'approved', 'superseded')),
    analysis_method TEXT NOT NULL DEFAULT 'pending',
    analysis_version TEXT NOT NULL DEFAULT 'pending',
    analysis_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    analysis_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    series_hash TEXT,
    inherited_from_revision_id BIGINT
        REFERENCES cycle_zone_cleaning_revisions(id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    approved_by INTEGER REFERENCES users(id),
    approved_at TIMESTAMPTZ,
    UNIQUE(cycle_zone_id, revision_number)
);

CREATE TABLE IF NOT EXISTS cycle_zone_cleaning_decisions (
    id BIGSERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    revision_id BIGINT NOT NULL
        REFERENCES cycle_zone_cleaning_revisions(id) ON DELETE CASCADE,
    sku_code TEXT NOT NULL,
    period_date DATE NOT NULL,
    decision TEXT NOT NULL DEFAULT 'unresolved'
        CHECK (decision IN (
            'unresolved', 'accept_suggestion', 'keep_observed', 'custom', 'exclude'
        )),
    is_exception BOOLEAN NOT NULL DEFAULT FALSE,
    review_required BOOLEAN NOT NULL DEFAULT FALSE,
    original_value DOUBLE PRECISION NOT NULL,
    expected_value DOUBLE PRECISION,
    lower_bound DOUBLE PRECISION,
    upper_bound DOUBLE PRECISION,
    score DOUBLE PRECISION,
    confidence DOUBLE PRECISION
        CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
    suggested_value DOUBLE PRECISION,
    accepted_value DOUBLE PRECISION,
    reason_code TEXT,
    explanation TEXT,
    note TEXT,
    method TEXT NOT NULL DEFAULT 'pending',
    method_version TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(revision_id, sku_code, period_date)
);

CREATE TABLE IF NOT EXISTS cycle_zone_cleaning_decision_events (
    id BIGSERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    revision_id BIGINT NOT NULL
        REFERENCES cycle_zone_cleaning_revisions(id) ON DELETE CASCADE,
    decision_id BIGINT
        REFERENCES cycle_zone_cleaning_decisions(id) ON DELETE SET NULL,
    sku_code TEXT NOT NULL,
    period_date DATE NOT NULL,
    event_type TEXT NOT NULL
        CHECK (event_type IN (
            'migrated', 'inherited', 'analyzed', 'decision_changed'
        )),
    previous_value JSONB,
    new_value JSONB NOT NULL,
    changed_by INTEGER REFERENCES users(id),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_cleaning_revisions_zone_latest
ON cycle_zone_cleaning_revisions(cycle_zone_id, revision_number DESC);

CREATE INDEX IF NOT EXISTS idx_cleaning_revisions_company_status
ON cycle_zone_cleaning_revisions(company_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_cleaning_decisions_revision_review
ON cycle_zone_cleaning_decisions(revision_id, review_required, decision);

CREATE INDEX IF NOT EXISTS idx_cleaning_decisions_sku
ON cycle_zone_cleaning_decisions(company_id, sku_code, period_date);

CREATE INDEX IF NOT EXISTS idx_cleaning_decision_events_revision
ON cycle_zone_cleaning_decision_events(revision_id, changed_at DESC);

-- Preserve existing cleaning snapshots as revision 1 without changing dataset metadata.
INSERT INTO cycle_zone_cleaning_revisions (
    company_id,
    cycle_zone_id,
    revision_number,
    dataset_version_id,
    status,
    analysis_method,
    analysis_version,
    analysis_summary,
    series_hash,
    created_by,
    created_at,
    updated_by,
    updated_at,
    approved_by,
    approved_at
)
SELECT
    zone.company_id,
    zone.id,
    GREATEST(zone.cleaning_revision, 1),
    zone.dataset_version_id,
    CASE
        WHEN zone.status IN ('ready', 'optimizing', 'review', 'finalized')
          OR COALESCE(zone.cleaning_snapshot, '{}'::jsonb) ? 'approvedAt'
        THEN 'approved'
        ELSE 'draft'
    END,
    'legacy_dataset_metadata',
    '1',
    jsonb_build_object('migrated', TRUE),
    dataset.dataset_hash,
    actor.id,
    COALESCE(dataset.updated_at, dataset.uploaded_at, CURRENT_TIMESTAMP),
    actor.id,
    COALESCE(dataset.updated_at, dataset.uploaded_at, CURRENT_TIMESTAMP),
    CASE
        WHEN zone.status IN ('ready', 'optimizing', 'review', 'finalized')
          OR COALESCE(zone.cleaning_snapshot, '{}'::jsonb) ? 'approvedAt'
        THEN actor.id
        ELSE NULL
    END,
    CASE
        WHEN zone.status IN ('ready', 'optimizing', 'review', 'finalized')
          OR COALESCE(zone.cleaning_snapshot, '{}'::jsonb) ? 'approvedAt'
        THEN COALESCE(
            NULLIF((zone.cleaning_snapshot ->> 'approvedAt'), '')::timestamptz,
            zone.updated_at
        )
        ELSE NULL
    END
FROM forecast_cycle_zones zone
JOIN companies company ON company.id = zone.company_id
JOIN datasets dataset ON dataset.id = zone.dataset_version_id
LEFT JOIN users actor
  ON actor.id = COALESCE(
       CASE
         WHEN (zone.cleaning_snapshot ->> 'approvedBy') ~ '^\d+$'
         THEN (zone.cleaning_snapshot ->> 'approvedBy')::integer
       END,
       dataset.updated_by,
       dataset.created_by
     )
 AND actor.company_id = zone.company_id
WHERE zone.dataset_version_id IS NOT NULL
ON CONFLICT (cycle_zone_id, revision_number) DO NOTHING;

WITH correction_sources AS (
    SELECT
        revision.id AS revision_id,
        revision.company_id,
        COALESCE(
            NULLIF(zone.cleaning_snapshot -> 'activeCorrections', '{}'::jsonb),
            dataset.metadata -> 'cleaningMetadata' -> 'activeCorrections',
            '{}'::jsonb
        ) AS corrections,
        COALESCE(revision.updated_by, revision.created_by) AS actor_id
    FROM cycle_zone_cleaning_revisions revision
    JOIN forecast_cycle_zones zone ON zone.id = revision.cycle_zone_id
    JOIN datasets dataset ON dataset.id = revision.dataset_version_id
    WHERE revision.analysis_method = 'legacy_dataset_metadata'
),
expanded AS (
    SELECT
        source.revision_id,
        source.company_id,
        sku.key AS sku_code,
        period.key::date AS period_date,
        period.value AS correction,
        source.actor_id
    FROM correction_sources source
    CROSS JOIN LATERAL jsonb_each(source.corrections) sku
    CROSS JOIN LATERAL jsonb_each(sku.value) period
    WHERE period.key ~ '^\d{4}-\d{2}-\d{2}$'
)
INSERT INTO cycle_zone_cleaning_decisions (
    company_id,
    revision_id,
    sku_code,
    period_date,
    decision,
    is_exception,
    review_required,
    original_value,
    suggested_value,
    accepted_value,
    reason_code,
    explanation,
    note,
    method,
    method_version,
    updated_by
)
SELECT
    expanded.company_id,
    expanded.revision_id,
    expanded.sku_code,
    expanded.period_date,
    CASE
        WHEN (expanded.correction ->> 'correctedValue')::double precision
           = (expanded.correction ->> 'originalValue')::double precision
        THEN 'keep_observed'
        ELSE 'custom'
    END,
    TRUE,
    FALSE,
    (expanded.correction ->> 'originalValue')::double precision,
    (expanded.correction ->> 'correctedValue')::double precision,
    (expanded.correction ->> 'correctedValue')::double precision,
    'legacy_correction',
    'Migrated from legacy dataset cleaning metadata.',
    expanded.correction ->> 'note',
    'legacy_dataset_metadata',
    '1',
    expanded.actor_id
FROM expanded
WHERE jsonb_typeof(expanded.correction) = 'object'
  AND (expanded.correction ->> 'originalValue') ~ '^-?[0-9]+(\.[0-9]+)?$'
  AND (expanded.correction ->> 'correctedValue') ~ '^-?[0-9]+(\.[0-9]+)?$'
ON CONFLICT (revision_id, sku_code, period_date) DO NOTHING;

INSERT INTO cycle_zone_cleaning_decision_events (
    company_id,
    revision_id,
    decision_id,
    sku_code,
    period_date,
    event_type,
    new_value,
    changed_by,
    changed_at
)
SELECT
    decision.company_id,
    decision.revision_id,
    decision.id,
    decision.sku_code,
    decision.period_date,
    'migrated',
    to_jsonb(decision),
    decision.updated_by,
    decision.updated_at
FROM cycle_zone_cleaning_decisions decision
JOIN cycle_zone_cleaning_revisions revision ON revision.id = decision.revision_id
WHERE revision.analysis_method = 'legacy_dataset_metadata'
  AND NOT EXISTS (
      SELECT 1
      FROM cycle_zone_cleaning_decision_events event
      WHERE event.decision_id = decision.id
        AND event.event_type = 'migrated'
  );
