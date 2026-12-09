import { spawnSync } from 'node:child_process';

const commands = [
  ['npm', ['run', 'test:production-ledger-release']],
  ['npm', ['run', 'test:dependency-audit']],
  ['npm', ['run', 'typecheck']],
  ['npm', ['run', 'test:setup-csv-discovery']],
  ['npm', ['run', 'test:legacy-retirement']],
  ['npm', ['run', 'test:organization-workflow']],
  ['npm', ['run', 'test:multi-division-import']],
  ['npm', ['run', 'test:import-full-file']],
  ['npm', ['run', 'test:product-lifecycle-integration']],
  ['npm', ['run', 'test:models']],
  ['npm', ['run', 'test:model-diagnostics']],
  ['npm', ['run', 'test:external-features']],
  ['npm', ['run', 'test:artifact-storage']],
  ['npm', ['run', 'test:bundle-budget']],
  ['npm', ['run', 'test:optimization']],
  ['npm', ['run', 'test:optimization-integration']],
  ['npm', ['run', 'test:optimization-security']],
  ['npm', ['run', 'test:model-selections']],
  ['npm', ['run', 'test:forecast-review']],
  ['npm', ['run', 'test:explore-aggregation']],
  ['npm', ['run', 'test:exception-center']],
  ['npm', ['run', 'test:enterprise-ui']],
  ['npm', ['run', 'test:cleaning-workbench']],
  ['npm', ['run', 'test:cycle-zone-cleaning']],
  ['npm', ['run', 'test:cleaning-intelligence']],
  ['npm', ['run', 'test:admin-portal-ui']],
  ['npm', ['run', 'test:admin-portal']],
  ['npm', ['run', 'test:optimization-migration']],
  ['npm', ['run', 'test:override-dialog']],
  ['npm', ['run', 'test:monitoring']],
  ['npm', ['run', 'benchmark:large-company']],
  ['npm', ['run', 'test:e2e']],
  ['npm', ['run', 'lint', '--', '--quiet']],
];

for (const [command, args] of commands) {
  console.log(`\n[ci-release] ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: 'inherit',
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log('\nPull-request release gate passed.');
