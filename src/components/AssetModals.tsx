import { useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertTriangle, FileUp, X } from 'lucide-react';
import type { AssetItem } from '../types';
import { formatBytes, uploadWithProgress } from '../utils/format';

interface EditMetadataModalProps {
  asset: AssetItem;
  token: string;
  onClose: () => void;
  onSaved: (updated: AssetItem) => void;
}

export function EditMetadataModal({ asset, token, onClose, onSaved }: EditMetadataModalProps) {
  const [filename, setFilename] = useState(asset.filename);
  const [category, setCategory] = useState(asset.category);
  const [tagsText, setTagsText] = useState(asset.tags.join(', '));
  const [description, setDescription] = useState(asset.description);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/assets/${encodeURIComponent(asset.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          filename,
          category,
          tags: tagsText,
          description,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { asset?: AssetItem; error?: string };
      if (!res.ok || !data.asset) {
        setError(data.error || 'Failed to update metadata');
        return;
      }
      onSaved(data.asset);
      onClose();
    } catch {
      setError('Network error while saving metadata');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-modal-title"
    >
      <div className="w-full max-w-lg rounded-t-3xl border border-slate-200 bg-white p-6 sm:rounded-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="edit-modal-title" className="text-lg font-semibold text-slate-900">
              Edit Asset Metadata
            </h2>
            <p className="mt-0.5 font-mono text-xs text-slate-500">{asset.id}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="edit-filename" className="block text-sm font-medium text-slate-700">
              Filename
            </label>
            <input
              id="edit-filename"
              type="text"
              required
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="edit-category" className="block text-sm font-medium text-slate-700">
              Category
            </label>
            <input
              id="edit-category"
              type="text"
              list="asset-category-suggestions"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="edit-tags" className="block text-sm font-medium text-slate-700">
              Tags (comma-separated)
            </label>
            <input
              id="edit-tags"
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="character, rigged, lowpoly"
              className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="edit-description" className="block text-sm font-medium text-slate-700">
              Description
            </label>
            <textarea
              id="edit-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface ReplaceFileModalProps {
  asset: AssetItem;
  token: string;
  maxUploadMb: number;
  onClose: () => void;
  onReplaced: (updated: AssetItem) => void;
}

export function ReplaceFileModal({ asset, token, maxUploadMb, onClose, onReplaced }: ReplaceFileModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setError(null);
    if (file && file.size > maxUploadMb * 1024 * 1024) {
      setError(`File exceeds ${maxUploadMb} MB limit.`);
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;

    setUploading(true);
    setError(null);
    setProgress(0);

    const formData = new FormData();
    formData.append('filename', selectedFile.name);
    formData.append('file', selectedFile);

    try {
      const result = await uploadWithProgress<{ asset: AssetItem }>({
        url: `/api/admin/assets/${encodeURIComponent(asset.id)}/file`,
        method: 'PUT',
        token,
        formData,
        onProgress: (_loaded, _total, percent) => setProgress(percent),
      });
      onReplaced(result.asset);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to replace file');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="replace-modal-title"
    >
      <div className="w-full max-w-lg rounded-t-3xl border border-slate-200 bg-white p-6 sm:rounded-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="replace-modal-title" className="text-lg font-semibold text-slate-900">
              Replace Binary File
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Keeps asset ID <span className="font-mono text-slate-700">{asset.id}</span> and its metadata
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={uploading}
            aria-label="Close modal"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs text-slate-500">Current file</p>
            <p className="mt-0.5 truncate text-sm font-medium text-slate-900">{asset.filename}</p>
            <p className="mt-0.5 font-mono text-xs tabular-nums text-slate-500">
              {formatBytes(asset.sizeBytes)} · {asset.chunkCount} chunks
            </p>
          </div>

          <div>
            <label
              htmlFor="replace-file-input"
              className="flex min-h-[56px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
              <span>{selectedFile ? selectedFile.name : 'Select replacement file'}</span>
            </label>
            <input
              id="replace-file-input"
              type="file"
              onChange={handleFileChange}
              disabled={uploading}
              className="sr-only"
            />
            {selectedFile && (
              <p className="mt-1.5 font-mono text-xs tabular-nums text-slate-500">
                New size: {formatBytes(selectedFile.size)}
              </p>
            )}
          </div>

          {uploading && (
            <div>
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>Uploading replacement...</span>
                <span className="font-mono tabular-nums">{progress}%</span>
              </div>
              <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div className="h-full bg-blue-700 transition-all duration-150" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={uploading}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedFile || uploading}
              className="min-h-[44px] rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
            >
              {uploading ? 'Replacing...' : 'Replace File'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface DeleteConfirmModalProps {
  asset: AssetItem;
  token: string;
  onClose: () => void;
  onDeleted: (id: string) => void;
}

export function DeleteConfirmModal({ asset, token, onClose, onDeleted }: DeleteConfirmModalProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/assets/${encodeURIComponent(asset.id)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Failed to delete asset');
        return;
      }
      onDeleted(asset.id);
      onClose();
    } catch {
      setError('Network error while deleting asset');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-modal-title"
    >
      <div className="w-full max-w-md rounded-t-3xl border border-slate-200 bg-white p-6 sm:rounded-2xl">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-red-200 bg-red-50 text-red-700">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="delete-modal-title" className="text-lg font-semibold text-slate-900">
              Delete Asset
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              This permanently removes the binary file and metadata record from storage.
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          <p className="truncate text-sm font-semibold text-slate-900">{asset.filename}</p>
          <p className="mt-0.5 font-mono text-xs text-slate-500">
            {asset.id} · {formatBytes(asset.sizeBytes)}
          </p>
        </div>

        {error && (
          <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={deleting}
            className="min-h-[44px] rounded-lg bg-red-600 px-5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60 cursor-pointer"
          >
            {deleting ? 'Deleting...' : 'Confirm Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
