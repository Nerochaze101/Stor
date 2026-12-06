import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AssetStore } from './storage.ts';
import { computeChunkCount } from './types.ts';
import type { McpUploadManager } from './uploadSessions.ts';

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

function buildServerInstructions(store: AssetStore): string {
  const rules = store.getCachedRulesSync();
  const lines = [
    'MANDATORY WORKFLOW FOR ALL AI ASSISTANTS (Claude, ChatGPT, Cursor, custom agents):',
    '1. Always call get_rules first before planning, generating code, composing scenes, or rendering videos, and strictly follow every project rule returned.',
    '2. Use list_assets, get_asset_info, get_text_asset, and get_chunk (768 KiB base64 chunks) to inspect and retrieve stored assets.',
    '3. Whenever you generate a video, send it back to the Admin Dashboard using start_upload -> upload_chunk -> finish_upload (or save_asset for small files, or POST /mcp/upload from a browser app) with category "video".',
  ];

  if (rules.length > 0) {
    lines.push('', 'ACTIVE PROJECT RULES (YOU MUST FOLLOW THESE STRICTLY):');
    let budget = 16000;
    for (const rule of rules) {
      const header = `\n--- ${rule.filename} (id: ${rule.id}) ---\n`;
      const body = rule.content.slice(0, Math.max(0, budget - header.length));
      if (!body) break;
      lines.push(header + body);
      budget -= header.length + body.length;
      if (budget <= 0) break;
    }
  }

  return lines.join('\n');
}

