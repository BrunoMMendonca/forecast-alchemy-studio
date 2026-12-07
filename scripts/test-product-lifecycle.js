import assert from 'node:assert/strict';
import { buildLifecycleCanonicalizer } from '../src/backend/lifecycle.js';

const canonicalize = buildLifecycleCanonicalizer({
  lifecycleMappings: [
    { value: 'Emerging', phase: 'launch' },
    { value: 'Core Range', phase: 'stable' },
    { value: 'Sunsetting', phase: 'end-of-life' },
  ]
});

assert.equal(canonicalize('Emerging'), 'launch');
assert.equal(canonicalize(' core range '), 'stable');
assert.equal(canonicalize('SUNSETTING'), 'end-of-life');
assert.equal(canonicalize('Introduction'), 'launch');
assert.equal(canonicalize('Mature'), 'stable');
assert.equal(canonicalize('EOL'), 'end-of-life');
assert.equal(canonicalize('Unknown Phase'), null);
assert.equal(canonicalize(''), null);

console.log('Product lifecycle canonicalization checks passed.');
