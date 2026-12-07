CREATE TABLE IF NOT EXISTS external_feature_definitions (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'generic'
        CHECK (role IN ('promotion', 'price', 'holiday', 'stockout', 'generic')),
    data_type TEXT NOT NULL DEFAULT 'number'
        CHECK (data_type IN ('number', 'boolean', 'text')),
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(company_id, name)
);

CREATE TABLE IF NOT EXISTS external_feature_values (
    id BIGSERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    dataset_source_id INTEGER NOT NULL REFERENCES dataset_sources(id) ON DELETE CASCADE,
    feature_definition_id INTEGER NOT NULL REFERENCES external_feature_definitions(id) ON DELETE CASCADE,
    sku_code TEXT NOT NULL,
    feature_date DATE NOT NULL,
    value JSONB NOT NULL,
    available_at TIMESTAMPTZ NOT NULL,
    source_reference TEXT,
    imported_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (
        company_id, dataset_source_id, feature_definition_id,
        sku_code, feature_date, available_at
    )
);

CREATE INDEX IF NOT EXISTS idx_external_feature_values_lookup
    ON external_feature_values (
        company_id, dataset_source_id, sku_code, feature_date, available_at
    );
CREATE INDEX IF NOT EXISTS idx_external_feature_values_availability
    ON external_feature_values (company_id, available_at);
