import assert from 'node:assert/strict';
import {
  getDiscoveryHeaderVisibility,
  isLikelyDateHeader,
} from '../src/components/SetupWizard/setupCsvDiscovery.ts';

for (const header of [
  '01/01/2022',
  '1-31-2022',
  '2022-01-31',
  '2022.01',
  '01/2022',
  'Jan 2022',
  '31 January 2022',
  '2022-W03',
]) {
  assert.equal(isLikelyDateHeader(header), true, `Expected ${header} to be detected.`);
}

for (const header of [
  '03',
  '95000000',
  'Material 2022',
  'Category',
  '2022-13-01',
  '31/02/2022',
]) {
  assert.equal(isLikelyDateHeader(header), false, `Expected ${header} to remain visible.`);
}

const hidden = getDiscoveryHeaderVisibility(
  ['Division', 'Status', '01/01/2022', '2022-W03'],
  false
);
assert.deepEqual(hidden.visibleHeaders, ['Division', 'Status']);
assert.deepEqual(hidden.dateHeaders, ['01/01/2022', '2022-W03']);
assert.deepEqual(
  getDiscoveryHeaderVisibility(['Division', '01/01/2022'], true).visibleHeaders,
  ['Division', '01/01/2022']
);

console.log('Setup CSV date-column detection and visibility checks passed.');