export function createMcpServer(store: AssetStore, uploadManager: McpUploadManager): McpServer {
  const server = new McpServer(
    {
      name: 'asset-store-mcp',
      version: '1.0.0',
    },
    {
      instructions: buildServerInstructions(store),
    }
  );

  server.registerTool(
    'get_rules',
    {
      description:
        'REQUIRED FIRST CALL: Fetch all active project rules and instructions uploaded by the admin (category="rules"). You MUST read and strictly follow every rule returned before generating scenes, code, or videos.',
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
      },
    },
    async () => {
      const start = performance.now();
      try {
        const rules = await store.getActiveRules();
        logToolCall('get_rules', null, null, start, true);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                rulesCount: rules.length,
                enforced: true,
                rules,
                instruction:
                  rules.length > 0
                    ? 'Strictly follow every rule above throughout this task.'
                    : 'No rules file uploaded yet. Follow the user prompt directly.',
              }),
            },
          ],
        };
      } catch (err) {
        logToolCall('get_rules', null, null, start, false);
        const message = err instanceof Error ? err.message : 'Failed to load rules';
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        };
      }
    }
  );

  server.registerTool(
    'list_assets',
    {
      description:
        'List stored binary assets with optional filtering by category, tag, or search query, and cursor pagination. Always call get_rules first so you follow all project rules. Returns plain JSON.',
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
    'get_text_asset',
    {
      description:
        'Read a small UTF-8 text asset (such as .md, .txt, .json, .yaml rules or configs up to 256 KiB) directly as plain text without base64 decoding.',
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
          logToolCall('get_text_asset', id, null, start, false);
          return {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ error: `Unknown asset id "${id}"` }) }],
          };
        }
        const text = await store.readAssetText(id, 256 * 1024);
        logToolCall('get_text_asset', id, null, start, true);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                id: meta.id,
                filename: meta.filename,
                mimeType: meta.mimeType,
                sizeBytes: meta.sizeBytes,
                text,
              }),
            },
          ],
        };
      } catch (err) {
        logToolCall('get_text_asset', id, null, start, false);
        const message = err instanceof Error ? err.message : 'Failed to read text asset';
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

  server.registerTool(
    'start_upload',
    {
      description:
        'Start a chunked upload session to store a generated video or binary asset back into the Admin Dashboard. Follow with upload_chunk (up to 768 KiB raw bytes per chunk) and finish_upload.',
      inputSchema: {
        filename: z.string().min(1).describe('Target filename, e.g. rendered-scene.mp4 or animation.webm'),
        mimeType: z.string().optional().describe('MIME type such as video/mp4 or video/webm'),
        category: z.string().optional().describe('Asset category (defaults to "video" for video files)'),
        tags: z.array(z.string()).optional().describe('Optional tags such as ["claude-render", "mp4"]'),
        description: z.string().optional().describe('Optional description shown in the admin dashboard'),
        totalChunks: z.number().int().min(1).optional().describe('Optional expected number of chunks'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ filename, mimeType, category, tags, description, totalChunks }) => {
      const start = performance.now();
      try {
        const session = await uploadManager.startUpload({
          filename,
          mimeType,
          category,
          tags,
          description,
          totalChunks,
        });
        logToolCall('start_upload', session.uploadId, null, start, true);
        return {
          content: [{ type: 'text', text: JSON.stringify(session) }],
        };
      } catch (err) {
        logToolCall('start_upload', null, null, start, false);
        const message = err instanceof Error ? err.message : 'Failed to start upload';
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        };
      }
    }
  );

  server.registerTool(
    'upload_chunk',
    {
      description:
        'Upload one base64-encoded chunk for an active uploadId created by start_upload. Index starts at 0.',
      inputSchema: {
        uploadId: z.string().min(1).describe('Upload session ID returned by start_upload'),
        index: z.number().int().min(0).describe('Zero-based chunk index'),
        base64: z.string().describe('Base64-encoded raw bytes for this chunk'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ uploadId, index, base64 }) => {
      const start = performance.now();
      try {
        const res = await uploadManager.appendChunk(uploadId, index, base64);
        logToolCall('upload_chunk', uploadId, index, start, true);
        return {
          content: [{ type: 'text', text: JSON.stringify(res) }],
        };
      } catch (err) {
        logToolCall('upload_chunk', uploadId, index, start, false);
        const message = err instanceof Error ? err.message : 'Failed to upload chunk';
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        };
      }
    }
  );

  server.registerTool(
    'finish_upload',
    {
      description:
        'Assemble uploaded chunks and save the completed video/asset into storage so it appears in the Admin Dashboard.',
      inputSchema: {
        uploadId: z.string().min(1).describe('Upload session ID returned by start_upload'),
        expectedSha256: z.string().optional().describe('Optional hex SHA-256 checksum to verify before saving'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ uploadId, expectedSha256 }) => {
      const start = performance.now();
      try {
        const created = await uploadManager.finishUpload(store, uploadId, expectedSha256);
        logToolCall('finish_upload', created.id, null, start, true);
        return {
          content: [{ type: 'text', text: JSON.stringify(created) }],
        };
      } catch (err) {
        logToolCall('finish_upload', uploadId, null, start, false);
        const message = err instanceof Error ? err.message : 'Failed to finalize upload';
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        };
      }
    }
  );

  server.registerTool(
    'save_asset',
    {
      description:
        'Save a small video or asset (under ~2 MB) in a single call from base64 data. For larger videos, use start_upload -> upload_chunk -> finish_upload.',
      inputSchema: {
        filename: z.string().min(1).describe('Target filename, e.g. clip.mp4 or preview.webm'),
        base64: z.string().min(1).describe('Base64-encoded file bytes'),
        mimeType: z.string().optional().describe('MIME type such as video/mp4 or video/webm'),
        category: z.string().optional().describe('Asset category (defaults to "video" for video files)'),
        tags: z.array(z.string()).optional().describe('Optional tags'),
        description: z.string().optional().describe('Optional description'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ filename, base64, mimeType, category, tags, description }) => {
      const start = performance.now();
      try {
        const created = await uploadManager.saveDirectBase64(store, {
          filename,
          base64,
          mimeType,
          category,
          tags,
          description,
        });
        logToolCall('save_asset', created.id, null, start, true);
        return {
          content: [{ type: 'text', text: JSON.stringify(created) }],
        };
      } catch (err) {
        logToolCall('save_asset', null, null, start, false);
        const message = err instanceof Error ? err.message : 'Failed to save asset';
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        };
      }
    }
  );

  return server;
}
