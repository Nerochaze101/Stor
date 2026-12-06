import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Storage, type Bucket } from '@google-cloud/storage';
import {
  CHUNK_SIZE,
  computeChunkCount,
  type AdminAuthRecord,
  type AssetListItem,
  type AssetMetadata,
  type ChunkResult,
  type ListAssetsFilter,
  type ListAssetsResult,
} from './types.ts';

const VALID_ID_REGEX = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const ASSETS_PREFIX = 'assets';
const AUTH_FILENAME = '_admin_auth.json';

export interface SaveAssetInput {
  tempFilePath: string;
  filename: string;
  mimeType: string;
  category: string;
  tags: string[];
  description: string;
}

export interface UpdateAssetMetadataInput {
  filename?: string;
  category?: string;
  tags?: string[];
  description?: string;
}

export interface ReplaceAssetFileInput {
  id: string;
  tempFilePath: string;
  filename: string;
  mimeType: string;
}

export interface StoreStats {
  backend: 'gcs' | 'local';
  bucketName?: string;
  assetCount: number;
  totalBytes: number;
}

export function slugifyFilename(filename: string): string {
  const normalized = filename
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');

  const trimmed = normalized.slice(0, 72).replace(/-+$/g, '');
  return trimmed || 'asset';
}

function sanitizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of tags) {
    const val = raw.trim();
    if (!val) continue;
    const key = val.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      clean.push(val);
    }
  }
  return clean;
}

function assertValidId(id: string): void {
  if (!VALID_ID_REGEX.test(id)) {
    throw new Error(`Invalid asset id "${id}"`);
  }
}

async function hashAndSizeFile(filePath: string): Promise<{ sha256: string; sizeBytes: number }> {
  const hash = crypto.createHash('sha256');
  let sizeBytes = 0;

  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk: string | Buffer) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      hash.update(buf);
      sizeBytes += buf.length;
    });
    stream.on('end', () => resolve());
    stream.on('error', (err) => reject(err));
  });

  return {
    sha256: hash.digest('hex'),
    sizeBytes,
  };
}

const EXTENSION_MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.m4a': 'audio/mp4',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.csv': 'text/csv',
};

export function inferMimeType(filename: string, providedMime?: string): string {
  const cleanProvided = (providedMime ?? '').trim();
  if (cleanProvided && cleanProvided !== 'application/octet-stream') {
    return cleanProvided;
  }
  const ext = path.extname(filename).toLowerCase();
  return EXTENSION_MIME_MAP[ext] ?? (cleanProvided || 'application/octet-stream');
}

export class AssetStore {
  readonly backend: 'gcs' | 'local';
  readonly bucketName?: string;
  private readonly localRootDir: string;
  private readonly localAssetsDir: string;
  private readonly bucket: Bucket | null;
  private readonly metadataCache = new Map<string, AssetMetadata>();
  private rulesCache: Array<{ id: string; filename: string; content: string; description: string; sizeBytes: number; createdAt: string }> | null = null;
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  constructor(options?: { bucketName?: string; localDir?: string }) {
    const configuredBucket = (options?.bucketName ?? process.env.BUCKET_NAME ?? '').trim();
    const configuredDataDir = (options?.localDir ?? process.env.DATA_DIR ?? '').trim();
    this.localRootDir = path.resolve(configuredDataDir || path.resolve(process.cwd(), 'data'));
    this.localAssetsDir = path.resolve(this.localRootDir, ASSETS_PREFIX);

    if (configuredBucket) {
      this.backend = 'gcs';
      this.bucketName = configuredBucket;
      const gcsCredentialsRaw = (process.env.GCS_CREDENTIALS_JSON ?? '').trim();
      let gcs: Storage;
      if (gcsCredentialsRaw) {
        const credentials = JSON.parse(gcsCredentialsRaw) as Record<string, unknown>;
        gcs = new Storage({ credentials });
      } else {
        gcs = new Storage();
      }
      this.bucket = gcs.bucket(configuredBucket);
    } else {
      this.backend = 'local';
      this.bucket = null;
    }
  }

  private resolveLocalPath(relativePath: string): string {
    const resolved = path.resolve(this.localRootDir, relativePath);
    if (!resolved.startsWith(this.localRootDir + path.sep)) {
      throw new Error('Invalid storage path');
    }
    return resolved;
  }

  private resolveLocalAssetPath(filename: string): string {
    const resolved = path.resolve(this.localAssetsDir, filename);
    if (!resolved.startsWith(this.localAssetsDir + path.sep)) {
      throw new Error('Invalid asset storage path');
    }
    return resolved;
  }

