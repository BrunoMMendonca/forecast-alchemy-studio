import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3';
import {
  ArtifactNotFoundError,
  ArtifactStorage,
  artifactChecksum,
  serializeArtifact
} from './ArtifactStorage.js';

const streamToBuffer = async stream => {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
};

export class S3ArtifactStorage extends ArtifactStorage {
  constructor({ bucket, region, endpoint, forcePathStyle = false, client = null }) {
    super('s3');
    if (!bucket) throw new Error('ARTIFACT_S3_BUCKET is required for S3 artifact storage.');
    this.bucket = bucket;
    this.client = client || new S3Client({ region, endpoint, forcePathStyle });
  }

  async put({ companyId, artifact, format, lineage = {} }) {
    const buffer = serializeArtifact(artifact);
    const checksum = artifactChecksum(buffer);
    const key = `companies/${Number(companyId)}/models/${checksum}.json`;
    const reference = this.createReference({ companyId, key, buffer, format, lineage });
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: buffer,
      ContentType: 'application/json',
      Metadata: {
        sha256: checksum,
        company: String(companyId),
        format
      }
    }));
    return reference;
  }

  async get(reference, companyId) {
    this.assertTenant(reference, companyId);
    try {
      const response = await this.client.send(new GetObjectCommand({
        Bucket: this.bucket,
        Key: reference.key
      }));
      const buffer = await streamToBuffer(response.Body);
      this.verifyBuffer(reference, buffer);
      return JSON.parse(buffer.toString('utf8'));
    } catch (error) {
      if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) {
        throw new ArtifactNotFoundError(`Artifact ${reference.key} was not found.`);
      }
      throw error;
    }
  }

  async delete(reference, companyId) {
    this.assertTenant(reference, companyId);
    await this.client.send(new DeleteObjectCommand({
      Bucket: this.bucket,
      Key: reference.key
    }));
  }
}
