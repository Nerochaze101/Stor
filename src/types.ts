export type AuthMode = 'env' | 'claimed' | 'unclaimed';

export interface AssetItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  chunkCount: number;
  category: string;
  tags: string[];
  description: string;
  sha256: string;
  createdAt: string;
}

export interface StoreStats {
  backend: 'gcs' | 'local';
  bucketName?: string;
  assetCount: number;
  totalBytes: number;
  chunkSizeBytes: number;
  maxUploadMb: number;
  mcpSecretEnabled: boolean;
}

export interface PublicStoreInfo {
  storageBackend: 'gcs' | 'local';
  bucketName?: string;
  assetCount: number;
  totalBytes: number;
  maxUploadMb: number;
  mcpSecretRequired: boolean;
  chunkSizeBytes: number;
}

export interface AuthStatusResponse {
  mode: AuthMode;
  maxUploadMb: number;
  storageBackend: 'gcs' | 'local';
}

export interface QueuedUpload {
  localId: string;
  file: File;
  category: string;
  tagsText: string;
  description: string;
  status: 'pending' | 'uploading' | 'done' | 'error';
  progress: number;
  uploadedBytes: number;
  errorMessage?: string;
}
