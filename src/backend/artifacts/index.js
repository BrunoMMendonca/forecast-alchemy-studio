import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalArtifactStorage } from './LocalArtifactStorage.js';
import { S3ArtifactStorage } from './S3ArtifactStorage.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../');

export function createArtifactStorage(environment = process.env) {
  const driver = environment.ARTIFACT_STORAGE_DRIVER || 'local';
  if (driver === 'local') {
    return new LocalArtifactStorage({
      rootDirectory: environment.ARTIFACT_LOCAL_DIRECTORY
        || path.join(root, '.artifacts')
    });
  }
  if (driver === 's3') {
    return new S3ArtifactStorage({
      bucket: environment.ARTIFACT_S3_BUCKET,
      region: environment.ARTIFACT_S3_REGION || environment.AWS_REGION || 'us-east-1',
      endpoint: environment.ARTIFACT_S3_ENDPOINT || undefined,
      forcePathStyle: environment.ARTIFACT_S3_FORCE_PATH_STYLE === 'true'
    });
  }
  throw new Error(`Unsupported artifact storage driver: ${driver}.`);
}

export * from './ArtifactStorage.js';
export * from './LocalArtifactStorage.js';
export * from './S3ArtifactStorage.js';
