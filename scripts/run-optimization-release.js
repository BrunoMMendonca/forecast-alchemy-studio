import { spawnSync } from 'node:child_process';

const commands = [
  ['npm', ['run', 'test:models']],
  ['npm', ['run', 'test:optimization']],
  ['npm', ['run', 'test:optimization-integration']],
  ['npm', ['run', 'test:optimization-security']],
  ['npm', ['run', 'test:model-selections']],
  ['npm', ['run', 'test:optimization-migration']],
  ['npm', ['run', 'lint']],
  ['npm', ['run', 'build']],
  ['node', ['scripts/check-optimization-ledger.js', '--release']]
];

for (const [command, args] of commands) {
  console.log(`\n[optimization-release] ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: 'inherit'
  });
  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}

console.log('\nOptimization production release gate passed.');
