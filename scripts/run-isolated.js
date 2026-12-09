// Runs the release gate, or any other npm script, against a throwaway
// PostgreSQL container and private API, worker and Vite processes.
//
// The test scripts create users, companies and jobs in whatever database the
// environment points at. Run directly they read .env and fill the development
// database with fixtures; run through this file they never see it.
//
//   npm run test:isolated                   the full release gate
//   npm run test:isolated -- test:models    one script, same isolated setup
//
// Requires Docker. Every process and container it starts is stopped again on
// exit, including when it is interrupted.

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [script = 'test:ci-release', ...scriptArgs] = process.argv.slice(2);
const runId = crypto.randomBytes(4).toString('hex');
const containerName = `forecast-alchemy-isolated-${runId}`;
const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'forecast-alchemy-isolated-'));
const services = [];
let testRun = null;
let containerRequested = false;
let cleanedUp = false;

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

const waitFor = async (description, check, timeoutMs = 90_000) => {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      if (error.fatal) throw error;
      lastError = error;
    }
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ''}`);
};

const cleanup = () => {
  if (cleanedUp) return;
  cleanedUp = true;
  for (const child of [testRun, ...services]) {
    if (!child?.pid) continue;
    try {
      // Each child leads its own process group, so this also stops whatever it started.
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
  }
  // Asked for even when `docker run` was interrupted, because the daemon may
  // have created the container anyway. Removing a missing container is harmless.
  if (containerRequested) {
    spawnSync('docker', ['rm', '--force', '--volumes', containerName], { stdio: 'ignore' });
  }
};

const startService = (name, args, env) => {
  const logPath = path.join(workDirectory, `${name}.log`);
  const log = fs.openSync(logPath, 'w');
  const child = spawn(process.execPath, args, {
    cwd: root,
    env,
    detached: true,
    stdio: ['ignore', log, log],
  });
  child.logPath = logPath;
  child.serviceName = name;
  services.push(child);
  return child;
};

const printLogTails = () => {
  for (const service of services) {
    const lines = fs.readFileSync(service.logPath, 'utf8').trimEnd().split('\n').slice(-25);
    console.error(`\n--- last lines of ${service.serviceName}.log ---\n${lines.join('\n')}`);
  }
};

const main = async () => {
  if (spawnSync('docker', ['version'], { stdio: 'ignore' }).status !== 0) {
    throw new Error('Docker is required and does not seem to be available.');
  }

  const [databasePort, apiPort, webPort] = [await freePort(), await freePort(), await freePort()];
  const databasePassword = crypto.randomBytes(18).toString('hex');

  // Explicit values win over .env, so nothing below can reach the development
  // database, a real AI provider, remote artifact storage or the local folder
  // where the development server keeps its model artifacts.
  const env = {
    ...process.env,
    PGHOST: '127.0.0.1',
    PGPORT: String(databasePort),
    PGDATABASE: 'forecast_alchemy',
    PGUSER: 'postgres',
    PGPASSWORD: databasePassword,
    DATABASE_URL: '',
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    MONITORING_BEARER_TOKEN: crypto.randomBytes(24).toString('hex'),
    PORT: String(apiPort),
    API_BASE_URL: `http://127.0.0.1:${apiPort}/api`,
    VITE_API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
    E2E_BASE_URL: `http://127.0.0.1:${webPort}`,
    AI_CSV_IMPORT_API_KEY: '',
    ARTIFACT_STORAGE_DRIVER: 'local',
    ARTIFACT_LOCAL_DIRECTORY: path.join(workDirectory, 'artifacts'),
    CI: 'true',
  };

  console.log(`[isolated] starting throwaway PostgreSQL on 127.0.0.1:${databasePort}`);
  containerRequested = true;
  const container = spawnSync('docker', [
    'run', '--detach', '--rm', '--name', containerName,
    '--tmpfs', '/var/lib/postgresql/data',
    '--env', 'POSTGRES_DB=forecast_alchemy',
    '--env', 'POSTGRES_USER=postgres',
    '--env', 'POSTGRES_PASSWORD',
    '--publish', `127.0.0.1:${databasePort}:5432`,
    'postgres:16-alpine',
  ], {
    env: { ...process.env, POSTGRES_PASSWORD: databasePassword },
    encoding: 'utf8',
  });
  if (container.status !== 0) {
    throw new Error(`Could not start the database container: ${(container.stderr || '').trim()}`);
  }

  await waitFor('the database', async () => {
    const client = new pg.Client({
      host: env.PGHOST,
      port: databasePort,
      database: env.PGDATABASE,
      user: env.PGUSER,
      password: databasePassword,
    });
    try {
      await client.connect();
      await client.query('SELECT 1');
      return true;
    } finally {
      await client.end().catch(() => {});
    }
  });

  console.log('[isolated] creating the schema');
  const schema = spawnSync('npm', ['run', 'init:db'], { cwd: root, env, stdio: 'inherit' });
  if (schema.status !== 0) throw new Error('Database initialisation failed.');

  console.log(`[isolated] starting API on ${apiPort}, worker, and Vite on ${webPort} (logs in ${workDirectory})`);
  startService('api', ['--import=dotenv/config', 'server.js', 'api'], env);
  startService('worker', ['--import=dotenv/config', 'src/backend/worker.js'], env);
  startService('vite', [
    path.join('node_modules', 'vite', 'bin', 'vite.js'),
    '--host', '127.0.0.1', '--port', String(webPort), '--strictPort',
  ], env);

  try {
    await waitFor('the API and the web app', async () => {
      const exited = services.find(
        service => service.exitCode !== null || service.signalCode !== null,
      );
      if (exited) {
        const error = new Error(
          `${exited.serviceName} stopped during startup (${exited.signalCode || `exit code ${exited.exitCode}`})`,
        );
        error.fatal = true;
        throw error;
      }
      const [api, web] = await Promise.all([
        fetch(`${env.API_BASE_URL}/health`, { signal: AbortSignal.timeout(5000) }),
        fetch(`${env.E2E_BASE_URL}/forecast`, { signal: AbortSignal.timeout(5000) }),
      ]);
      return api.ok && web.ok;
    });
  } catch (error) {
    printLogTails();
    throw error;
  }

  console.log(`[isolated] npm run ${[script, ...scriptArgs].join(' ')}`);
  // Not spawnSync: that would block the signal handlers below until the run ends.
  const status = await new Promise(resolve => {
    testRun = spawn(
      'npm',
      ['run', script, ...(scriptArgs.length ? ['--', ...scriptArgs] : [])],
      { cwd: root, env, detached: true, stdio: 'inherit' },
    );
    testRun.once('error', error => {
      console.error(`[isolated] could not start npm: ${error.message}`);
      resolve(1);
    });
    testRun.once('exit', code => resolve(code ?? 1));
  });
  if (status !== 0) {
    printLogTails();
    console.error(`\n[isolated] ${script} failed. Service logs are kept in ${workDirectory}`);
  }
  return status;
};

for (const [signal, exitCode] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => {
    cleanup();
    process.exit(exitCode);
  });
}

let exitCode = 1;
try {
  exitCode = await main();
} catch (error) {
  console.error(`[isolated] ${error.message}`);
} finally {
  cleanup();
}
if (exitCode === 0) fs.rmSync(workDirectory, { recursive: true, force: true });
process.exit(exitCode);
