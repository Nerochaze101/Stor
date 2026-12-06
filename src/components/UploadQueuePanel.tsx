import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { CheckCircle2, FileUp, RotateCcw, Upload, X, AlertCircle } from 'lucide-react';
import type { AssetItem, QueuedUpload } from '../types';
import { formatBytes, suggestCategory, uploadWithProgress } from '../utils/format';

const CATEGORY_SUGGESTIONS = ['rules', 'video', 'character', 'prop', 'environment', 'audio', 'texture', 'general'];

interface UploadQueuePanelProps {
  token: string;
  maxUploadMb: number;
  onUploaded: (asset: AssetItem) => void;
}

export function UploadQueuePanel({ token, maxUploadMb, onUploaded }: UploadQueuePanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [queue, setQueue] = useState<QueuedUpload[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadingAll, setUploadingAll] = useState(false);

  const enqueueFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const maxBytes = maxUploadMb * 1024 * 1024;
    const items: QueuedUpload[] = Array.from(fileList).map((file) => {
      const tooLarge = file.size > maxBytes;
      return {
        localId: `${file.name}-${file.size}-${crypto.randomUUID()}`,
        file,
        category: suggestCategory(file),
        tagsText: '',
        description: '',
        status: tooLarge ? 'error' : 'pending',
        progress: 0,
        uploadedBytes: 0,
        errorMessage: tooLarge ? `Exceeds ${maxUploadMb} MB upload limit` : undefined,
      };
    });
    setQueue((prev) => [...prev, ...items]);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    enqueueFiles(e.target.files);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    enqueueFiles(e.dataTransfer.files);
  };

  const updateItem = (localId: string, patch: Partial<QueuedUpload>) => {
    setQueue((prev) => prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item)));
  };

  const removeItem = (localId: string) => {
    setQueue((prev) => prev.filter((item) => item.localId !== localId));
  };

  const uploadSingle = async (item: QueuedUpload) => {
    updateItem(item.localId, { status: 'uploading', progress: 0, uploadedBytes: 0, errorMessage: undefined });
    const formData = new FormData();
    formData.append('category', item.category.trim() || 'general');
    formData.append('tags', item.tagsText);
    formData.append('description', item.description.trim());
    formData.append('file', item.file);

    try {
      const result = await uploadWithProgress<{ asset: AssetItem }>({
        url: '/api/admin/assets',
        method: 'POST',
        token,
        formData,
        onProgress: (loaded, _total, percent) => {
          updateItem(item.localId, { uploadedBytes: loaded, progress: percent });
        },
      });
      updateItem(item.localId, { status: 'done', progress: 100, uploadedBytes: item.file.size });
      onUploaded(result.asset);
    } catch (err) {
      updateItem(item.localId, {
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'Upload failed',
      });
    }
  };

  const handleUploadAll = async () => {
    const pendingItems = queue.filter((q) => q.status === 'pending');
    if (pendingItems.length === 0) return;
    setUploadingAll(true);
    try {
      for (const item of pendingItems) {
        await uploadSingle(item);
      }
    } finally {
      setUploadingAll(false);
    }
  };

  const clearCompleted = () => {
    setQueue((prev) => prev.filter((item) => item.status !== 'done'));
  };

  const pendingCount = queue.filter((q) => q.status === 'pending').length;
  const doneCount = queue.filter((q) => q.status === 'done').length;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Upload Assets</h2>
          <p className="text-xs text-slate-500">
            Select one or multiple files of any type · Max {maxUploadMb} MB per file
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {doneCount > 0 && (
            <button
              type="button"
              onClick={clearCompleted}
              className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              Clear Completed ({doneCount})
            </button>
          )}
          {pendingCount > 0 && (
            <button
              type="button"
              onClick={handleUploadAll}
              disabled={uploadingAll}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              {uploadingAll ? 'Uploading...' : `Upload ${pendingCount} ${pendingCount === 1 ? 'File' : 'Files'}`}
            </button>
          )}
        </div>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-7 text-center transition-colors ${
          isDragging ? 'border-blue-600 bg-blue-50/50' : 'border-slate-300 bg-slate-50/60'
        }`}
      >
        <FileUp className="h-6 w-6 text-slate-400" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-slate-700">
          Drop 3D models, textures, audio, or any binary files here
        </p>
        <p className="mt-1 text-xs text-slate-500">Or choose files directly from your phone or computer</p>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={handleFileChange}
          className="sr-only"
          aria-label="Choose files to upload"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-100 cursor-pointer"
        >
          Choose Files
        </button>
      </div>

      <datalist id="asset-category-suggestions">
        {CATEGORY_SUGGESTIONS.map((cat) => (
          <option key={cat} value={cat} />
        ))}
      </datalist>

      {queue.length > 0 && (
        <div className="mt-5 divide-y divide-slate-200 border-t border-slate-200">
          {queue.map((item) => {
            const isEditable = item.status === 'pending' || item.status === 'error';
            return (
              <div key={item.localId} className="py-4 first:pt-4 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900">{item.file.name}</p>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-slate-500">
                      {formatBytes(item.file.size)} · {Math.max(1, Math.ceil(item.file.size / 786432))} chunks ·{' '}
                      {item.file.type || 'application/octet-stream'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.status === 'done' && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        Uploaded
                      </span>
                    )}
                    {item.status === 'error' && (
                      <button
                        type="button"
                        onClick={() => uploadSingle(item)}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        Retry
                      </button>
                    )}
                    {item.status !== 'uploading' && (
                      <button
                        type="button"
                        onClick={() => removeItem(item.localId)}
                        aria-label={`Remove ${item.file.name} from queue`}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {isEditable && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Category</label>
                      <input
                        type="text"
                        list="asset-category-suggestions"
                        value={item.category}
                        onChange={(e) => updateItem(item.localId, { category: e.target.value })}
                        placeholder="character, prop, audio..."
                        className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">
                        Tags (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={item.tagsText}
                        onChange={(e) => updateItem(item.localId, { tagsText: e.target.value })}
                        placeholder="rigged, lowpoly, hero"
                        className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Description</label>
                      <input
                        type="text"
                        value={item.description}
                        onChange={(e) => updateItem(item.localId, { description: e.target.value })}
                        placeholder="Optional short note"
                        className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {(item.status === 'uploading' || item.status === 'done') && (
                  <div className="mt-3">
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span>{item.status === 'done' ? 'Transfer complete' : 'Uploading...'}</span>
                      <span className="font-mono tabular-nums">
                        {item.progress}% ({formatBytes(item.uploadedBytes)} / {formatBytes(item.file.size)})
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full transition-all duration-150 ${
                          item.status === 'done' ? 'bg-emerald-600' : 'bg-blue-700'
                        }`}
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                  </div>
                )}

                {item.status === 'error' && item.errorMessage && (
                  <div className="mt-2 flex items-center gap-1.5 text-xs text-red-700">
                    <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.errorMessage}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
