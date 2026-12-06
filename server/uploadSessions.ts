import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { inferMimeType, type AssetStore } from './storage.ts';
import { CHUNK_SIZE, computeChunkCount, type AssetMetadata } from './types.ts';

const SESSION_TTL_MS = 60 * 60 * 1000;
const MAX_CHUNK_BYTES = CHUNK_SIZE * 2;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StartUploadInput {
  filename: string;
  mimeType?: string;
  category?: string;
  tags?: string[];
  description?: string;
  totalChunks?: number;
}

interface UploadSession {
  uploadId: string;
  dirPath: string;
  filename: string;
  mimeType: string;
  category: string;
  tags: string[];
  description: string;
  totalChunks?: number;
  chunkSizes: Map<number, number>;
  totalBytes: number;
  createdAtMs: number;
}

export class McpUploadManager {
  private readonly baseDir: string;
  private readonly sessions = new Map<string, UploadSession>();
  private readonly maxUploadBytes: number;

  constructor(maxUploadMb: number) {
    this.baseDir = path.resolve(os.tmpdir(), 'asset-store-mcp-uploads');
    fs.mkdirSync(this.baseDir, { recursive: true });
    this.maxUploadBytes = maxUploadMb * 1024 * 1024;
  }

  private resolveSessionDir(uploadId: string): string {
    if (!UUID_REGEX.test(uploadId)) {
      throw new Error(`Invalid uploadId "${uploadId}"`);
    }
    const resolved = path.resolve(this.baseDir, uploadId);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Invalid upload session path');
    }
    return resolved;
  }

  private async cleanupExpired(): Promise<void> {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (now - session.createdAtMs > SESSION_TTL_MS) {
        this.sessions.delete(id);
        await fs.promises.rm(session.dirPath, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  async startUpload(input: StartUploadInput): Promise<{
    uploadId: string;
    chunkSizeBytes: number;
    maxUploadMb: number;
  }> {
    await this.cleanupExpired();

    const cleanName = path.basename(input.filename.trim() || 'video.mp4');
    const uploadId = crypto.randomUUID();
    const dirPath = this.resolveSessionDir(uploadId);
    await fs.promises.mkdir(dirPath, { recursive: true });

    const session: UploadSession = {
      uploadId,
      dirPath,
      filename: cleanName,
      mimeType: inferMimeType(cleanName, input.mimeType),
      category: (input.category ?? '').trim() || (inferMimeType(cleanName, input.mimeType).startsWith('video/') ? 'video' : 'general'),
      tags: Array.isArray(input.tags) ? input.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      description: (input.description ?? '').trim(),
      totalChunks: input.totalChunks,
      chunkSizes: new Map<number, number>(),
      totalBytes: 0,
      createdAtMs: Date.now(),
    };

    this.sessions.set(uploadId, session);
    return {
      uploadId,
      chunkSizeBytes: CHUNK_SIZE,
      maxUploadMb: Math.floor(this.maxUploadBytes / (1024 * 1024)),
    };
  }

  async appendChunk(
    uploadId: string,
    index: number,
    base64: string
  ): Promise<{ uploadId: string; index: number; receivedBytes: number; totalBytes: number }> {
    const session = this.sessions.get(uploadId);
    if (!session) {
      throw new Error(`Unknown or expired uploadId "${uploadId}"`);
    }
    if (!Number.isInteger(index) || index < 0 || index >= 2000) {
      throw new Error(`Chunk index ${index} out of bounds (expected integer 0..1999)`);
    }

    const buf = Buffer.from(base64, 'base64');
    if (buf.length > MAX_CHUNK_BYTES) {
      throw new Error(`Chunk ${index} exceeds maximum chunk payload (${MAX_CHUNK_BYTES} bytes)`);
    }

    const prevSize = session.chunkSizes.get(index) ?? 0;
    const nextTotal = session.totalBytes - prevSize + buf.length;
    if (nextTotal > this.maxUploadBytes) {
      throw new Error(`Upload exceeds maximum allowed size of ${Math.floor(this.maxUploadBytes / (1024 * 1024))} MB`);
    }

    const partPath = path.resolve(session.dirPath, `part.${index}`);
    if (!partPath.startsWith(session.dirPath + path.sep)) {
      throw new Error('Invalid chunk path');
    }

    await fs.promises.writeFile(partPath, buf);
    session.chunkSizes.set(index, buf.length);
    session.totalBytes = nextTotal;

    return {
      uploadId,
      index,
      receivedBytes: buf.length,
      totalBytes: session.totalBytes,
    };
  }

  async finishUpload(
    store: AssetStore,
    uploadId: string,
    expectedSha256?: string
  ): Promise<AssetMetadata & { chunkCount: number }> {
    const session = this.sessions.get(uploadId);
    if (!session) {
      throw new Error(`Unknown or expired uploadId "${uploadId}"`);
    }

    try {
      const count = session.chunkSizes.size;
      if (count === 0) {
        throw new Error('Cannot finish upload with zero chunks');
      }
      if (session.totalChunks !== undefined && count !== session.totalChunks) {
        throw new Error(`Expected ${session.totalChunks} chunks, received ${count}`);
      }

      for (let i = 0; i < count; i++) {
        if (!session.chunkSizes.has(i)) {
          throw new Error(`Missing chunk index ${i}`);
        }
      }

      const assembledPath = path.resolve(session.dirPath, 'assembled.bin');
      if (!assembledPath.startsWith(session.dirPath + path.sep)) {
        throw new Error('Invalid assembled file path');
      }

      const hash = crypto.createHash('sha256');
      const writeStream = fs.createWriteStream(assembledPath);

      try {
        for (let i = 0; i < count; i++) {
          const partPath = path.resolve(session.dirPath, `part.${i}`);
          const data = await fs.promises.readFile(partPath);
          hash.update(data);
          if (!writeStream.write(data)) {
            await new Promise<void>((resolve, reject) => {
              writeStream.once('drain', resolve);
              writeStream.once('error', reject);
            });
          }
        }
        await new Promise<void>((resolve, reject) => {
          writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
        });
      } catch (err) {
        writeStream.destroy();
        throw err;
      }

      const actualSha256 = hash.digest('hex');
      if (expectedSha256 && expectedSha256.trim().toLowerCase() !== actualSha256) {
        throw new Error(`SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256}`);
      }

      const created = await store.createAsset({
        tempFilePath: assembledPath,
        filename: session.filename,
        mimeType: session.mimeType,
        category: session.category,
        tags: session.tags,
        description: session.description,
      });

      return {
        ...created,
        chunkCount: computeChunkCount(created.sizeBytes),
      };
    } finally {
      this.sessions.delete(uploadId);
      await fs.promises.rm(session.dirPath, { recursive: true, force: true }).catch(() => {});
    }
  }

  async saveDirectBase64(
    store: AssetStore,
    input: {
      filename: string;
      base64: string;
      mimeType?: string;
      category?: string;
      tags?: string[];
      description?: string;
    }
  ): Promise<AssetMetadata & { chunkCount: number }> {
    const cleanName = path.basename(input.filename.trim() || 'video.mp4');
    const buf = Buffer.from(input.base64, 'base64');
    if (buf.length > this.maxUploadBytes) {
      throw new Error(`File exceeds maximum allowed size of ${Math.floor(this.maxUploadBytes / (1024 * 1024))} MB`);
    }

    const tempDir = await fs.promises.mkdtemp(path.join(this.baseDir, 'direct-'));
    const tempFile = path.join(tempDir, 'asset.bin');
    try {
      await fs.promises.writeFile(tempFile, buf);
      const mime = inferMimeType(cleanName, input.mimeType);
      const created = await store.createAsset({
        tempFilePath: tempFile,
        filename: cleanName,
        mimeType: mime,
        category: (input.category ?? '').trim() || (mime.startsWith('video/') ? 'video' : 'general'),
        tags: Array.isArray(input.tags) ? input.tags.map((t) => String(t).trim()).filter(Boolean) : [],
        description: (input.description ?? '').trim(),
      });

      return {
        ...created,
        chunkCount: computeChunkCount(created.sizeBytes),
      };
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export { pipeline };
