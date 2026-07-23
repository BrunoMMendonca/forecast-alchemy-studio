import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');

const shell = read('src/components/ApplicationShell.tsx');
const mainLayout = read('src/components/MainLayout.tsx');
const navigation = read('src/components/StepNavigation.tsx');
const stage = read('src/components/forecast-workspace/WorkflowStage.tsx');
const stepContent = read('src/components/StepContent.tsx');
const datasets = read('src/components/DatasetLibrary.tsx');
const queue = read('src/components/OptimizationQueue.tsx');
const authShell = read('src/components/AuthenticationShell.tsx');
const authFlow = read('src/components/AuthFlow.tsx');
const register = read('src/pages/RegisterPage.tsx');
const onboarding = read('src/pages/OnboardingPage.tsx');
const landing = read('src/pages/Index.tsx');
const document = read('index.html');
const styles = read('src/index.css');
const packageJson = JSON.parse(read('package.json'));
const releaseGate = read('scripts/run-ci-release.js');

assert.match(shell, /Skip to content/, 'The application shell needs a keyboard skip link.');
assert.match(shell, /DropdownMenu/, 'Account controls must use a compact menu.');
assert.match(mainLayout, /Open optimization queue/, 'Queue access must remain in the command bar.');
assert.match(mainLayout, /<ExceptionCenter[\s\S]*compact/, 'Exceptions must remain visible in compact command-bar form.');
assert.doesNotMatch(mainLayout, /fixed\s+right-\d/, 'Primary workspace controls must not float over content.');
assert.match(mainLayout, /enterprise-workspace/, 'Forecast screens must use the shared fluid workspace.');
assert.match(mainLayout, /data-enterprise-workspace/, 'The fluid workspace needs a stable browser-test landmark.');
assert.doesNotMatch(mainLayout, /max-w-\[1720px\]/, 'The legacy 1720px cap wastes ultrawide display space.');
assert.match(styles, /\.enterprise-workspace[\s\S]*max-width:\s*3000px/, 'The shared workspace must support ultrawide data operations.');

assert.match(navigation, /data-workflow-navigation/, 'The forecast workflow needs a stable navigation landmark.');
assert.match(navigation, /aria-current=\{current \? 'step'/, 'The active workflow stage must be exposed accessibly.');
for (const description of [
  'Choose source data',
  'Resolve data quality',
  'Understand demand',
  'Set forecast design',
  'Evaluate models',
  'Approve exceptions',
  'Lock and export',
]) {
  assert.match(navigation, new RegExp(description), `Missing task-oriented stage description: ${description}`);
}

assert.match(stage, /enterprise-action-bar top-0/, 'The primary next action must render above stage content.');
assert.match(styles, /\.enterprise-action-bar[\s\S]*@apply sticky/,
  'The primary next action must stay visible while long stage content scrolls.');
assert.match(stage, /aria-labelledby/, 'Workflow surfaces need an accessible title relationship.');
assert((stepContent.match(/<WorkflowStage/g) || []).length >= 5,
  'Core workflow stages must use the shared stage template.');

assert.match(datasets, /Search datasets, divisions, or zones/, 'Dataset operations need search.');
assert.match(datasets, /All active/, 'Dataset operations need status filtering.');
assert.match(datasets, /2xl:grid-cols-\[minmax\(260px,1\.1fr\)/, 'Dataset operations must gain dedicated ultrawide columns.');
assert.match(datasets, />Division<[\s\S]*>Sales Zone</, 'Ultrawide dataset rows must expose their organization scope.');
assert.match(datasets, /AlertDialog/, 'Dataset deletion must use an in-product confirmation.');
assert.doesNotMatch(datasets, /window\.(?:confirm|prompt|alert)/,
  'Dataset operations must not use browser-native dialogs.');
assert.match(queue, /Reset the optimization queue\?/, 'Queue reset needs an explanatory confirmation.');
assert.doesNotMatch(queue, /window\.(?:confirm|prompt|alert)/,
  'Queue operations must not use browser-native dialogs.');

for (const source of [authFlow, register, onboarding]) {
  assert.match(source, /AuthenticationShell/, 'All entry flows must use the shared authentication template.');
}
assert.match(authShell, /Planning by exception/, 'The entry experience must communicate the product operating model.');
assert.doesNotMatch(landing, /Acme Corp|Start Free Trial|Watch Demo/,
  'The public experience must not contain unsupported testimonials or placeholder offers.');
assert.match(landing, /Manage the exceptions, not every line/, 'The landing page must explain management by exception.');
assert.match(document, /<title>Forecast Alchemy/, 'The browser title must use the product identity.');
assert.doesNotMatch(document, /Lovable|lovable\.dev/, 'Generated-project placeholder metadata must not ship.');

assert.match(styles, /prefers-reduced-motion:\s*reduce/, 'Reduced-motion preferences must be respected.');
assert.match(styles, /-webkit-font-smoothing/, 'Typography must be optimized for application screens.');

assert(packageJson.scripts['test:enterprise-ui'], 'Missing enterprise UI guardrail package script.');
assert.match(releaseGate, /test:enterprise-ui/, 'The pull-request release gate must enforce enterprise UI guardrails.');

console.log('Enterprise shell, workflow, entry, accessibility, and dialog guardrails passed.');
