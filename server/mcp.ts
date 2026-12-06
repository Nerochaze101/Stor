import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AssetStore } from './storage.ts';
import { computeChunkCount } from './types.ts';

function logToolCall(tool: string, id: string | null, index: number | null, startTimeMs: number, ok: boolean): void {
  const durationMs = Math.round((performance.now() - startTimeMs) * 100) / 100;
  console.log(
    JSON.stringify({
      event: 'mcp_tool_call',
      tool,
      id,
      index,
      durationMs,
      ok,
      timestamp: new Date().toISOString(),
    })
  );
}

export function createMcpServer(store: AssetStore): McpServer {
  const server = new McpServer({
    name: 'asset-store-mcp',
    version: '1.0.0',
  });

  server.registerTool(
    'list_assets',
    {
      description:
        'List stored binary assets with optional filtering by category, tag, or search query, and cursor pagination. Returns plain JSON.',
      inputSchema: {
        category: z.string().optional().describe('Filter by exact category name (case-insensitive)'),
        tag: z.string().optional().describe('Filter by exact tag (case-insensitive)'),
        search: z.string().optional().describe('Search across id, filename, description, category, and tags'),
        limit: z.number().int().min(1).max(200).optional().describe('Max assets per page (default 50, max 200)'),
        cursor: z.string().optional().describe('Pagination cursor returned from a previous list_assets call'),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async ({ category, tag, search, limit, cursor }) => {
      const start = performance.now();
      try {
        const result = await store.listAssets({ category, tag, search, limit, cursor });
        logToolCall('list_assets', null, null, start, true);
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
        };
      } catch (err) {
        logToolCall('list_assets', null, null, start, false);
        const message = err instanceof Error ? err.message : 'Failed to list assets';
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        };
      }
    }
  );

  server.registerTool(
    'get_asset_info',
    {
      description: 'Get the full metadata record for a single asset by its id. Returns plain JSON.',
      inputSchema: {
        id: z.string().min(1).describe('URL-safe asset id'),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async ({ id }) => {
      const start = performance.now();
      try {
        const meta = await store.getAssetMetadata(id);
        if (!meta) {
          logToolCall('get_asset_info', id, null, start, false);
          return {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ error: `Unknown asset id "${id}"` }) }],
          };
        }
        logToolCall('get_asset_info', id, null, start, true);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ...meta,
                chunkCount: computeChunkCount(meta.sizeBytes),
              }),
            },
          ],
        };
      } catch (err) {
        logToolCall('get_asset_info', id, null, start, false);
        const message = err instanceof Error ? err.message : 'Failed to fetch asset metadata';
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        };
      }
    }
  );

  server.registerTool(
    'get_chunk',
    {
      description:
        'Fetch one 768 KiB (786,432 byte) raw chunk of an asset encoded as base64 text. Index starts at 0. Returns plain JSON.',
      inputSchema: {
        id: z.string().min(1).describe('URL-safe asset id'),
        index: z.number().int().min(0).describe('Zero-based chunk index'),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async ({ id, index }) => {
      const start = performance.now();
      try {
        const chunk = await store.readChunk(id, index);
        logToolCall('get_chunk', id, index, start, true);
        return {
          content: [{ type: 'text', text: JSON.stringify(chunk) }],
        };
      } catch (err) {
        logToolCall('get_chunk', id, index, start, false);
        const message = err instanceof Error ? err.message : 'Failed to read chunk';
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        };
      }
    }
  );

  return server;
}
