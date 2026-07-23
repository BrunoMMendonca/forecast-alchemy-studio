import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');

const detection = read('src/components/OutlierDetection.tsx');
const workbench = read('src/components/CleaningWorkbench.tsx');
const chart = read('src/components/OutlierChart.tsx');
const grid = read('src/components/OutlierDataTable.tsx');
const inspector = read('src/components/CleaningInspector.tsx');
const controls = read('src/components/OutlierControls.tsx');
const cleaningHook = read('src/hooks/useCycleZoneCleaning.ts');
const stepContent = read('src/components/StepContent.tsx');
const datasetApi = read('src/backend/api/datasets.js');
const roadmap = read('AI Memory/Development Plans & Roadmap.md');
const packageJson = JSON.parse(read('package.json'));
const releaseGate = read('scripts/run-ci-release.js');
const browserWorkflow = read('e2e/forecast-workflow.spec.ts');

assert.match(detection, /<CleaningWorkbench/, 'The cleaning step must use the shared workbench.');
assert.match(detection, /window\.setTimeout[\s\S]*700/, 'Cleaning edits must be debounced before autosave.');
assert.match(cleaningHook, /saveQueueRef/, 'Cleaning autosaves must be serialized to preserve operation order.');
assert.match(detection, /UndoableDecision/, 'The cleaning workflow must preserve an undo decision.');
assert.doesNotMatch(detection, /<DataCleanModal/, 'Full screen cleaning must reuse the workbench instead of a divergent editor.');
assert.doesNotMatch(detection, /load-cleaning-metadata|save-cleaned-data/, 'The workbench must not use dataset-level cleaning metadata.');
assert.match(detection, /useCycleZoneCleaning/, 'Cleaning must load and save through the cycle-zone API.');

assert.match(workbench, /data-cleaning-timeline/, 'The chart and grid must share one horizontal timeline viewport.');
assert.match(workbench, /<OutlierChart[\s\S]*<OutlierDataTable/, 'The linked chart must remain directly above its period grid.');
assert.match(workbench, /handlePointerDown[\s\S]*handlePointerMove[\s\S]*finishDragging/, 'The shared timeline must support drag-to-pan.');
assert.match(workbench, /suppressChartClickUntilRef/, 'Dragging must not accidentally select a chart point.');
assert.match(workbench, /overflow-x-scroll/, 'The table must retain a visible horizontal scrollbar.');
assert.match(grid, /data-period-date/, 'Exception navigation needs stable period targets within the timeline.');
assert.doesNotMatch(detection, /visiblePeriodData|historyMode/, 'Selecting a period must never rebuild a sliced time horizon.');

assert.match(chart, /type="linear"/, 'Discrete period data must use linear chart segments.');
assert.doesNotMatch(chart, /type="monotone"/, 'Cleaning charts must not visually invent smoothed intermediate values.');
assert.match(chart, /name="Observed"/, 'The chart must distinguish observed history.');
assert.match(chart, /name="Expected"/, 'The chart must distinguish expected history.');
assert.match(chart, /name="Expected tolerance"/, 'The chart must render tolerance bounds.');
assert.match(chart, /name="Suggested"/, 'The chart must distinguish suggested values.');
assert.match(chart, /name="Accepted"/, 'The chart must distinguish accepted values.');

for (const row of ['Period', 'Observed', 'Expected', 'Suggested', 'Accepted', 'Decision']) {
  assert.match(grid, new RegExp(`'${row}'`), `The horizontal grid is missing its ${row} row.`);
}
assert.match(grid, /sticky left-0/, 'Timeline row labels must remain visible during horizontal navigation.');

assert.match(inspector, /Saved automatically/, 'The decision inspector must expose autosave state.');
assert.match(inspector, /Undo last decision/, 'The decision inspector must expose undo.');
assert.match(inspector, /Previous[\s\S]*Next/, 'The inspector must support exception-to-exception navigation.');
assert.doesNotMatch(inspector, />\s*Save\s*</, 'The cleaning inspector must not require a manual Save button.');
for (const action of ['Accept suggestion', 'Keep observed', 'Use custom value', 'Exclude observation from modelling']) {
  assert.match(inspector, new RegExp(action), `The inspector is missing the explicit decision: ${action}`);
}
assert.match(workbench, /handleKeyboardNavigation/, 'The workbench must support keyboard exception navigation.');
assert.match(detection, /AlertDialogTitle>Accept/, 'Batch acceptance must require confirmation.');
assert.match(controls, /Products with unresolved exceptions appear first/, 'Product navigation must default to management by exception.');
assert.match(stepContent, /cleaningWorkflow\.unresolved[\s\S]*disabled=/, 'Approval must remain gated by unresolved exceptions.');
assert.match(datasetApi, /CYCLE_ZONE_CLEANING_REQUIRED/, 'Legacy dataset cleaning writes must be retired.');
assert.doesNotMatch(
  datasetApi.slice(datasetApi.indexOf("router.post('/save-cleaned-data'")),
  /UPDATE datasets/,
  'The retired legacy endpoint must not mutate dataset metadata.',
);

assert.match(roadmap, /Cleaning Intelligence \(Completed\)/, 'The completed analytical cleaning upgrade must remain documented.');
for (const requirement of ['tolerance bounds', 'suggested replacement value', 'trend\/seasonality-aware', 'human-readable reason']) {
  assert.match(roadmap, new RegExp(requirement, 'i'), `Cleaning Intelligence is missing the tracked requirement: ${requirement}`);
}

assert(packageJson.scripts['test:cleaning-workbench'], 'Missing cleaning workbench guardrail package script.');
assert.match(releaseGate, /test:cleaning-workbench/, 'The pull-request release gate must enforce cleaning workbench guardrails.');
assert.match(browserWorkflow, /linked cleaning workbench/, 'The browser workflow must exercise the cleaning workbench.');
assert.match(browserWorkflow, /Saved automatically[\s\S]*Undo last decision/, 'The browser workflow must verify autosave and undo.');

console.log('Cleaning workbench layout, autosave, navigation, chart integrity, and roadmap guardrails passed.');
