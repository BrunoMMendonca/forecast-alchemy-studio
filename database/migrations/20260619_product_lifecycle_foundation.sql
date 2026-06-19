ALTER TABLE sku_aggregatable_value_history
  ADD COLUMN IF NOT EXISTS previous_value TEXT,
  ADD COLUMN IF NOT EXISTS canonical_phase TEXT,
  ADD COLUMN IF NOT EXISTS source_dataset_id INTEGER REFERENCES datasets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS change_type TEXT NOT NULL DEFAULT 'changed';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sku_attribute_history_canonical_phase_check'
  ) THEN
    ALTER TABLE sku_aggregatable_value_history
      ADD CONSTRAINT sku_attribute_history_canonical_phase_check
      CHECK (
        canonical_phase IS NULL
        OR canonical_phase IN ('launch', 'stable', 'end-of-life')
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sku_attribute_history_change_type_check'
  ) THEN
    ALTER TABLE sku_aggregatable_value_history
      ADD CONSTRAINT sku_attribute_history_change_type_check
      CHECK (change_type IN ('created', 'changed', 'corrected'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_sku_attribute_history_lookup
ON sku_aggregatable_value_history(company_id, sku_id, field_def_id, changed_at DESC);

CREATE INDEX IF NOT EXISTS idx_sku_attribute_history_dataset
ON sku_aggregatable_value_history(source_dataset_id);

-- Consolidate the two historical names into the canonical specialized field.
UPDATE aggregatable_field_defs
SET field_name = 'Lifecycle Phase',
    field_type = 'lifecycle'
WHERE lower(field_name) = 'product lifecycle'
  AND NOT EXISTS (
    SELECT 1
    FROM aggregatable_field_defs existing
    WHERE existing.company_id = aggregatable_field_defs.company_id
      AND lower(existing.field_name) = 'lifecycle phase'
  );

UPDATE aggregatable_field_defs
SET field_type = 'lifecycle'
WHERE lower(field_name) = 'lifecycle phase';
