import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const option = (name, fallback) => {
  const argument = process.argv.find(value => value.startsWith(`--${name}=`));
  return argument ? argument.slice(name.length + 3) : fallback;
};
const integerOption = (name, fallback) => {
  const value = Number(option(name, fallback));
  if (!Number.isInteger(value) || value <= 0) throw new Error(`--${name} must be positive.`);
  return value;
};

const sourcePath = path.resolve(option(
  'source',
  path.join(root, 'benchmark', 'source', 'CSV example 1.csv')
));
const outputDirectory = path.resolve(option(
  'output-dir',
  path.join(root, 'test-data', 'generated')
));
const skuCount = integerOption('skus', 2000);
const monthCount = integerOption('months', 120);
const divisionCount = integerOption('divisions', 4);
const zoneCount = integerOption('zones', 5);
const seed = integerOption('seed', 20260619);

const sourceBuffer = fs.readFileSync(sourcePath);
const source = sourceBuffer.toString('utf8').replace(/^\uFEFF/, '').trim();
const [headerLine, ...sourceLines] = source.split(/\r?\n/);
const sourceHeaders = headerLine.split(';').map(value => value.trim());
const sourceRows = sourceLines.map(line => line.split(';'));
const sourceDateHeaders = sourceHeaders.filter(header => /^\d{2}\/\d{2}\/\d{4}$/.test(header));
if (sourceDateHeaders.length === 0 || sourceRows.length === 0) {
  throw new Error('Source CSV must contain sample rows and wide monthly date columns.');
}

let state = seed >>> 0;
const random = () => {
  state = (1664525 * state + 1013904223) >>> 0;
  return state / 0x100000000;
};
const pad = value => String(value).padStart(2, '0');
const monthHeaders = [];
const start = new Date(Date.UTC(2016, 0, 1));
for (let index = 0; index < monthCount; index++) {
  const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + index, 1));
  monthHeaders.push(`${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`);
}

const sourceDivisions = [...new Set(sourceRows.map(row => row[0]).filter(Boolean))];
const sourceZones = [...new Set(sourceRows.map(row => row[1]).filter(Boolean))];
const divisions = Array.from(
  { length: divisionCount },
  (_, index) => sourceDivisions[index] || `Division ${index + 1}`
);
const zones = Array.from(
  { length: zoneCount },
  (_, index) => sourceZones[index] || ['Germany', 'Italy', 'Netherlands', 'Belgium'][index - sourceZones.length] || `Zone ${index + 1}`
);
const brands = [...new Set(sourceRows.map(row => row[4]?.trim()).filter(Boolean))];
const categories = [...new Set(sourceRows.map(row => row[5]?.trim()).filter(Boolean))];
const lifecycles = ['launch', 'stable', 'stable', 'stable', 'end-of-life'];

fs.mkdirSync(outputDirectory, { recursive: true });
const salesPath = path.join(outputDirectory, `large-company-${skuCount}-skus.csv`);
const featuresPath = path.join(outputDirectory, `large-company-${skuCount}-external-features.csv`);
const manifestPath = path.join(outputDirectory, `large-company-${skuCount}-manifest.json`);
const sales = fs.createWriteStream(salesPath);
const features = fs.createWriteStream(featuresPath);
sales.write([
  'Division', 'Sales Zone', 'Material Code', 'Description',
  'Brand', 'Category', 'Lifecycle', ...monthHeaders
].join(';') + '\n');
features.write([
  'Division', 'Sales Zone', 'Material Code', 'Date', 'Promotion',
  'Price', 'Holiday', 'Stockout', 'Available At'
].join(';') + '\n');

