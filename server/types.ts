export const CHUNK_SIZE = 786432; // 768 KiB -> ~1,048,576 chars base64 (1 MiB)

export interface AssetMetadata {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  category: string;
  tags: string[];
  description: string;
  createdAt: string;
}

export interface AssetListItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  chunkCount: number;
  category: string;
  tags: string[];
  description: string;
  sha256: string;
  createdAt?: string;
}

export interface ListAssetsFilter {
  category?: string;
  tag?: string;
  search?: string;
  limit?: number;
  cursor?: string;
}

export interface ListAssetsResult {
  assets: AssetListItem[];
  nextCursor?: string;
}

export interface ChunkResult {
  id: string;
  index: number;
  chunkCount: number;
  base64: string;
}

export interface AdminAuthRecord {
  salt: string;
  hash: string;
  createdAt: string;
}

export function computeChunkCount(sizeBytes: number): number {
  if (sizeBytes <= 0) {
    return 1;
  }
  return Math.ceil(sizeBytes / CHUNK_SIZE);
}
