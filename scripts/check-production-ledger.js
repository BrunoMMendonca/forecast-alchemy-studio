import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const releaseMode = process.argv.includes('--release');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ledgerPath = path.join(root, 'AI Memory', 'Production readiness ledger.json');
const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
const allowedStatuses = new Set(ledger.allowedStatuses || []);
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const errors = [];
const ids = new Set();
const priorities = new Set();

const commandExists = command => {
  const match = /^npm run ([\w:-]+)$/.exec(command);
  return !match || Boolean(packageJson.scripts?.[match[1]]);
};

for (const item of ledger.items || []) {
  if (!/^PRD-\d{3}$/.test(item.id || '')) errors.push(`Invalid item ID: ${item.id}`);
  if (ids.has(item.id)) errors.push(`Duplicate item ID: ${item.id}`);
  ids.add(item.id);
  if (!Number.isInteger(item.priority) || item.priority < 1) {
    errors.push(`${item.id}: invalid priority`);
  }
  if (priorities.has(item.priority)) errors.push(`${item.id}: duplicate priority ${item.priority}`);
  priorities.add(item.priority);
  if (!allowedStatuses.has(item.status)) {
    errors.push(`${item.id}: invalid status "${item.status}"`);
  }
  if (!Array.isArray(item.acceptanceCriteria) || item.acceptanceCriteria.length === 0) {
    errors.push(`${item.id}: missing acceptance criteria`);
  }
  if (!Array.isArray(item.verification) || item.verification.length === 0) {
    errors.push(`${item.id}: missing verification commands`);
  } else if (item.status === 'verified' || item.status === 'in_progress') {
    for (const command of item.verification) {
      if (!commandExists(command)) errors.push(`${item.id}: missing npm script for "${command}"`);
    }
  }
  if (item.status === 'verified') {
    if (!Array.isArray(item.evidence) || item.evidence.length === 0) {
      errors.push(`${item.id}: verified item has no evidence`);
    }
    if (!Array.isArray(item.commits) || item.commits.length === 0) {
      errors.push(`${item.id}: verified item has no commit`);
    }
  }
  if (releaseMode && item.status !== 'verified') {
    errors.push(`${item.id}: release blocked by status "${item.status}"`);
  }
}

if ((ledger.items || []).length !== 11) {
  errors.push(`Expected 11 priorities, found ${(ledger.items || []).length}`);
}
if (releaseMode && ledger.releaseStatus !== 'ready') {
  errors.push(`Release blocked by top-level releaseStatus "${ledger.releaseStatus}"`);
}

const counts = (ledger.items || []).reduce((summary, item) => {
  summary[item.status] = (summary[item.status] || 0) + 1;
  return summary;
}, {});

console.log(`Production ledger v${ledger.version}: ${ledger.items.length} priorities`);
for (const status of ledger.allowedStatuses) {
  console.log(`  ${status}: ${counts[status] || 0}`);
}

if (errors.length > 0) {
  console.error(errors.map(error => `- ${error}`).join('\n'));
  process.exit(1);
}

console.log(releaseMode
  ? 'Production readiness ledger is fully verified.'
  : 'Production readiness ledger structure is valid.');
