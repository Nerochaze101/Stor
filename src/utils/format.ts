export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exponent);
  return `${value >= 10 || exponent === 0 ? value.toFixed(exponent === 0 ? 0 : 1) : value.toFixed(2)} ${units[exponent]}`;
}

export function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function suggestCategory(file: File): string {
  const name = file.name.toLowerCase();
  const mime = file.type.toLowerCase();

  if (
    /(rule|instruction|guideline|prompt)/.test(name) ||
    /\.(md|markdown|txt)$/.test(name)
  ) {
    return 'rules';
  }
  if (
    mime.startsWith('video/') ||
    /\.(mp4|webm|mov|m4v|ogv)$/.test(name)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('audio/') ||
    /\.(mp3|wav|ogg|flac|aac|m4a|opus)$/.test(name)
  ) {
    return 'audio';
  }
  if (
    mime.startsWith('image/') ||
    /\.(png|jpg|jpeg|webp|tga|exr|hdr|dds|ktx2|svg)$/.test(name)
  ) {
    return 'texture';
  }
  if (/\.(glb|gltf|fbx|obj|usdz|usd|dae|stl|ply)$/.test(name)) {
    if (/(char|hero|npc|avatar|rig|skeleton|human|monster)/.test(name)) {
      return 'character';
    }
    if (/(env|terrain|level|world|sky|room|building|scene)/.test(name)) {
      return 'environment';
    }
    return 'prop';
  }
  return 'general';
}

export function isVideoAsset(asset: { filename: string; mimeType: string; category?: string }): boolean {
  const mime = asset.mimeType.toLowerCase();
  const name = asset.filename.toLowerCase();
  return mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/.test(name);
}

export interface UploadRequestOptions {
  url: string;
  method: 'POST' | 'PUT';
  token: string;
  formData: FormData;
  onProgress: (loaded: number, total: number, percent: number) => void;
}

export function uploadWithProgress<T>(options: UploadRequestOptions): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(options.method, options.url, true);
    xhr.setRequestHeader('Authorization', `Bearer ${options.token}`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
        options.onProgress(event.loaded, event.total, percent);
      }
    };

    xhr.onload = () => {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(xhr.responseText);
      } catch {
        parsed = null;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(parsed as T);
      } else {
        const errMsg =
          (parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error: unknown }).error === 'string'
            ? (parsed as { error: string }).error
            : null) || `Upload failed with HTTP ${xhr.status}`;
        reject(new Error(errMsg));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading file'));
    };

    xhr.onabort = () => {
      reject(new Error('Upload aborted'));
    };

    xhr.send(options.formData);
  });
}
