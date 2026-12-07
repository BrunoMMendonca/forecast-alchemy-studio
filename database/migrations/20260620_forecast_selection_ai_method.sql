ALTER TABLE forecast_model_selections
    DROP CONSTRAINT IF EXISTS forecast_model_selections_selected_method_check;

ALTER TABLE forecast_model_selections
    ADD CONSTRAINT forecast_model_selections_selected_method_check
    CHECK (selected_method IN ('grid', 'ai', 'manual', 'random', 'bayesian'));