  private blobObjectKey(id: string): string {
    assertValidId(id);
    return `${ASSETS_PREFIX}/${id}.bin`;
  }

  private metaObjectKey(id: string): string {
    assertValidId(id);
    return `${ASSETS_PREFIX}/${id}.meta.json`;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.loadAllMetadata()
      .then(() => {
        this.initialized = true;
      })
      .catch((err) => {
        this.initPromise = null;
        throw err;
      });

    return this.initPromise;
  }

  private async loadAllMetadata(): Promise<void> {
    this.metadataCache.clear();

    if (this.backend === 'local') {
      await fs.promises.mkdir(this.localAssetsDir, { recursive: true });
      const entries = await fs.promises.readdir(this.localAssetsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.meta.json')) continue;
        const fullPath = this.resolveLocalAssetPath(entry.name);
        try {
          const raw = await fs.promises.readFile(fullPath, 'utf8');
          const parsed = JSON.parse(raw) as AssetMetadata;
          if (parsed && typeof parsed.id === 'string' && VALID_ID_REGEX.test(parsed.id)) {
            this.metadataCache.set(parsed.id, parsed);
          }
        } catch (err) {
          console.error(`Failed to parse local metadata file ${entry.name}:`, err);
        }
      }
      return;
    }

    if (!this.bucket) {
      throw new Error('GCS bucket is not initialized');
    }

    const [files] = await this.bucket.getFiles({ prefix: `${ASSETS_PREFIX}/` });
    const metaFiles = files.filter((f) => f.name.endsWith('.meta.json'));

    await Promise.all(
      metaFiles.map(async (file) => {
        try {
          const [content] = await file.download();
          const parsed = JSON.parse(content.toString('utf8')) as AssetMetadata;
          if (parsed && typeof parsed.id === 'string' && VALID_ID_REGEX.test(parsed.id)) {
            this.metadataCache.set(parsed.id, parsed);
          }
        } catch (err) {
          console.error(`Failed to load GCS metadata ${file.name}:`, err);
        }
      })
    );
  }

  private makeUniqueId(filename: string): string {
    const base = slugifyFilename(filename);
    if (!this.metadataCache.has(base)) {
      return base;
    }
    let counter = 2;
    while (this.metadataCache.has(`${base}-${counter}`)) {
      counter += 1;
    }
    return `${base}-${counter}`;
  }

  private async writeMetadata(meta: AssetMetadata): Promise<void> {
    const json = JSON.stringify(meta, null, 2);
    if (this.backend === 'local') {
      await fs.promises.mkdir(this.localAssetsDir, { recursive: true });
      const metaPath = this.resolveLocalAssetPath(`${meta.id}.meta.json`);
      const tmpMetaPath = `${metaPath}.tmp-${crypto.randomUUID()}`;
      await fs.promises.writeFile(tmpMetaPath, json, 'utf8');
      await fs.promises.rename(tmpMetaPath, metaPath);
    } else {
      if (!this.bucket) throw new Error('GCS bucket not initialized');
      const file = this.bucket.file(this.metaObjectKey(meta.id));
      await file.save(json, {
        contentType: 'application/json',
        resumable: false,
      });
    }
    this.metadataCache.set(meta.id, meta);
  }

  private async writeBlobFromTemp(id: string, tempFilePath: string, mimeType: string): Promise<void> {
    if (this.backend === 'local') {
      await fs.promises.mkdir(this.localAssetsDir, { recursive: true });
      const blobPath = this.resolveLocalAssetPath(`${id}.bin`);
      const tmpDest = `${blobPath}.tmp-${crypto.randomUUID()}`;
      await pipeline(fs.createReadStream(tempFilePath), fs.createWriteStream(tmpDest));
      await fs.promises.rename(tmpDest, blobPath);
      return;
    }

    if (!this.bucket) throw new Error('GCS bucket not initialized');
    const file = this.bucket.file(this.blobObjectKey(id));
    await pipeline(
      fs.createReadStream(tempFilePath),
      file.createWriteStream({
        resumable: false,
        metadata: {
          contentType: mimeType || 'application/octet-stream',
        },
      })
    );
  }

