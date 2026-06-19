import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const manifestPath = path.join(root, 'dist', '.vite', 'manifest.json');
assert(fs.existsSync(manifestPath), 'Run the production build before checking its budget.');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const entry = Object.values(manifest).find(item => item.isEntry);
assert(entry?.isEntry, 'Vite manifest is missing the application entry.');

const files = new Set();
const visit = item => {
  if (!item || files.has(item.file)) return;
  files.add(item.file);
  for (const imported of item.imports || []) visit(manifest[imported]);
};
visit(entry);
const initialBytes = [...files].reduce(
  (sum, file) => sum + fs.statSync(path.join(root, 'dist', file)).size,
  0
);
const budgetBytes = Number(process.env.INITIAL_JS_BUDGET_BYTES || 850_000);
assert(
  initialBytes <= budgetBytes,
  `Initial JavaScript is ${initialBytes} bytes, exceeding ${budgetBytes}. Files: ${[...files].join(', ')}`
);

const dynamicEntries = Object.entries(manifest)
  .filter(([, item]) => item.isDynamicEntry)
  .map(([source, item]) => ({ source, file: item.file }));
assert(dynamicEntries.some(item => item.source.endsWith('/pages/ForecastPage.tsx')));
assert(dynamicEntries.some(item => item.source.endsWith('/SetupWizard/SetupWizard.tsx')));
assert(!files.has(dynamicEntries.find(item => item.source.endsWith('/pages/ForecastPage.tsx')).file));
assert(!files.has(dynamicEntries.find(item => item.source.endsWith('/SetupWizard/SetupWizard.tsx')).file));

console.log(
  `Initial JavaScript budget passed: ${initialBytes} / ${budgetBytes} bytes `
  + `across ${files.size} cacheable chunks.`
);
