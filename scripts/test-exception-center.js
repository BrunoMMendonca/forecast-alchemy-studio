import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');

const exceptionCenter = read('src/components/ExceptionCenter.tsx');
const mainLayout = read('src/components/MainLayout.tsx');
const packageJson = JSON.parse(read('package.json'));
const releaseGate = read('scripts/run-ci-release.js');

for (const text of [
  'Exception Center',
  'No exceptions need attention',
  'No dataset workspace selected',
  'No forecast cycle selected',
  'has no dataset version',
  'has stale work',
  'optimization job',
  'needs forecast decisions',
  'not finalized',
  'Management by exception',
]) {
  assert.match(exceptionCenter, new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
}

for (const area of [
  'datasets',
  'clean',
  'configure',
  'optimize',
  'review',
  'finalize',
]) {
  assert.match(exceptionCenter, new RegExp(`${area}:`), `Exception Center must understand ${area}.`);
}

assert.match(exceptionCenter, /buildExceptionItems/, 'Exception rules must be centralized and testable.');
assert.match(exceptionCenter, /failedJobs > 0/, 'Failed optimization jobs must be treated as exceptions.');
assert.match(exceptionCenter, /notRunJobs > 0/, 'Not-run optimization jobs must remain visible with explanations.');
assert.match(exceptionCenter, /zone\.status === 'stale'/, 'Stale zone work must be treated as an exception.');
assert.match(exceptionCenter, /!zone\.datasetVersionId/, 'Missing dataset versions must be treated as exceptions.');
assert.match(exceptionCenter, /forecastResultsLength === 0/, 'Review/finalization gaps must be visible.');

assert.match(mainLayout, /<ExceptionCenter/, 'MainLayout must render the Exception Center.');
assert.match(mainLayout, /onNavigateToStep=\{setCurrentStep\}/, 'Exceptions must navigate to the relevant workflow step.');
assert.match(mainLayout, /onOpenQueue=\{\(\) => setIsQueueOpen\(true\)\}/, 'Optimization exceptions must open the queue.');

assert(packageJson.scripts['test:exception-center'], 'Missing test:exception-center package script.');
assert.match(releaseGate, /test:exception-center/, 'Release gate must include test:exception-center.');

console.log('Exception Center management-by-exception checks passed.');