  async createAsset(input: SaveAssetInput): Promise<AssetMetadata> {
    await this.init();
    const id = this.makeUniqueId(input.filename);
    const { sha256, sizeBytes } = await hashAndSizeFile(input.tempFilePath);

    const meta: AssetMetadata = {
      id,
      filename: input.filename,
      mimeType: inferMimeType(input.filename, input.mimeType),
      sizeBytes,
      sha256,
      category: input.category.trim() || 'general',
      tags: sanitizeTags(input.tags),
      description: input.description.trim(),
      createdAt: new Date().toISOString(),
    };

    await this.writeBlobFromTemp(id, input.tempFilePath, meta.mimeType);
    await this.writeMetadata(meta);
    this.rulesCache = null;
    if (meta.category.toLowerCase() === 'rules') {
      await this.getActiveRules();
    }
    return meta;
  }

  async updateMetadata(id: string, updates: UpdateAssetMetadataInput): Promise<AssetMetadata> {
    await this.init();
    assertValidId(id);
    const existing = this.metadataCache.get(id);
    if (!existing) {
      throw new Error(`Asset not found: ${id}`);
    }

    const updated: AssetMetadata = {
      ...existing,
      filename: updates.filename !== undefined ? updates.filename.trim() || existing.filename : existing.filename,
      category: updates.category !== undefined ? updates.category.trim() || 'general' : existing.category,
      tags: updates.tags !== undefined ? sanitizeTags(updates.tags) : existing.tags,
      description: updates.description !== undefined ? updates.description.trim() : existing.description,
    };

    await this.writeMetadata(updated);
    this.rulesCache = null;
    if (existing.category.toLowerCase() === 'rules' || updated.category.toLowerCase() === 'rules') {
      await this.getActiveRules();
    }
    return updated;
  }

  async replaceAssetFile(input: ReplaceAssetFileInput): Promise<AssetMetadata> {
    await this.init();
    assertValidId(input.id);
    const existing = this.metadataCache.get(input.id);
    if (!existing) {
      throw new Error(`Asset not found: ${input.id}`);
    }

    const { sha256, sizeBytes } = await hashAndSizeFile(input.tempFilePath);
    const updated: AssetMetadata = {
      ...existing,
      filename: input.filename.trim() || existing.filename,
      mimeType: inferMimeType(input.filename, input.mimeType),
      sizeBytes,
      sha256,
    };

    await this.writeBlobFromTemp(input.id, input.tempFilePath, updated.mimeType);
    await this.writeMetadata(updated);
    this.rulesCache = null;
    if (updated.category.toLowerCase() === 'rules') {
      await this.getActiveRules();
    }
    return updated;
  }

  async deleteAsset(id: string): Promise<void> {
    await this.init();
    assertValidId(id);
    const existing = this.metadataCache.get(id);
    if (!existing) {
      throw new Error(`Asset not found: ${id}`);
    }

    if (this.backend === 'local') {
      const blobPath = this.resolveLocalAssetPath(`${id}.bin`);
      const metaPath = this.resolveLocalAssetPath(`${id}.meta.json`);
      await Promise.all([
        fs.promises.rm(blobPath, { force: true }),
        fs.promises.rm(metaPath, { force: true }),
      ]);
    } else {
      if (!this.bucket) throw new Error('GCS bucket not initialized');
      await Promise.all([
        this.bucket.file(this.blobObjectKey(id)).delete({ ignoreNotFound: true }),
        this.bucket.file(this.metaObjectKey(id)).delete({ ignoreNotFound: true }),
      ]);
    }

    this.metadataCache.delete(id);
    this.rulesCache = null;
    if (existing.category.toLowerCase() === 'rules') {
      await this.getActiveRules();
    }
  }

  async getAssetMetadata(id: string): Promise<AssetMetadata | null> {
    await this.init();
    if (!VALID_ID_REGEX.test(id)) {
      return null;
    }
    return this.metadataCache.get(id) ?? null;
  }

