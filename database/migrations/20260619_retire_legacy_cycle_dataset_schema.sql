ALTER TABLE user_roles
  ADD COLUMN IF NOT EXISTS sales_zone_id INTEGER REFERENCES sales_zones(id) ON DELETE CASCADE;

UPDATE user_roles role
SET sales_zone_id = zone.id
FROM clusters cluster
JOIN sales_zones zone
  ON zone.company_id = cluster.company_id
 AND lower(zone.name) = lower(cluster.name)
WHERE role.cluster_id = cluster.id
  AND role.sales_zone_id IS NULL;

ALTER TABLE user_roles DROP CONSTRAINT IF EXISTS user_roles_role_type_check;
UPDATE user_roles SET role_type = 'sales_zone_admin' WHERE role_type = 'cluster_admin';
ALTER TABLE user_roles
  ADD CONSTRAINT user_roles_role_type_check
  CHECK (role_type IN ('company_admin', 'division_admin', 'sales_zone_admin', 'analyst', 'viewer'));

ALTER TABLE company_admins
  ADD COLUMN IF NOT EXISTS can_manage_sales_zones BOOLEAN DEFAULT TRUE;
UPDATE company_admins
SET can_manage_sales_zones = COALESCE(can_manage_sales_zones, can_manage_clusters, TRUE);

DO $$
DECLARE
  orphan RECORD;
  legacy_division_id INTEGER;
  legacy_zone_id INTEGER;
  legacy_source_id INTEGER;
  legacy_cycle_id INTEGER;
  legacy_cycle_zone_id INTEGER;
BEGIN
  FOR orphan IN
    SELECT dataset.*
    FROM datasets dataset
    WHERE dataset.division_id IS NULL
       OR dataset.sales_zone_id IS NULL
       OR dataset.source_id IS NULL
    ORDER BY dataset.company_id, dataset.id
  LOOP
    INSERT INTO divisions (company_id, name, description, is_active)
    VALUES (
      orphan.company_id,
      'Legacy imports',
      'Automatically created while migrating unscoped historical datasets.',
      TRUE
    )
    ON CONFLICT (company_id, name)
    DO UPDATE SET is_active = TRUE
    RETURNING id INTO legacy_division_id;

    INSERT INTO sales_zones (company_id, name, description, is_active)
    VALUES (
      orphan.company_id,
      'Unassigned legacy data',
      'Historical data imported before sales-zone scoping was required.',
      TRUE
    )
    ON CONFLICT (company_id, name)
    DO UPDATE SET is_active = TRUE
    RETURNING id INTO legacy_zone_id;

    INSERT INTO division_sales_zones (
      company_id, division_id, sales_zone_id, is_active
    ) VALUES (
      orphan.company_id, legacy_division_id, legacy_zone_id, TRUE
    )
    ON CONFLICT (division_id, sales_zone_id)
    DO UPDATE SET is_active = TRUE;

    INSERT INTO dataset_sources (
      company_id, division_id, sales_zone_id, name, description, status
    ) VALUES (
      orphan.company_id,
      legacy_division_id,
      legacy_zone_id,
      'Legacy imports · Unassigned legacy data',
      'Stable source created for historical unscoped dataset versions.',
      CASE WHEN orphan.status = 'deleted' THEN 'deleted' ELSE 'active' END
    )
    ON CONFLICT (company_id, division_id, sales_zone_id)
    DO UPDATE SET updated_at = CURRENT_TIMESTAMP
    RETURNING id INTO legacy_source_id;

    UPDATE datasets
    SET division_id = legacy_division_id,
        sales_zone_id = legacy_zone_id,
        source_id = legacy_source_id
    WHERE id = orphan.id;

    IF EXISTS (
      SELECT 1 FROM optimization_jobs WHERE dataset_id = orphan.id
      UNION ALL
      SELECT 1 FROM forecasts WHERE dataset_id = orphan.id
    ) THEN
      INSERT INTO sop_cycles (
        company_id, division_id, name, description, start_date,
        status, is_current, is_completed, frequency, settings
      ) VALUES (
        orphan.company_id,
        legacy_division_id,
        'Legacy dataset ' || orphan.id,
        'Historical cycle reconstructed during schema migration.',
        COALESCE(orphan.uploaded_at::date, CURRENT_DATE),
        'archived',
        FALSE,
        TRUE,
        'monthly',
        jsonb_build_object('migration', 'legacy-cycle-dataset-retirement')
      )
      ON CONFLICT (company_id, division_id, name)
      DO UPDATE SET updated_at = CURRENT_TIMESTAMP
      RETURNING id INTO legacy_cycle_id;

      INSERT INTO forecast_cycle_zones (
        company_id, sop_cycle_id, sales_zone_id, dataset_source_id,
        dataset_version_id, status, cleaning_snapshot, configuration
      ) VALUES (
        orphan.company_id,
        legacy_cycle_id,
        legacy_zone_id,
        legacy_source_id,
        orphan.id,
        'finalized',
        COALESCE(orphan.metadata -> 'cleaningMetadata', '{}'::jsonb),
        jsonb_build_object('migration', 'legacy-cycle-dataset-retirement')
      )
      ON CONFLICT (sop_cycle_id, sales_zone_id)
      DO UPDATE SET dataset_source_id = EXCLUDED.dataset_source_id,
                    dataset_version_id = EXCLUDED.dataset_version_id,
                    updated_at = CURRENT_TIMESTAMP
      RETURNING id INTO legacy_cycle_zone_id;

      UPDATE optimization_jobs
      SET sop_cycle_id = legacy_cycle_id,
          sales_zone_id = legacy_zone_id,
          cycle_zone_id = legacy_cycle_zone_id
      WHERE dataset_id = orphan.id
        AND (sop_cycle_id IS NULL OR sales_zone_id IS NULL OR cycle_zone_id IS NULL);

      UPDATE forecasts
      SET sop_cycle_id = legacy_cycle_id,
          sales_zone_id = legacy_zone_id,
          cycle_zone_id = legacy_cycle_zone_id
      WHERE dataset_id = orphan.id
        AND (sop_cycle_id IS NULL OR sales_zone_id IS NULL OR cycle_zone_id IS NULL);
    END IF;
  END LOOP;
