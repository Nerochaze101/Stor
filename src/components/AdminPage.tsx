import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Film, HardDrive, Layers, Pencil, Play, RefreshCw, Search, Trash2, FileUp } from 'lucide-react';
import type { AssetItem, AuthMode, AuthStatusResponse, StoreStats } from '../types';
import { formatBytes, formatDate, isVideoAsset } from '../utils/format';
import { AdminAuthGate } from './AdminAuthGate';
import { DeleteConfirmModal, EditMetadataModal, ReplaceFileModal } from './AssetModals';
import { UploadQueuePanel } from './UploadQueuePanel';
import { RulesPanel } from './RulesPanel';
import { VideoPlayerModal } from './VideoPlayerModal';

interface AdminPageProps {
  token: string | null;
  onTokenChange: (token: string | null) => void;
}

export function AdminPage({ token, onTokenChange }: AdminPageProps) {
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [stats, setStats] = useState<StoreStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [playingAsset, setPlayingAsset] = useState<AssetItem | null>(null);
  const [editingAsset, setEditingAsset] = useState<AssetItem | null>(null);
  const [replacingAsset, setReplacingAsset] = useState<AssetItem | null>(null);
  const [deletingAsset, setDeletingAsset] = useState<AssetItem | null>(null);
  const [rulesRefreshTick, setRulesRefreshTick] = useState(0);

  const fetchAuthStatus = useCallback(async () => {
    setAuthError(null);
    try {
      const res = await fetch('/api/admin/auth-status');
      const data = (await res.json()) as AuthStatusResponse;
      if (!res.ok) {
        setAuthError('Failed to check authentication configuration');
        return;
      }
      setAuthMode(data.mode);
    } catch {
      setAuthError('Unable to reach server');
    }
  }, []);

  const fetchAssets = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/admin/assets', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onTokenChange(null);
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        assets?: AssetItem[];
        stats?: StoreStats;
        error?: string;
      };
      if (!res.ok || !data.assets || !data.stats) {
        setLoadError(data.error || 'Failed to load assets');
        return;
      }
      setAssets(data.assets);
      setStats(data.stats);
    } catch {
      setLoadError('Network error while loading assets');
    } finally {
      setLoading(false);
    }
  }, [token, onTokenChange]);

  useEffect(() => {
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  useEffect(() => {
    if (token) {
      fetchAssets();
    }
  }, [token, fetchAssets]);

  useEffect(() => {
    if (!token) return;
    const interval = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        !playingAsset &&
        !editingAsset &&
        !replacingAsset &&
        !deletingAsset
      ) {
        fetchAssets();
      }
    }, 15000);
    return () => window.clearInterval(interval);
  }, [token, playingAsset, editingAsset, replacingAsset, deletingAsset, fetchAssets]);

  const videoAssets = useMemo(() => assets.filter((a) => isVideoAsset(a)), [assets]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const a of assets) {
      if (a.category) set.add(a.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [assets]);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (categoryFilter === '__videos__') {
        if (!isVideoAsset(a)) return false;
      } else if (categoryFilter !== 'all' && a.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        a.id.toLowerCase().includes(q) ||
        a.filename.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [assets, search, categoryFilter]);

  const handleCopyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  if (!token) {
    if (authError) {
      return (
        <div className="mx-auto max-w-md px-4 py-16 text-center">
          <p className="text-sm text-red-700">{authError}</p>
          <button
            type="button"
            onClick={fetchAuthStatus}
            className="mt-4 min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 cursor-pointer"
          >
            Retry
          </button>
        </div>
      );
    }
    if (!authMode) {
      return (
        <div className="mx-auto max-w-md px-4 py-20 text-center text-sm text-slate-500">
          Checking admin access...
        </div>
      );
    }
    return <AdminAuthGate mode={authMode} onAuthenticated={(newToken) => onTokenChange(newToken)} />;
  }

  const maxUploadMb = stats?.maxUploadMb ?? 100;

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Assets</span>
            <Layers className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {stats?.assetCount ?? assets.length}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Storage Used</span>
            <HardDrive className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatBytes(stats?.totalBytes ?? 0)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Storage Backend</p>
          <p className="mt-2 text-lg font-semibold text-slate-900">
            {stats?.backend === 'gcs' ? 'Google Cloud Storage' : 'Local ./data'}
          </p>
          {stats?.bucketName && (
            <p className="mt-0.5 truncate font-mono text-xs text-slate-500">{stats.bucketName}</p>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Upload Limit</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {maxUploadMb} MB
          </p>
        </div>
      </div>

      <UploadQueuePanel
        token={token}
        maxUploadMb={maxUploadMb}
        onUploaded={() => {
          fetchAssets();
          setRulesRefreshTick((t) => t + 1);
        }}
      />

      <RulesPanel
        token={token}
        refreshTrigger={rulesRefreshTick}
        onRulesChanged={() => {
          fetchAssets();
        }}
      />

      {videoAssets.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <Film className="h-4 w-4 text-blue-700" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-slate-900">Videos Ready to Play</h2>
            </div>
            <p className="text-xs text-slate-500">
              {videoAssets.length} {videoAssets.length === 1 ? 'video' : 'videos'} in store · auto-refreshes every 15s
            </p>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {videoAssets.slice(0, 6).map((video) => (
              <div
                key={video.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">{video.filename}</p>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    <span className="font-mono tabular-nums">{formatBytes(video.sizeBytes)}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{formatDate(video.createdAt)}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPlayingAsset(video)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Play
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Stored Assets</h2>
            <p className="text-xs text-slate-500">
              Showing {filteredAssets.length} of {assets.length} records
            </p>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search id, file, tag..."
                aria-label="Search stored assets"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none sm:w-56"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter by category"
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
            >
              <option value="all">All categories</option>
              {videoAssets.length > 0 && <option value="__videos__">Videos only ({videoAssets.length})</option>}
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={fetchAssets}
              disabled={loading}
              aria-label="Refresh assets"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {loadError && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {loadError}
          </div>
        )}

        {loading && assets.length === 0 ? (
          <div className="mt-6 space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-xl bg-slate-100" />
            ))}
          </div>
        ) : filteredAssets.length === 0 ? (
          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50/60 px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-800">
              {assets.length === 0 ? 'No assets uploaded yet' : 'No matching assets found'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {assets.length === 0
                ? 'Choose one or more files above to upload your first binary asset.'
                : 'Adjust your search query or category filter.'}
            </p>
          </div>
        ) : (
          <>
            <div className="mt-5 hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-3 pr-4">Asset</th>
                    <th className="px-4 py-3">Category &amp; Tags</th>
                    <th className="px-4 py-3 text-right">Size</th>
                    <th className="px-4 py-3 text-right">Chunks</th>
                    <th className="px-4 py-3">SHA-256</th>
                    <th className="py-3 pl-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAssets.map((asset) => (
                    <tr key={asset.id} className="hover:bg-slate-50/80">
                      <td className="py-3.5 pr-4 align-top">
                        <div className="font-medium text-slate-900">{asset.filename}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-slate-500">
                          <span>{asset.id}</span>
                          <button
                            type="button"
                            onClick={() => handleCopyId(asset.id)}
                            aria-label={`Copy ID ${asset.id}`}
                            className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 cursor-pointer"
                          >
                            {copiedId === asset.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                        {asset.description && (
                          <p className="mt-1 max-w-xs truncate text-xs text-slate-500">{asset.description}</p>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <div className="text-sm font-medium text-slate-800">{asset.category}</div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {asset.tags.length > 0 ? asset.tags.join(' · ') : 'No tags'}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-400">{formatDate(asset.createdAt)}</div>
                      </td>

                      <td className="px-4 py-3.5 text-right align-top font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatBytes(asset.sizeBytes)}
                      </td>

                      <td className="px-4 py-3.5 text-right align-top font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {asset.chunkCount}
                      </td>

                      <td className="px-4 py-3.5 align-top font-mono text-xs text-slate-500 whitespace-nowrap">
                        {asset.sha256.slice(0, 12)}…
                      </td>

                      <td className="py-3.5 pl-4 text-right align-top whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {isVideoAsset(asset) && (
                            <button
                              type="button"
                              onClick={() => setPlayingAsset(asset)}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-blue-700 px-2.5 text-xs font-semibold text-white hover:bg-blue-800 cursor-pointer"
                            >
                              <Play className="h-3.5 w-3.5" aria-hidden="true" />
                              Play
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditingAsset(asset)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setReplacingAsset(asset)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                            Replace
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingAsset(asset)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 divide-y divide-slate-200 border-t border-slate-200 md:hidden">
              {filteredAssets.map((asset) => (
                <div key={asset.id} className="py-4 first:pt-4 last:pb-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-900">{asset.filename}</p>
                      <p className="mt-0.5 truncate font-mono text-xs text-slate-500">{asset.id}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyId(asset.id)}
                      aria-label={`Copy ID ${asset.id}`}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 cursor-pointer"
                    >
                      {copiedId === asset.id ? (
                        <Check className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <p className="mt-2 text-xs text-slate-600">
                    <span className="font-medium text-slate-800">{asset.category}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">{formatBytes(asset.sizeBytes)}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">{asset.chunkCount} chunks</span>
                  </p>

                  {asset.tags.length > 0 && (
                    <p className="mt-1 text-xs text-slate-500">{asset.tags.join(' · ')}</p>
                  )}

                  {asset.description && (
                    <p className="mt-1 text-xs text-slate-500">{asset.description}</p>
                  )}

                  <div className={`mt-3 grid gap-2 ${isVideoAsset(asset) ? 'grid-cols-2' : 'grid-cols-3'}`}>
                    {isVideoAsset(asset) && (
                      <button
                        type="button"
                        onClick={() => setPlayingAsset(asset)}
                        className="col-span-2 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Play Video
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingAsset(asset)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplacingAsset(asset)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingAsset(asset)}
                      className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer ${
                        isVideoAsset(asset) ? 'col-span-2' : ''
                      }`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {playingAsset && (
        <VideoPlayerModal
          asset={playingAsset}
          token={token}
          onClose={() => setPlayingAsset(null)}
        />
      )}

      {editingAsset && (
        <EditMetadataModal
          asset={editingAsset}
          token={token}
          onClose={() => setEditingAsset(null)}
          onSaved={() => fetchAssets()}
        />
      )}

      {replacingAsset && (
        <ReplaceFileModal
          asset={replacingAsset}
          token={token}
          maxUploadMb={maxUploadMb}
          onClose={() => setReplacingAsset(null)}
          onReplaced={() => fetchAssets()}
        />
      )}

      {deletingAsset && (
        <DeleteConfirmModal
          asset={deletingAsset}
          token={token}
          onClose={() => setDeletingAsset(null)}
          onDeleted={() => fetchAssets()}
        />
      )}
    </main>
  );
}
