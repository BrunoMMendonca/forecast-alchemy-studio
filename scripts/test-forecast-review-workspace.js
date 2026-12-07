import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');

const acceptance = JSON.parse(read('docs/forecast-review-acceptance.json'));
assert.equal(acceptance.criteria.length, 10, 'The Review acceptance contract must remain explicit.');

const review = read('src/components/forecast-wizard/ReviewTuneStep.tsx');
const finalize = read('src/components/ForecastFinalization.tsx');
const mapping = read('src/hooks/useBestResultsMapping.ts');
const stepContent = read('src/components/StepContent.tsx');
const api = read('src/backend/api/forecasts.js');
const schema = read('database/schema.sql');
const aiMethodMigration = read('database/migrations/20260620_forecast_selection_ai_method.sql');
const releaseGate = read('scripts/run-ci-release.js');

for (const scopeLabel of ['Forecast cycle', 'Division', 'Sales zone', 'Dataset version']) {
  assert.match(review, new RegExp(scopeLabel), `Review must display ${scopeLabel}.`);
}
for (const level of ['Portfolio', 'Attribute group', 'SKU detail']) {
  assert.match(review, new RegExp(level), `Review must support the ${level} level.`);
}
assert.match(review, /Accept all recommendations/);
assert.match(review, /Ranked alternatives/);
assert.match(review, /Choose an alternative model/);
assert.match(review, /Advanced parameter override/);
assert.match(review, /Approve selections and continue/);
assert.match(review, /needsReviewCount === 0/);
assert.match(review, /hasUsableSelection/);
assert.doesNotMatch(mapping, /Auto-copy bestParams to manual|Auto-copied best/);
assert.doesNotMatch(finalize, /Select Best Model|Model Selection & Review/);
assert.match(finalize, /Model decisions are locked in from Review/);
assert.doesNotMatch(stepContent, />\s*Approve forecast\s*</);
assert.match(stepContent, /onApprove=/);
assert.match(api, /'grid', 'ai', 'manual', 'random', 'bayesian'/);
assert.match(schema, /selected_method IN \('grid', 'ai', 'manual', 'random', 'bayesian'\)/);
assert.match(aiMethodMigration, /forecast_model_selections_selected_method_check/);
assert.match(releaseGate, /test:forecast-review/);

console.log('Forecast Review workspace acceptance contract passed.');