for (let skuIndex = 0; skuIndex < skuCount; skuIndex++) {
  const division = divisions[skuIndex % divisions.length];
  const zone = zones[Math.floor(skuIndex / divisions.length) % zones.length];
  const sku = String(95000000 + skuIndex);
  const brand = brands.length ? brands[skuIndex % brands.length] : `Brand ${(skuIndex % 12) + 1}`;
  const category = categories.length
    ? categories[Math.floor(skuIndex / Math.max(1, brands.length)) % categories.length]
    : `Category ${(skuIndex % 8) + 1}`;
  const lifecycle = lifecycles[skuIndex % lifecycles.length];
  const sourcePattern = sourceRows[skuIndex % sourceRows.length]
    .slice(sourceHeaders.length - sourceDateHeaders.length)
    .map(Number)
    .filter(Number.isFinite);
  const scale = 0.35 + random() * 4.5;
  const trend = (random() - 0.35) * 0.006;
  const basePrice = 2 + random() * 98;
  const values = [];

  for (let monthIndex = 0; monthIndex < monthHeaders.length; monthIndex++) {
    const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + monthIndex, 1));
    const seasonal = 1 + 0.22 * Math.sin((2 * Math.PI * monthIndex) / 12 + (skuIndex % 6));
    const sourceValue = sourcePattern[monthIndex % sourcePattern.length] || 100;
    const promotion = random() < 0.12 ? 1 : 0;
    const holiday = [10, 11].includes(date.getUTCMonth()) ? 1 : 0;
    const stockout = random() < 0.025 ? 1 : 0;
    const price = Math.max(0.5, basePrice * (promotion ? 0.86 : 1) * (1 + monthIndex * 0.0015));
    const lifecycleFactor = lifecycle === 'launch'
      ? Math.min(1.4, 0.45 + monthIndex / 36)
      : lifecycle === 'end-of-life'
        ? Math.max(0.15, 1 - monthIndex / (monthCount * 1.1))
        : 1;
    const noise = 0.85 + random() * 0.3;
    const demand = stockout
      ? 0
      : Math.max(0, Math.round(
        sourceValue * scale * seasonal * (1 + trend * monthIndex)
        * lifecycleFactor * (promotion ? 1.3 : 1) * (holiday ? 1.18 : 1) * noise
      ));
    values.push(demand);

    const knownDaysBefore = promotion ? 14 : 30;
    const availableAt = new Date(date);
    availableAt.setUTCDate(availableAt.getUTCDate() - knownDaysBefore);
    if (stockout) {
      availableAt.setTime(date.getTime());
      availableAt.setUTCDate(availableAt.getUTCDate() + 1);
    }
    features.write([
      division,
      zone,
      sku,
      date.toISOString().slice(0, 10),
      promotion,
      price.toFixed(2),
      holiday,
      stockout,
      availableAt.toISOString()
    ].join(';') + '\n');
  }

  sales.write([
    division,
    zone,
    sku,
    `Synthetic SKU ${skuIndex + 1}`,
    brand,
    category,
    lifecycle,
    ...values
  ].join(';') + '\n');
}

await Promise.all([
  new Promise((resolve, reject) => sales.end(error => error ? reject(error) : resolve())),
  new Promise((resolve, reject) => features.end(error => error ? reject(error) : resolve())),
]);
const fileHash = filePath => crypto.createHash('sha256')
  .update(fs.readFileSync(filePath))
  .digest('hex');
const manifest = {
  schemaVersion: 1,
  seed,
  source: {
    path: path.relative(root, sourcePath),
    sha256: crypto.createHash('sha256').update(sourceBuffer).digest('hex'),
    delimiter: ';',
    sourceColumns: sourceHeaders,
    sourceRows: sourceRows.length,
    sourceMonths: sourceDateHeaders.length,
  },
  generated: {
    skuCount,
    monthCount,
    divisionCount,
    zoneCount,
    salesRows: skuCount,
    featureRows: skuCount * monthCount,
    salesPath: path.relative(root, salesPath),
    externalFeaturesPath: path.relative(root, featuresPath),
    salesSha256: fileHash(salesPath),
    externalFeaturesSha256: fileHash(featuresPath),
  },
};
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({ ...manifest.generated, manifestPath: path.relative(root, manifestPath) }, null, 2));
