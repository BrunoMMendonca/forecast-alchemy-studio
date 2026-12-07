import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = path.join(root, 'src');

const sourceFiles = [];
const visit = directory => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) visit(entryPath);
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) sourceFiles.push(entryPath);
  }
};
visit(srcRoot);

for (const file of sourceFiles) {
  const source = fs.readFileSync(file, 'utf8');
  assert.equal(
    /\bwindow\.prompt\s*\(/.test(source),
    false,
    `${path.relative(root, file)} must not use window.prompt().`
  );
}

const dialogSource = fs.readFileSync(
  path.join(srcRoot, 'components', 'OverrideReasonDialog.tsx'),
  'utf8'
);
for (const state of ['saving', 'saved', 'error']) {
  assert.match(dialogSource, new RegExp(`['"]${state}['"]`), `Missing visible ${state} state.`);
}
assert.match(dialogSource, /localStorage\.setItem/, 'Override drafts must be autosaved.');
assert.match(dialogSource, /aria-live=["']polite["']/, 'Save state must be announced accessibly.');
assert.match(dialogSource, /role=["']alert["']/, 'Submission errors must be announced accessibly.');

const controlSource = fs.readFileSync(
  path.join(srcRoot, 'components', 'ParameterControlContainer.tsx'),
  'utf8'
);
assert.match(controlSource, /<OverrideReasonDialog/, 'Parameter controls must use the override dialog.');
assert.match(controlSource, /overrideReason:/, 'Confirmed reasons must be sent to the selection API.');

console.log('Override-reason dialog contract checks passed.');