  async listAssets(filter: ListAssetsFilter = {}): Promise<ListAssetsResult> {
    await this.init();

    const categoryFilter = filter.category?.trim().toLowerCase();
    const tagFilter = filter.tag?.trim().toLowerCase();
    const searchFilter = filter.search?.trim().toLowerCase();

    let items = Array.from(this.metadataCache.values());

    if (categoryFilter) {
      items = items.filter((a) => a.category.toLowerCase() === categoryFilter);
    }

    if (tagFilter) {
      items = items.filter((a) => a.tags.some((t) => t.toLowerCase() === tagFilter));
    }

    if (searchFilter) {
      items = items.filter(
        (a) =>
          a.id.toLowerCase().includes(searchFilter) ||
          a.filename.toLowerCase().includes(searchFilter) ||
          a.description.toLowerCase().includes(searchFilter) ||
          a.category.toLowerCase().includes(searchFilter) ||
          a.tags.some((t) => t.toLowerCase().includes(searchFilter))
      );
    }

    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));

    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
    let offset = 0;
    if (filter.cursor) {
      const decoded = Number.parseInt(Buffer.from(filter.cursor, 'base64url').toString('utf8'), 10);
      if (!Number.isFinite(decoded) || decoded < 0) {
        throw new Error('Invalid pagination cursor');
      }
      offset = decoded;
    }

    const page = items.slice(offset, offset + limit);
    const hasMore = offset + limit < items.length;
    const nextCursor = hasMore ? Buffer.from(String(offset + limit), 'utf8').toString('base64url') : undefined;

    const assets: AssetListItem[] = page.map((a) => ({
      id: a.id,
      filename: a.filename,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      chunkCount: computeChunkCount(a.sizeBytes),
      category: a.category,
      tags: a.tags,
      description: a.description,
      sha256: a.sha256,
    }));

    return nextCursor ? { assets, nextCursor } : { assets };
  }

  async listAllForAdmin(): Promise<AssetListItem[]> {
    await this.init();
    const items = Array.from(this.metadataCache.values()).sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
    );
    return items.map((a) => ({
      id: a.id,
      filename: a.filename,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      chunkCount: computeChunkCount(a.sizeBytes),
      category: a.category,
      tags: a.tags,
      description: a.description,
      sha256: a.sha256,
      createdAt: a.createdAt,
    }));
  }

  async getStats(): Promise<StoreStats> {
    await this.init();
    let totalBytes = 0;
    for (const meta of this.metadataCache.values()) {
      totalBytes += meta.sizeBytes;
    }
    return {
      backend: this.backend,
      bucketName: this.bucketName,
      assetCount: this.metadataCache.size,
      totalBytes,
    };
  }

  async readChunk(id: string, index: number): Promise<ChunkResult> {
    await this.init();
    if (!VALID_ID_REGEX.test(id)) {
      throw new Error(`Unknown asset id "${id}"`);
    }

    const meta = this.metadataCache.get(id);
    if (!meta) {
      throw new Error(`Unknown asset id "${id}"`);
    }

    const chunkCount = computeChunkCount(meta.sizeBytes);
    if (!Number.isInteger(index) || index < 0 || index >= chunkCount) {
      throw new Error(
        `Chunk index ${index} out of range for asset "${id}" (expected integer 0..${chunkCount - 1})`
      );
    }

    if (meta.sizeBytes === 0) {
      return {
        id,
        index,
        chunkCount,
        base64: '',
      };
    }

    const start = index * CHUNK_SIZE;
    const endExclusive = Math.min(start + CHUNK_SIZE, meta.sizeBytes);
    const byteLength = endExclusive - start;

    let chunkBuffer: Buffer;

    if (this.backend === 'local') {
      const blobPath = this.resolveLocalAssetPath(`${id}.bin`);
      const handle = await fs.promises.open(blobPath, 'r');
      try {
        const buffer = Buffer.allocUnsafe(byteLength);
        let totalRead = 0;
        while (totalRead < byteLength) {
          const { bytesRead } = await handle.read(buffer, totalRead, byteLength - totalRead, start + totalRead);
          if (bytesRead === 0) break;
          totalRead += bytesRead;
        }
        chunkBuffer = totalRead === byteLength ? buffer : buffer.subarray(0, totalRead);
      } finally {
        await handle.close();
      }
    } else {
      if (!this.bucket) throw new Error('GCS bucket not initialized');
      const file = this.bucket.file(this.blobObjectKey(id));
      const chunks: Buffer[] = [];
      await new Promise<void>((resolve, reject) => {
        const stream = file.createReadStream({
          start,
          end: endExclusive - 1,
        });
        stream.on('data', (chunk: string | Buffer) => {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        });
        stream.on('end', () => resolve());
        stream.on('error', (err) => reject(err));
      });
      chunkBuffer = Buffer.concat(chunks);
    }

    return {
      id,
      index,
      chunkCount,
      base64: chunkBuffer.toString('base64'),
    };
  }

  createAssetReadStream(id: string, start?: number, end?: number): NodeJS.ReadableStream {
    assertValidId(id);
    if (this.backend === 'local') {
      const blobPath = this.resolveLocalAssetPath(`${id}.bin`);
      if (start !== undefined && end !== undefined) {
        return fs.createReadStream(blobPath, { start, end });
      }
      return fs.createReadStream(blobPath);
    }

    if (!this.bucket) throw new Error('GCS bucket not initialized');
    const file = this.bucket.file(this.blobObjectKey(id));
    if (start !== undefined && end !== undefined) {
      return file.createReadStream({ start, end });
    }
    return file.createReadStream();
  }

  async readAssetText(id: string, maxBytes = 256 * 1024): Promise<string> {
    await this.init();
    assertValidId(id);
    const meta = this.metadataCache.get(id);
    if (!meta) {
      throw new Error(`Unknown asset id "${id}"`);
    }
    if (meta.sizeBytes > maxBytes) {
      throw new Error(
        `Asset "${id}" is ${meta.sizeBytes} bytes, which exceeds the ${maxBytes}-byte text read limit. Use get_chunk instead.`
      );
    }
    if (meta.sizeBytes === 0) {
      return '';
    }

    const stream = this.createAssetReadStream(id, 0, meta.sizeBytes - 1);
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      stream.on('data', (chunk: string | Buffer) => {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      });
      stream.on('end', () => resolve());
      stream.on('error', (err) => reject(err));
    });
    return Buffer.concat(chunks).toString('utf8');
  }

  async getActiveRules(): Promise<
    Array<{ id: string; filename: string; content: string; description: string; sizeBytes: number; createdAt: string }>
  > {
    await this.init();
    if (this.rulesCache) {
      return this.rulesCache;
    }

    const ruleMetas = Array.from(this.metadataCache.values())
      .filter((m) => m.category.trim().toLowerCase() === 'rules')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

    const entries: Array<{
      id: string;
      filename: string;
      content: string;
      description: string;
      sizeBytes: number;
      createdAt: string;
    }> = [];

    for (const meta of ruleMetas) {
      try {
        const content = await this.readAssetText(meta.id, 256 * 1024);
        entries.push({
          id: meta.id,
          filename: meta.filename,
          content,
          description: meta.description,
          sizeBytes: meta.sizeBytes,
          createdAt: meta.createdAt,
        });
      } catch (err) {
        entries.push({
          id: meta.id,
          filename: meta.filename,
          content: `[Unable to read rule file as UTF-8 text: ${err instanceof Error ? err.message : 'too large'}. Fetch via get_chunk(id="${meta.id}").]`,
          description: meta.description,
          sizeBytes: meta.sizeBytes,
          createdAt: meta.createdAt,
        });
      }
    }

    this.rulesCache = entries;
    return entries;
  }

  getCachedRulesSync(): Array<{
    id: string;
    filename: string;
    content: string;
    description: string;
    sizeBytes: number;
    createdAt: string;
  }> {
    return this.rulesCache ?? [];
  }

  async readAdminAuthRecord(): Promise<AdminAuthRecord | null> {
    if (this.backend === 'local') {
      await fs.promises.mkdir(this.localRootDir, { recursive: true });
      const authPath = this.resolveLocalPath(AUTH_FILENAME);
      try {
        const raw = await fs.promises.readFile(authPath, 'utf8');
        return JSON.parse(raw) as AdminAuthRecord;
      } catch {
        return null;
      }
    }

    if (!this.bucket) throw new Error('GCS bucket not initialized');
    const file = this.bucket.file(AUTH_FILENAME);
    try {
      const [exists] = await file.exists();
      if (!exists) return null;
      const [content] = await file.download();
      return JSON.parse(content.toString('utf8')) as AdminAuthRecord;
    } catch {
      return null;
    }
  }

  async writeAdminAuthRecordIfAbsent(record: AdminAuthRecord): Promise<boolean> {
    const json = JSON.stringify(record, null, 2);
    if (this.backend === 'local') {
      await fs.promises.mkdir(this.localRootDir, { recursive: true });
      const authPath = this.resolveLocalPath(AUTH_FILENAME);
      try {
        const fh = await fs.promises.open(authPath, 'wx', 0o600);
        try {
          await fh.writeFile(json, 'utf8');
        } finally {
          await fh.close();
        }
        return true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
          return false;
        }
        throw err;
      }
    }

    if (!this.bucket) throw new Error('GCS bucket not initialized');
    const file = this.bucket.file(AUTH_FILENAME);
    try {
      await file.save(json, {
        contentType: 'application/json',
        resumable: false,
        preconditionOpts: { ifGenerationMatch: 0 },
      });
      return true;
    } catch (err) {
      const status = (err as { code?: number }).code;
      if (status === 412) {
        return false;
      }
      throw err;
    }
  }
}
