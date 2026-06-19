import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { normalizeAndPivotData } from '../src/backend/utils.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skuCount = Number(process.env.BENCHMARK_SKUS || 2000);
const monthCount = Number(process.env.BENCHMARK_MONTHS || 120);
const workerCount = Math.max(
  2,
  Number(process.env.BENCHMARK_WORKERS || Math.min(4, os.availableParallelism()))
);
const inputPath = path.join(
  root,
  'test-data',
  'generated',
  `large-company-${skuCount}-skus.csv`
);
const resultsDirectory = path.join(root, 'benchmark', 'results');
const percentile = (values, quantile) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * quantile) - 1)];
};
const elapsedMs = started => Number(process.hrtime.bigint() - started) / 1e6;
const memory = () => process.memoryUsage().rss;
let peakMemoryBytes = memory();
const sampleMemory = () => {
  peakMemoryBytes = Math.max(peakMemoryBytes, memory());
};

const parseStarted = process.hrtime.bigint();
const csv = fs.readFileSync(inputPath, 'utf8').trim();
const [headerLine, ...lines] = csv.split(/\r?\n/);
const headers = headerLine.split(';');
const rows = lines.map(line => line.split(';'));
const parseMs = elapsedMs(parseStarted);
sampleMemory();
if (rows.length !== skuCount) throw new Error(`Expected ${skuCount} SKUs, found ${rows.length}.`);
const dateStart = headers.findIndex(header => /^\d{2}\/\d{2}\/\d{4}$/.test(header));
if (dateStart < 0 || headers.length - dateStart !== monthCount) {
  throw new Error('Generated benchmark does not contain the expected monthly history.');
}

const mappings = headers.map((header, index) => ({
  originalName: header,
  role: index === 0
    ? 'Division'
    : index === 1
      ? 'Sales Zone'
      : index === 2
        ? 'Material Code'
        : index === 3
          ? 'Description'
          : index >= dateStart
            ? 'Date'
            : header,
}));
const importStarted = process.hrtime.bigint();
const originalLog = console.log;
console.log = () => {};
let normalized;
try {
  normalized = normalizeAndPivotData(
    rows,
    mappings,
    { start: dateStart, end: headers.length - 1 },
    'dd/mm/yyyy',
    headers
  );
} finally {
  console.log = originalLog;
}
const importMs = elapsedMs(importStarted);
sampleMemory();
const expectedNormalizedRows = skuCount * monthCount;
if (normalized.data.length !== expectedNormalizedRows) {
  throw new Error(
    `Import normalization produced ${normalized.data.length}; expected ${expectedNormalizedRows}.`
  );
}

const queueStarted = process.hrtime.bigint();
const queueHashes = new Set();
for (const row of rows) {
  for (const model of ['seasonal_naive', 'seasonal_moving_average', 'holt_winters']) {
    queueHashes.add(
      crypto.createHash('sha256')
        .update(`${row[0]}|${row[1]}|${row[2]}|${model}|grid|${monthCount}`)
        .digest('hex')
    );
  }
}
const queueMs = elapsedMs(queueStarted);
sampleMemory();
if (queueHashes.size !== skuCount * 3) throw new Error('Queue hash generation lost work.');

const series = rows.map(row => ({
  sku: row[2],
  values: row.slice(dateStart).map(Number),
}));
const chunks = Array.from({ length: workerCount }, () => []);
series.forEach((item, index) => chunks[index % workerCount].push(item));
const workerStarted = process.hrtime.bigint();
const workerResults = await Promise.all(chunks.map(chunk => new Promise((resolve, reject) => {
  const worker = new Worker(
    new URL('./benchmark-seasonal-worker.js', import.meta.url),
    { workerData: { series: chunk } }
  );
  worker.once('message', resolve);
  worker.once('error', reject);
  worker.once('exit', code => {
    if (code !== 0) reject(new Error(`Benchmark worker exited with code ${code}.`));
  });
})));
const seasonalMs = elapsedMs(workerStarted);
sampleMemory();
const durations = workerResults.flatMap(result => result.durations);
const failures = workerResults.reduce((sum, result) => sum + result.failures, 0);
const seasonalTasks = workerResults.reduce((sum, result) => sum + result.tasks, 0);
if (failures > 0) throw new Error(`${failures} seasonal benchmark tasks failed.`);

const result = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  parameters: {
    skuCount,
    monthCount,
    workers: workerCount,
    seasonalModels: ['seasonal_naive', 'seasonal_moving_average', 'holt_winters'],
    inputPath: path.relative(root, inputPath),
  },
  stages: {
    csvParse: {
      runtimeMs: parseMs,
      throughputRowsPerSecond: Math.round(skuCount / (parseMs / 1000)),
    },
    importNormalization: {
      runtimeMs: importMs,
      rows: normalized.data.length,
      throughputRowsPerSecond: Math.round(normalized.data.length / (importMs / 1000)),
    },
    queueCreation: {
      runtimeMs: queueMs,
      jobs: queueHashes.size,
      throughputJobsPerSecond: Math.round(queueHashes.size / (queueMs / 1000)),
    },
    seasonalModels: {
      runtimeMs: seasonalMs,
      tasks: seasonalTasks,
      failures,
      p50TaskRuntimeMs: percentile(durations, 0.5),
      p95TaskRuntimeMs: percentile(durations, 0.95),
      throughputTasksPerSecond: Math.round(seasonalTasks / (seasonalMs / 1000)),
    },
  },
  peakMemoryBytes,
};
fs.mkdirSync(resultsDirectory, { recursive: true });
fs.writeFileSync(
  path.join(resultsDirectory, 'latest.json'),
  `${JSON.stringify(result, null, 2)}\n`
);
console.log(JSON.stringify(result, null, 2));
