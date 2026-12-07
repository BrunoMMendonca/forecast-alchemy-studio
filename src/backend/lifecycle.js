export const CANONICAL_LIFECYCLE_PHASES = ['launch', 'stable', 'end-of-life'];

export const normalizeLifecycleToken = value => String(value ?? '')
  .trim()
  .toLowerCase()
  .replace(/[_\s]+/g, '-');

export const buildLifecycleCanonicalizer = organizationConfig => {
  const mappings = new Map();
  for (const mapping of organizationConfig?.lifecycleMappings || []) {
    const sourceValue = normalizeLifecycleToken(mapping?.value);
    const phase = normalizeLifecycleToken(mapping?.phase);
    if (sourceValue && CANONICAL_LIFECYCLE_PHASES.includes(phase)) {
      mappings.set(sourceValue, phase);
    }
  }

  const aliases = {
    launch: ['launch', 'new', 'introduction', 'intro'],
    stable: ['stable', 'growth', 'mature', 'maturity', 'active'],
    'end-of-life': [
      'end-of-life', 'eol', 'sunset', 'discontinued', 'phase-out', 'phaseout'
    ]
  };
  for (const [phase, values] of Object.entries(aliases)) {
    for (const value of values) {
      if (!mappings.has(value)) mappings.set(value, phase);
    }
  }

  return rawValue => {
    const original = String(rawValue ?? '').trim();
    if (!original) return null;
    return mappings.get(normalizeLifecycleToken(original)) || null;
  };
};