END
$$;

WITH numbered AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY source_id ORDER BY uploaded_at, id
         ) AS next_version
  FROM datasets
)
UPDATE datasets dataset
SET version_number = numbered.next_version
FROM numbered
WHERE dataset.id = numbered.id
  AND dataset.version_number IS NULL;

UPDATE optimization_jobs job
SET sales_zone_id = zone.sales_zone_id,
    cycle_zone_id = zone.id
FROM forecast_cycle_zones zone
WHERE zone.sop_cycle_id = job.sop_cycle_id
  AND zone.dataset_version_id = job.dataset_id
  AND (job.sales_zone_id IS NULL OR job.cycle_zone_id IS NULL);

UPDATE forecasts forecast
SET sales_zone_id = zone.sales_zone_id,
    cycle_zone_id = zone.id
FROM forecast_cycle_zones zone
WHERE zone.sop_cycle_id = forecast.sop_cycle_id
  AND zone.dataset_version_id = forecast.dataset_id
  AND (forecast.sales_zone_id IS NULL OR forecast.cycle_zone_id IS NULL);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM datasets
    WHERE division_id IS NULL OR sales_zone_id IS NULL
       OR source_id IS NULL OR version_number IS NULL
  ) THEN
    RAISE EXCEPTION 'Dataset migration validation failed: unscoped versions remain.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM sop_cycle_datasets legacy_link
    WHERE NOT EXISTS (
      SELECT 1
      FROM forecast_cycle_zones zone
      WHERE zone.sop_cycle_id = legacy_link.sop_cycle_id
        AND zone.dataset_version_id = legacy_link.dataset_id
    )
  ) THEN
    RAISE EXCEPTION 'Cycle migration validation failed: legacy links are missing cycle-zone inputs.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM optimization_jobs
    WHERE sop_cycle_id IS NULL OR sales_zone_id IS NULL OR cycle_zone_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Job migration validation failed: unscoped jobs remain.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM forecasts
    WHERE sop_cycle_id IS NULL OR sales_zone_id IS NULL OR cycle_zone_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Forecast migration validation failed: unscoped forecasts remain.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM forecast_zone_finalizations finalization
    LEFT JOIN forecast_cycle_zones zone ON zone.id = finalization.cycle_zone_id
    WHERE zone.id IS NULL
       OR finalization.dataset_version_id IS DISTINCT FROM zone.dataset_version_id
  ) THEN
    RAISE EXCEPTION 'Finalization migration validation failed.';
  END IF;
END
$$;

ALTER TABLE user_roles
  DROP CONSTRAINT IF EXISTS user_roles_user_id_company_id_division_id_cluster_id_key;
ALTER TABLE user_roles DROP COLUMN IF EXISTS cluster_id;
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_roles_unique_scope
  ON user_roles (
    user_id,
    company_id,
    COALESCE(division_id, 0),
    COALESCE(sales_zone_id, 0),
    role_type
  );

ALTER TABLE company_admins DROP COLUMN IF EXISTS can_manage_clusters;
ALTER TABLE datasets DROP COLUMN IF EXISTS cluster_id;
ALTER TABLE datasets DROP COLUMN IF EXISTS parent_dataset_id;
ALTER TABLE optimization_jobs DROP COLUMN IF EXISTS cluster_id;
ALTER TABLE models DROP COLUMN IF EXISTS cluster_id;
ALTER TABLE forecasts DROP COLUMN IF EXISTS cluster_id;

DROP TABLE IF EXISTS sop_cycle_datasets;
DROP TABLE IF EXISTS dataset_lineage;
DROP TABLE IF EXISTS sku_cluster_assignments;
DROP TABLE IF EXISTS clusters;
