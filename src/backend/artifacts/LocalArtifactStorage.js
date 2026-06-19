import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ArtifactNotFoundError,
  ArtifactStorage,
  artifactChecksum,
  serializeArtifact
} from './ArtifactStorage.js';

export class LocalArtifactStorage extends ArtifactStorage {
  constructor({ rootDirectory }) {
    super('local');
    this.rootDirectory = path.resolve(rootDirectory);
  }

  pathForKey(key) {
    const resolved = path.resolve(this.rootDirectory, key);
    if (!resolved.startsWith(`${this.rootDirectory}${path.sep}`)) {
      throw new Error('Invalid artifact key.');
    }
    return resolved;
  }

  async put({ companyId, artifact, format, lineage = {} }) {
    const buffer = serializeArtifact(artifact);
    const checksum = artifactChecksum(buffer);
    const key = `companies/${Number(companyId)}/models/${checksum}.json`;
    const reference = this.createReference({ companyId, key, buffer, format, lineage });
    const destination = this.pathForKey(key);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    const temporary = `${destination}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, buffer, { flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, destination);
    } catch (error) {
      await fs.rm(temporary, { force: true });
      if (error.code !== 'EEXIST') throw error;
    }
    return reference;
  }

  async get(reference, companyId) {
    this.assertTenant(reference, companyId);
    try {
      const buffer = await fs.readFile(this.pathForKey(reference.key));
      this.verifyBuffer(reference, buffer);
      return JSON.parse(buffer.toString('utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') {
        throw new ArtifactNotFoundError(`Artifact ${reference.key} was not found.`);
      }
      throw error;
    }
  }

  async delete(reference, companyId) {
    this.assertTenant(reference, companyId);
    await fs.rm(this.pathForKey(reference.key), { force: true });
  }
}
