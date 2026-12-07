import crypto from 'node:crypto';

export class ArtifactNotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ArtifactNotFoundError';
    this.code = 'ARTIFACT_NOT_FOUND';
  }
}

export class ArtifactChecksumError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ArtifactChecksumError';
    this.code = 'ARTIFACT_CHECKSUM_MISMATCH';
  }
}

export const artifactChecksum = buffer =>
  crypto.createHash('sha256').update(buffer).digest('hex');

export const serializeArtifact = artifact =>
  Buffer.from(`${JSON.stringify(artifact)}\n`, 'utf8');

export class ArtifactStorage {
  constructor(driver) {
    this.driver = driver;
  }

  createReference({ companyId, key, buffer, format, lineage = {} }) {
    return {
      version: 1,
      storage: this.driver,
      companyId: Number(companyId),
      key,
      checksumAlgorithm: 'sha256',
      checksum: artifactChecksum(buffer),
      sizeBytes: buffer.length,
      format,
      lineage,
      createdAt: new Date().toISOString()
    };
  }

  assertTenant(reference, companyId) {
    if (Number(reference.companyId) !== Number(companyId)
      || !reference.key.startsWith(`companies/${Number(companyId)}/`)) {
      throw new Error('Artifact reference is outside the authenticated company scope.');
    }
  }

  verifyBuffer(reference, buffer) {
    if (buffer.length !== Number(reference.sizeBytes)
      || artifactChecksum(buffer) !== reference.checksum) {
      throw new ArtifactChecksumError(`Artifact checksum failed for ${reference.key}.`);
    }
  }

  async prune({ companyId, references, maxArtifacts }) {
    const retained = [...references].sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
    ).slice(0, Math.max(0, Number(maxArtifacts)));
    const retainedKeys = new Set(retained.map(reference => reference.key));
    const removed = [];
    for (const reference of references) {
      if (retainedKeys.has(reference.key)) continue;
      await this.delete(reference, companyId);
      removed.push(reference.key);
    }
    return { retained, removed };
  }
}
