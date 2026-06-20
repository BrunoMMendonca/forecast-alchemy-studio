import assert from 'node:assert/strict';
import {
  applyConfiguredProductIdentifierRoles,
  getDiscoveryHeaderVisibility,
  isLikelyDateHeader,
  mergeDiscoveredLifecycleMappings,
  suggestLifecyclePhase,
} from '../src/components/SetupWizard/setupCsvDiscovery.ts';
import { buildSetupHealth } from '../src/components/SetupWizard/setupHealth.ts';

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

assert.equal(suggestLifecyclePhase('New launch'), 'launch');
assert.equal(suggestLifecyclePhase('Active'), 'stable');
assert.equal(suggestLifecyclePhase('Sunsetting'), 'end-of-life');

const lifecycleCsv = {
  fileName: 'products.csv',
  headers: ['SKU', 'Status'],
  rows: [
    { SKU: '1', Status: 'Launch' },
    { SKU: '2', Status: 'Stable' },
    { SKU: '3', Status: 'launch' },
    { SKU: '4', Status: 'Sunset' },
  ],
};
const initialMappings = mergeDiscoveredLifecycleMappings(
  lifecycleCsv,
  'Status',
  [{ id: 'manual', value: 'Seasonal', phase: 'stable', isCustom: true }]
);
assert.deepEqual(
  initialMappings.map(mapping => [mapping.value, mapping.phase]),
  [
    ['Seasonal', 'stable'],
    ['Launch', 'launch'],
    ['Stable', 'stable'],
    ['Sunset', 'end-of-life'],
  ]
);

const movedMappings = initialMappings.map(mapping => (
  mapping.value === 'Launch' ? { ...mapping, phase: 'stable' } : mapping
));
const refreshedMappings = mergeDiscoveredLifecycleMappings(
  {
    ...lifecycleCsv,
    rows: [
      { SKU: '1', Status: 'Launch' },
      { SKU: '2', Status: 'Discontinued' },
    ],
  },
  'Status',
  movedMappings
);
assert.deepEqual(
  refreshedMappings.map(mapping => [mapping.value, mapping.phase]),
  [
    ['Seasonal', 'stable'],
    ['Launch', 'stable'],
    ['Discontinued', 'end-of-life'],
  ]
);

assert.deepEqual(
  mergeDiscoveredLifecycleMappings(lifecycleCsv, 'Missing', refreshedMappings),
  [{ id: 'manual', value: 'Seasonal', phase: 'stable', isCustom: true }]
);

assert.deepEqual(
  applyConfiguredProductIdentifierRoles({
    headers: ['SKU', 'Product Code', 'Name', 'Description', '2025-01-01'],
    roles: ['Material Code', 'Product Code', 'Description', 'Description', 'Date'],
    skuCodeColumn: 'Product Code',
    skuDescriptionColumn: 'Name',
  }),
  ['Ignore', 'Material Code', 'Description', 'Ignore', 'Date']
);
assert.deepEqual(
  applyConfiguredProductIdentifierRoles({
    headers: ['Code', 'Name'],
    roles: ['Code', 'Description'],
    skuCodeColumn: 'Code',
    skuDescriptionColumn: '',
  }),
  ['Material Code', 'Description']
);

const health = buildSetupHealth({
  companyForm: { name: 'Forecast Co' },
  divisions: [{ name: 'Beverages', id: 1 }],
  salesZones: [{ name: 'Portugal', divisionIds: [1] }],
  orgStructure: {
    productIdentifiers: {
      skuCodeColumn: 'Material Code',
      skuDescriptionColumn: '',
    },
    enableLifecycleTracking: false,
  },
  cadenceConfigs: [],
});
assert.equal(health.find(item => item.key === 'company')?.status, 'complete');
assert.equal(health.find(item => item.key === 'assignments')?.status, 'complete');
assert.equal(health.find(item => item.key === 'product-data')?.status, 'warning');
assert.equal(health.find(item => item.key === 'cadence')?.status, 'warning');

console.log('Setup CSV discovery checks passed.');
