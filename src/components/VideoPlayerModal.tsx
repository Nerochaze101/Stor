import { useCallback, useEffect, useState } from 'react';
import { Download, RotateCcw, X } from 'lucide-react';
import type { AssetItem } from '../types';
import { formatBytes, formatDate } from '../utils/format';

interface VideoPlayerModalProps {
  asset: AssetItem;
  token: string;
  onClose: () => void;
}

export function VideoPlayerModal({ asset, token, onClose }: VideoPlayerModalProps) {
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadStreamToken = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/assets/${encodeURIComponent(asset.id)}/stream-token`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = (await res.json().catch(() => ({}))) as {
        streamUrl?: string;
        downloadUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.streamUrl) {
        setError(data.error || 'Failed to prepare video stream');
        return;
      }
      setStreamUrl(data.streamUrl);
      setDownloadUrl(data.downloadUrl ?? data.streamUrl);
    } catch {
      setError('Network error while preparing video stream');
    } finally {
      setLoading(false);
    }
  }, [asset.id, token]);

  useEffect(() => {
    loadStreamToken();
  }, [loadStreamToken]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="video-modal-title"
    >
      <div className="w-full max-w-4xl rounded-t-3xl border border-slate-200 bg-white p-5 sm:rounded-2xl sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="video-modal-title" className="truncate text-lg font-semibold text-slate-900">
              {asset.filename}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              <span>{asset.category}</span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">{formatBytes(asset.sizeBytes)}</span>
              <span aria-hidden="true"> · </span>
              <span>{formatDate(asset.createdAt)}</span>
              {asset.tags.length > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>{asset.tags.join(' · ')}</span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close video player"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
          {loading ? (
            <div className="flex aspect-video w-full items-center justify-center text-sm text-slate-300">
              Loading video stream...
            </div>
          ) : error || !streamUrl ? (
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="text-sm text-red-300">{error || 'Unable to load video'}</p>
              <button
                type="button"
                onClick={loadStreamToken}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-white px-4 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          ) : (
            <video
              key={streamUrl}
              src={streamUrl}
              controls
              autoPlay
              playsInline
              preload="metadata"
              onError={() => setError('Browser could not decode this video format or stream interrupted.')}
              className="aspect-video max-h-[65vh] w-full bg-black"
            />
          )}
        </div>

        {asset.description && (
          <p className="mt-3 text-sm text-slate-600">{asset.description}</p>
        )}

        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span className="truncate font-mono text-xs text-slate-500">
            ID: {asset.id} · SHA-256: {asset.sha256.slice(0, 16)}…
          </span>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {downloadUrl && (
              <a
                href={downloadUrl}
                download={asset.filename}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Download
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
