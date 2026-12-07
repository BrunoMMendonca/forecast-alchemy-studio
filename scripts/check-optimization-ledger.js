import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const releaseMode = process.argv.includes('--release');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ledgerPath = path.join(root, 'AI Memory', 'Optimization remediation ledger.json');
const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
const allowedStatuses = new Set(ledger.allowedStatuses || []);
const errors = [];
const ids = new Set();

for (const item of ledger.items || []) {
  if (!/^OPT-\d{3}$/.test(item.id || '')) {
    errors.push(`Invalid item ID: ${item.id}`);
  }
  if (ids.has(item.id)) {
    errors.push(`Duplicate item ID: ${item.id}`);
  }
  ids.add(item.id);
  if (!allowedStatuses.has(item.status)) {
    errors.push(`${item.id}: invalid status "${item.status}"`);
  }
  if (!Array.isArray(item.acceptanceCriteria) || item.acceptanceCriteria.length === 0) {
    errors.push(`${item.id}: missing acceptance criteria`);
  }
  if (!Array.isArray(item.verification) || item.verification.length === 0) {
    errors.push(`${item.id}: missing verification command`);
  }
  if (releaseMode && item.status !== 'verified') {
    errors.push(`${item.id}: release blocked by status "${item.status}"`);
  }
}

const counts = (ledger.items || []).reduce((summary, item) => {
  summary[item.status] = (summary[item.status] || 0) + 1;
  return summary;
}, {});

console.log(`Optimization ledger v${ledger.version}: ${ledger.items.length} concerns`);
for (const status of ledger.allowedStatuses) {
  console.log(`  ${status}: ${counts[status] || 0}`);
}

if (errors.length > 0) {
  console.error(errors.map(error => `- ${error}`).join('\n'));
  process.exit(1);
}

console.log(releaseMode
  ? 'Optimization release ledger is fully verified.'
  : 'Optimization ledger structure is valid.');
