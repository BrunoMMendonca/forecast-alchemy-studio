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
const roadmap = read('AI Memory/Development Plans & Roadmap.md');
const packageJson = JSON.parse(read('package.json'));
const releaseGate = read('scripts/run-ci-release.js');
const browserWorkflow = read('e2e/forecast-workflow.spec.ts');

assert.match(detection, /<CleaningWorkbench/, 'The cleaning step must use the shared workbench.');
assert.match(detection, /window\.setTimeout[\s\S]*700/, 'Cleaning edits must be debounced before autosave.');
assert.match(detection, /saveQueueRef/, 'Cleaning autosaves must be serialized to preserve operation order.');
assert.match(detection, /UndoableCleaningChange/, 'The cleaning workflow must preserve an undo value.');
assert.doesNotMatch(detection, /<DataCleanModal/, 'Full screen cleaning must reuse the workbench instead of a divergent editor.');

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
assert.match(chart, /name="Cleaned"/, 'The chart must distinguish cleaned history.');

for (const row of ['Period', 'Observed', 'Cleaned', 'Status']) {
  assert.match(grid, new RegExp(`'${row}'`), `The horizontal grid is missing its ${row} row.`);
}
assert.match(grid, /sticky left-0/, 'Timeline row labels must remain visible during horizontal navigation.');

assert.match(inspector, /Saved automatically/, 'The decision inspector must expose autosave state.');
assert.match(inspector, /Undo last change/, 'The decision inspector must expose undo.');
assert.match(inspector, /Previous[\s\S]*Next/, 'The inspector must support exception-to-exception navigation.');
assert.doesNotMatch(inspector, />\s*Save\s*</, 'The cleaning inspector must not require a manual Save button.');

assert.match(roadmap, /Cleaning Intelligence Stage 2 \(Planned\)/, 'The analytical cleaning upgrade must remain in the roadmap.');
for (const requirement of ['tolerance bounds', 'suggested replacement value', 'trend\/seasonality-aware', 'human-readable reason']) {
  assert.match(roadmap, new RegExp(requirement, 'i'), `Stage 2 is missing the tracked requirement: ${requirement}`);
}

assert(packageJson.scripts['test:cleaning-workbench'], 'Missing cleaning workbench guardrail package script.');
assert.match(releaseGate, /test:cleaning-workbench/, 'The pull-request release gate must enforce cleaning workbench guardrails.');
assert.match(browserWorkflow, /linked cleaning workbench/, 'The browser workflow must exercise the cleaning workbench.');
assert.match(browserWorkflow, /Saved automatically[\s\S]*Undo last change/, 'The browser workflow must verify autosave and undo.');

console.log('Cleaning workbench layout, autosave, navigation, chart integrity, and roadmap guardrails passed.');
