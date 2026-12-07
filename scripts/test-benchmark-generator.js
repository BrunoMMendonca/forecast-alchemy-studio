import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(
  root,
  'test-data',
  'generated',
  'large-company-2000-manifest.json'
);
const before = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const rerun = spawnSync(process.execPath, ['scripts/generate-large-company-csv.js'], {
  cwd: root,
  env: process.env,
  encoding: 'utf8',
});
assert.equal(rerun.status, 0, rerun.stderr || rerun.stdout);
const after = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
assert.equal(after.source.sha256, 'f4880fb2f174229d38d91a03b1876833b90605c9e08937d628e9ada49910b1ff');
assert.equal(after.source.sourceRows, 15);
assert.equal(after.source.sourceMonths, 41);
assert.equal(after.generated.skuCount, 2000);
assert.equal(after.generated.monthCount, 120);
assert.equal(after.generated.featureRows, 240000);
assert.equal(after.generated.salesSha256, before.generated.salesSha256);
assert.equal(after.generated.externalFeaturesSha256, before.generated.externalFeaturesSha256);

const salesPath = path.join(root, after.generated.salesPath);
const featurePath = path.join(root, after.generated.externalFeaturesPath);
const salesLines = fs.readFileSync(salesPath, 'utf8').trim().split(/\r?\n/);
const salesHeaders = salesLines[0].split(';');
assert.equal(salesLines.length, 2001);
for (const required of [
  'Division', 'Sales Zone', 'Material Code', 'Description',
  'Brand', 'Category', 'Lifecycle'
]) {
  assert(salesHeaders.includes(required), `Missing generated sales field ${required}.`);
}
assert.equal(
  salesHeaders.filter(header => /^\d{2}\/\d{2}\/\d{4}$/.test(header)).length,
  120
);
const salesRows = salesLines.slice(1).map(line => line.split(';'));
assert(new Set(salesRows.map(row => row[0])).size >= 4);
assert(new Set(salesRows.map(row => row[1])).size >= 5);
assert(new Set(salesRows.map(row => row[6])).has('launch'));
assert(new Set(salesRows.map(row => row[6])).has('end-of-life'));

const featureLines = fs.readFileSync(featurePath, 'utf8').trim().split(/\r?\n/);
assert.equal(featureLines.length, 240001);
assert.deepEqual(featureLines[0].split(';'), [
  'Division', 'Sales Zone', 'Material Code', 'Date', 'Promotion',
  'Price', 'Holiday', 'Stockout', 'Available At'
]);
let hasPromotion = false;
let hasHoliday = false;
let hasStockout = false;
let hasLateAvailability = false;
for (const line of featureLines.slice(1)) {
  const [, , , date, promotion, , holiday, stockout, availableAt] = line.split(';');
  hasPromotion ||= promotion === '1';
  hasHoliday ||= holiday === '1';
  hasStockout ||= stockout === '1';
  hasLateAvailability ||= new Date(availableAt) > new Date(`${date}T00:00:00.000Z`);
  if (hasPromotion && hasHoliday && hasStockout && hasLateAvailability) break;
}
assert(hasPromotion && hasHoliday && hasStockout && hasLateAvailability);

console.log('Large-company CSV generator is deterministic and preserves the source profile.');
