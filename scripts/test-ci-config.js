import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowPath = path.join(
  root,
  '.github',
  'workflows',
  'pull-request-release-gate.yml'
);
const workflow = fs.readFileSync(workflowPath, 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

assert.match(workflow, /pull_request\s*:/, 'Workflow must run for pull requests.');
assert.match(workflow, /cancel-in-progress:\s*true/, 'Superseded runs must be cancelled.');
assert.match(workflow, /postgres:\s*16/, 'CI must provide PostgreSQL 16.');
assert.match(workflow, /npm ci/, 'CI must use reproducible dependency installation.');
assert.match(workflow, /npm run init:db/, 'CI must initialize and migrate a fresh database.');
assert.match(workflow, /playwright install --with-deps chromium/, 'Chromium must be reproducible.');
assert.match(workflow, /npm run test:ci-release/, 'The complete release gate must run.');
assert.match(workflow, /actions\/upload-artifact@v4/, 'Failure artifacts must be retained.');
assert.match(workflow, /playwright-report/, 'Playwright reports must be uploaded.');
assert.match(workflow, /test-results/, 'Playwright traces, videos, and screenshots must be uploaded.');

for (const script of [
  'test:production-ledger-release',
  'test:dependency-audit',
  'typecheck',
  'test:setup-csv-discovery',
  'test:legacy-retirement',
  'test:organization-workflow',
  'test:multi-division-import',
  'test:import-full-file',
  'test:product-lifecycle-integration',
  'test:models',
  'test:model-diagnostics',
  'test:external-features',
  'test:artifact-storage',
  'test:bundle-budget',
  'test:optimization',
  'test:optimization-integration',
  'test:optimization-security',
  'test:model-selections',
  'test:forecast-review',
  'test:explore-aggregation',
  'test:exception-center',
  'test:enterprise-ui',
  'test:admin-portal-ui',
  'test:admin-portal',
  'test:optimization-migration',
  'test:override-dialog',
  'test:monitoring',
  'benchmark:large-company',
  'test:e2e',
  'lint',
]) {
  assert.match(
    fs.readFileSync(path.join(root, 'scripts', 'run-ci-release.js'), 'utf8'),
    new RegExp(`['"]${script.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`),
    `CI release runner must include ${script}.`
  );
}
assert(packageJson.scripts['test:ci-release'], 'Missing test:ci-release package script.');
assert(packageJson.scripts['test:ci-config'], 'Missing test:ci-config package script.');

console.log('Pull-request CI workflow contract checks passed.');
