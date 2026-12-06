import { useState } from 'react';
import { ArrowRight, Check, Copy, HardDrive, Layers, Server } from 'lucide-react';
import type { PublicStoreInfo } from '../types';
import { formatBytes } from '../utils/format';

interface OverviewPageProps {
  info: PublicStoreInfo | null;
  loading: boolean;
  onNavigateAdmin: () => void;
}

export function OverviewPage({ info, loading, onNavigateAdmin }: OverviewPageProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedOpenApi, setCopiedOpenApi] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const connectorUrl = info?.mcpSecretRequired
    ? `${origin}/mcp/<MCP_SECRET>`
    : `${origin}/mcp`;
  const openApiUrl = `${origin}/openapi.json`;

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(connectorUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard blocked in some iframe contexts
    }
  };

  const handleCopyOpenApi = async () => {
    try {
      await navigator.clipboard.writeText(openApiUrl);
      setCopiedOpenApi(true);
      setTimeout(() => setCopiedOpenApi(false), 2000);
    } catch {
      // Clipboard blocked in some iframe contexts
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
      <section className="grid gap-8 lg:grid-cols-12 lg:items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div>
            <p className="text-sm font-medium text-blue-700">Universal AI &amp; MCP Asset Store</p>
            <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
              Chunked binary asset delivery for AI
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600">
              Store 3D models, textures, audio stems, reference images, and project rules in Google Cloud Storage or
              local disk. Works with Claude, ChatGPT (MCP &amp; Custom GPT Actions), Cursor, and custom agents via 768 KiB
              chunk streaming and video upload-back.
            </p>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={onNavigateAdmin}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Admin Console
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <a
              href="#connector"
              className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Connector Setup
            </a>
          </div>
        </div>

        <div
          id="connector"
          className="lg:col-span-5 flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 sm:p-8"
        >
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Connect Claude, ChatGPT &amp; Any AI</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Use the MCP URL for Claude, ChatGPT MCP, or Cursor—or import the OpenAPI URL into ChatGPT Custom GPT
              Actions.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <p className="mb-1 text-xs font-medium text-slate-600">
                  MCP Server URL (Claude · ChatGPT MCP · Cursor)
                </p>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <code className="block truncate font-mono text-xs text-slate-800">
                      {connectorUrl}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopyUrl}
                      aria-label="Copy MCP connector URL"
                      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <p className="mb-1 text-xs font-medium text-slate-600">
                  OpenAPI 3.1 Schema (ChatGPT Custom GPT Actions)
                </p>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <code className="block truncate font-mono text-xs text-slate-800">
                      {openApiUrl}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopyOpenApi}
                      aria-label="Copy OpenAPI schema URL"
                      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedOpenApi ? (
                        <>
                          <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {info?.mcpSecretRequired ? (
              <p className="mt-3 text-xs leading-relaxed text-amber-800">
                Shared secret protection is active. Claude uses <span className="font-mono">/mcp/&lt;MCP_SECRET&gt;</span>
                ; ChatGPT Actions and Bearer MCP clients use{' '}
                <span className="font-mono">Authorization: Bearer &lt;MCP_SECRET&gt;</span>.
              </p>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-slate-500">
                Optional: set <span className="font-mono">MCP_SECRET</span> in your server environment to protect both
                MCP (<span className="font-mono">/mcp/&lt;secret&gt;</span> or Bearer) and OpenAPI (
                <span className="font-mono">/api/ai/*</span>) routes.
              </p>
            )}
          </div>

          <div className="mt-6 border-t border-slate-100 pt-4 text-xs text-slate-500">
            <div className="flex items-center justify-between gap-2">
              <span>MCP Transport</span>
              <span className="font-mono text-slate-700">Streamable HTTP (POST · GET · DELETE)</span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span>REST / OpenAPI</span>
              <span className="font-mono text-slate-700">GET /openapi.json · /api/ai/*</span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span>Health Endpoint</span>
              <span className="font-mono text-slate-700">GET /healthz</span>
            </div>
          </div>
        </div>
      </section>

      <section className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Stored Assets</span>
            <Layers className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {loading ? '—' : info?.assetCount ?? 0}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Storage Used</span>
            <HardDrive className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {loading ? '—' : formatBytes(info?.totalBytes ?? 0)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Raw Chunk Size</span>
            <Server className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            768 KiB
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Storage Backend</span>
            <HardDrive className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <p className="mt-2 text-lg font-semibold text-slate-900">
            {loading ? '—' : info?.storageBackend === 'gcs' ? 'Cloud Storage' : 'Local ./data'}
          </p>
          {info?.bucketName && (
            <p className="mt-0.5 truncate font-mono text-xs text-slate-500">{info.bucketName}</p>
          )}
        </div>
      </section>

      <section id="tools" className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
          <h2 className="text-xl font-semibold text-slate-900">AI Tools &amp; OpenAPI Endpoints</h2>
          <p className="text-xs text-slate-500">
            Available via MCP tools and OpenAPI REST endpoints (/api/ai/*) for Claude, ChatGPT, and other AIs
          </p>
        </div>

        <div className="mt-6 divide-y divide-slate-100">
          <div className="py-4 first:pt-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="font-mono text-sm font-semibold text-slate-900">get_rules · get_text_asset</h3>
              <span className="text-xs text-slate-500">
                GET /api/ai/rules · GET /api/ai/assets/:id/text
              </span>
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              Delivers active project rules (and embeds them in MCP server instructions) so Claude, ChatGPT, and other
              AI tools follow your exact guidelines before generating scenes or videos.
            </p>
          </div>

          <div className="py-4">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="font-mono text-sm font-semibold text-slate-900">list_assets</h3>
              <span className="text-xs text-slate-500">
                GET /api/ai/assets · category · tag · search · limit (default 50) · cursor
              </span>
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              Returns paginated asset summaries including id, filename, mimeType, sizeBytes, chunkCount, category,
              tags, description, and sha256.
            </p>
          </div>

          <div className="py-4">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="font-mono text-sm font-semibold text-slate-900">get_asset_info</h3>
              <span className="text-xs text-slate-500">GET /api/ai/assets/:id</span>
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              Returns the complete metadata record and chunk count for a single asset.
            </p>
          </div>

          <div className="py-4">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="font-mono text-sm font-semibold text-slate-900">get_chunk</h3>
              <span className="text-xs text-slate-500">GET /api/ai/assets/:id/chunks/:index (0-based integer)</span>
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              Reads a 786,432-byte range directly from storage and returns base64 text (~1 MiB per response) for
              client or browser reassembly.
            </p>
          </div>

          <div className="py-4">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="font-mono text-sm font-semibold text-slate-900">
                start_upload · upload_chunk · finish_upload
              </h3>
              <span className="text-xs text-slate-500">POST /api/ai/uploads/start · chunks/:index · finish</span>
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              Uploads generated videos or large files from Claude, ChatGPT, or an AI-built web app back into storage
              in chunks so they appear in the Admin Dashboard ready to play.
            </p>
          </div>

          <div className="py-4 last:pb-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="font-mono text-sm font-semibold text-slate-900">
                save_asset · POST /api/ai/assets · POST /mcp/upload
              </h3>
              <span className="text-xs text-slate-500">Single-call base64 or multipart FormData video upload</span>
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              Saves smaller videos in one call via base64, or accepts direct multipart video uploads from any
              AI-generated web page.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
