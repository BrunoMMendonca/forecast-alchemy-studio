import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ArtifactChecksumError,
  ArtifactNotFoundError,
  LocalArtifactStorage,
  createArtifactStorage
} from '../src/backend/artifacts/index.js';

const rootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'forecast-artifacts-'));
const storage = new LocalArtifactStorage({ rootDirectory });
const artifact = {
  contractVersion: 1,
  artifactFormat: 'forecast-alchemy-model/v1',
  modelId: 'fixture-ml',
  parameters: { depth: 4 },
  context: { featureSchema: { exogenous: ['promotion'] } },
  state: { weights: [0.2, 0.8] }
};

try {
  const reference = await storage.put({
    companyId: 41,
    artifact,
    format: artifact.artifactFormat,
    lineage: { jobId: 100, datasetId: 7, sku: 'SKU-1' }
  });
  assert.equal(reference.storage, 'local');
  assert.equal(reference.companyId, 41);
  assert.equal(reference.checksumAlgorithm, 'sha256');
  assert(reference.sizeBytes > 0);
  assert.equal(reference.lineage.jobId, 100);
  assert.equal(reference.state, undefined);
  assert.deepEqual(await storage.get(reference, 41), artifact);

  const duplicate = await storage.put({
    companyId: 41,
    artifact,
    format: artifact.artifactFormat,
    lineage: reference.lineage
  });
  assert.equal(duplicate.key, reference.key);
  await assert.rejects(() => storage.get(reference, 99), /company scope/);

  const artifactPath = storage.pathForKey(reference.key);
  await fs.writeFile(artifactPath, '{"corrupted":true}\n');
  await assert.rejects(
    () => storage.get(reference, 41),
    error => error instanceof ArtifactChecksumError
  );
  const restored = await storage.put({
    companyId: 41,
    artifact,
    format: artifact.artifactFormat,
    lineage: reference.lineage
  });
  assert.deepEqual(await storage.get(restored, 41), artifact);

  const retentionReferences = [];
  for (let index = 0; index < 3; index++) {
    const item = await storage.put({
      companyId: 41,
      artifact: { ...artifact, state: { weights: [index] } },
      format: artifact.artifactFormat,
      lineage: { jobId: 200 + index }
    });
    item.createdAt = new Date(Date.UTC(2026, 0, index + 1)).toISOString();
    retentionReferences.push(item);
  }
  const retention = await storage.prune({
    companyId: 41,
    references: retentionReferences,
    maxArtifacts: 2
  });
  assert.equal(retention.retained.length, 2);
  assert.equal(retention.removed.length, 1);
  await assert.rejects(
    () => storage.get(retentionReferences[0], 41),
    error => error instanceof ArtifactNotFoundError
  );

  await storage.delete(restored, 41);
  await assert.rejects(
    () => storage.get(restored, 41),
    error => error instanceof ArtifactNotFoundError
  );

  const s3 = createArtifactStorage({
    ARTIFACT_STORAGE_DRIVER: 's3',
    ARTIFACT_S3_BUCKET: 'forecast-artifacts',
    ARTIFACT_S3_REGION: 'eu-west-1',
    ARTIFACT_S3_ENDPOINT: 'http://localhost:9000',
    ARTIFACT_S3_FORCE_PATH_STYLE: 'true'
  });
  assert.equal(s3.driver, 's3');

  const temporaryFiles = (await fs.readdir(rootDirectory, { recursive: true }))
    .filter(file => file.endsWith('.tmp'));
  assert.equal(temporaryFiles.length, 0);
} finally {
  await fs.rm(rootDirectory, { recursive: true, force: true });
}

console.log('Local and S3 artifact-storage contracts, integrity, tenancy, and retention checks passed.');
