import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { constantTimeStringEqual } from './auth.ts';
import type { AssetStore } from './storage.ts';
import { computeChunkCount } from './types.ts';
import type { McpUploadManager } from './uploadSessions.ts';

function setAiCorsHeaders(res: Response): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Authorization, X-MCP-Secret');
}

export function extractBearerOrSecretHeader(req: Request): string {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice('Bearer '.length).trim();
  }
  const custom = req.headers['x-mcp-secret'];
  if (typeof custom === 'string') {
    return custom.trim();
  }
  return '';
}

export function createAiRouter(
  store: AssetStore,
  uploadManager: McpUploadManager,
  mcpSecret: string
): Router {
  const router = express.Router();

  router.use((req: Request, res: Response, next: NextFunction) => {
    setAiCorsHeaders(res);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    if (mcpSecret) {
      const candidate = extractBearerOrSecretHeader(req);
      if (!candidate || !constantTimeStringEqual(candidate, mcpSecret)) {
        res.status(401).json({
          error: 'Unauthorized: provide Authorization: Bearer <MCP_SECRET>',
        });
        return;
      }
    }
    next();
  });

  router.get('/rules', async (_req: Request, res: Response) => {
    try {
      const rules = await store.getActiveRules();
      res.json({
        rulesCount: rules.length,
        enforced: true,
        rules,
        instruction:
          rules.length > 0
            ? 'Strictly follow every rule above before generating scenes, code, or videos.'
            : 'No rules file uploaded yet. Follow the user prompt directly.',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load rules' });
    }
  });

  router.get('/assets', async (req: Request, res: Response) => {
    try {
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const tag = typeof req.query.tag === 'string' ? req.query.tag : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined;
      const limit = rawLimit && Number.isFinite(rawLimit) ? rawLimit : undefined;

      const result = await store.listAssets({ category, tag, search, limit, cursor });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to list assets' });
    }
  });

  router.get('/assets/:id', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id ?? '');
      const meta = await store.getAssetMetadata(id);
      if (!meta) {
        res.status(404).json({ error: `Unknown asset id "${id}"` });
        return;
      }
      res.json({
        ...meta,
        chunkCount: computeChunkCount(meta.sizeBytes),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch asset metadata' });
    }
  });

  router.get('/assets/:id/text', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id ?? '');
      const meta = await store.getAssetMetadata(id);
      if (!meta) {
        res.status(404).json({ error: `Unknown asset id "${id}"` });
        return;
      }
      const text = await store.readAssetText(id, 256 * 1024);
      res.json({
        id: meta.id,
        filename: meta.filename,
        mimeType: meta.mimeType,
        sizeBytes: meta.sizeBytes,
        text,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to read text asset' });
    }
  });

  router.get('/assets/:id/chunks/:index', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id ?? '');
      const index = Number.parseInt(String(req.params.index ?? ''), 10);
      if (!Number.isInteger(index) || index < 0) {
        res.status(400).json({ error: 'Chunk index must be a non-negative integer' });
        return;
      }
      const chunk = await store.readChunk(id, index);
      res.json(chunk);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to read chunk';
      const status = message.startsWith('Unknown asset id') ? 404 : 400;
      res.status(status).json({ error: message });
    }
  });

  router.post('/uploads/start', async (req: Request, res: Response) => {
    try {
      const filename = typeof req.body?.filename === 'string' ? req.body.filename : '';
      if (!filename.trim()) {
        res.status(400).json({ error: 'filename is required' });
        return;
      }
      const session = await uploadManager.startUpload({
        filename,
        mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
        category: typeof req.body?.category === 'string' ? req.body.category : undefined,
        tags: Array.isArray(req.body?.tags) ? req.body.tags : undefined,
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
        totalChunks: typeof req.body?.totalChunks === 'number' ? req.body.totalChunks : undefined,
      });
      res.status(201).json(session);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start upload' });
    }
  });

  router.post('/uploads/:uploadId/chunks/:index', async (req: Request, res: Response) => {
    try {
      const uploadId = String(req.params.uploadId ?? '');
      const index = Number.parseInt(String(req.params.index ?? ''), 10);
      const base64 = typeof req.body?.base64 === 'string' ? req.body.base64 : '';
      if (!base64) {
        res.status(400).json({ error: 'base64 field is required' });
        return;
      }
      const result = await uploadManager.appendChunk(uploadId, index, base64);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to append chunk' });
    }
  });

  router.post('/uploads/:uploadId/finish', async (req: Request, res: Response) => {
    try {
      const uploadId = String(req.params.uploadId ?? '');
      const expectedSha256 = typeof req.body?.expectedSha256 === 'string' ? req.body.expectedSha256 : undefined;
      const created = await uploadManager.finishUpload(store, uploadId, expectedSha256);
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to finalize upload' });
    }
  });

  router.post('/assets', async (req: Request, res: Response) => {
    try {
      const filename = typeof req.body?.filename === 'string' ? req.body.filename : '';
      const base64 = typeof req.body?.base64 === 'string' ? req.body.base64 : '';
      if (!filename.trim() || !base64) {
        res.status(400).json({ error: 'filename and base64 are required' });
        return;
      }
      const created = await uploadManager.saveDirectBase64(store, {
        filename,
        base64,
        mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
        category: typeof req.body?.category === 'string' ? req.body.category : undefined,
        tags: Array.isArray(req.body?.tags) ? req.body.tags : undefined,
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save asset' });
    }
  });

  return router;
}

export function buildOpenApiSpec(baseUrl: string, mcpSecretRequired: boolean): Record<string, unknown> {
  const security = mcpSecretRequired ? [{ BearerAuth: [] }] : [];

  return {
    openapi: '3.1.0',
    info: {
      title: 'AssetVault AI & Asset Store API',
      version: '1.0.0',
      description:
        'Universal asset store API for ChatGPT Custom GPT Actions, Claude, and other AI agents. Always call getRules first before generating scenes, code, or videos, and send finished videos back via saveAsset or startUpload/uploadChunk/finishUpload.',
    },
    servers: [{ url: baseUrl }],
    ...(mcpSecretRequired
      ? {
          components: {
            securitySchemes: {
              BearerAuth: {
                type: 'http',
                scheme: 'bearer',
              },
            },
          },
          security,
        }
      : {}),
    paths: {
      '/api/ai/rules': {
        get: {
          operationId: 'getRules',
          summary: 'REQUIRED FIRST CALL: Fetch active project rules that the AI must strictly follow.',
          responses: {
            '200': { description: 'Active rules returned as JSON' },
          },
        },
      },
      '/api/ai/assets': {
        get: {
          operationId: 'listAssets',
          summary: 'List stored binary assets with optional category, tag, search, limit, and cursor filters.',
          parameters: [
            { name: 'category', in: 'query', schema: { type: 'string' } },
            { name: 'tag', in: 'query', schema: { type: 'string' } },
            { name: 'search', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Paginated asset list' },
          },
        },
        post: {
          operationId: 'saveAsset',
          summary: 'Save a small generated video or asset (under ~2 MB) from base64 directly to the Admin Dashboard.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['filename', 'base64'],
                  properties: {
                    filename: { type: 'string' },
                    base64: { type: 'string' },
                    mimeType: { type: 'string' },
                    category: { type: 'string', default: 'video' },
                    tags: { type: 'array', items: { type: 'string' } },
                    description: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '201': { description: 'Created asset metadata' },
          },
        },
      },
      '/api/ai/assets/{id}': {
        get: {
          operationId: 'getAssetInfo',
          summary: 'Get full metadata record and chunk count for one asset.',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Asset metadata' },
          },
        },
      },
      '/api/ai/assets/{id}/text': {
        get: {
          operationId: 'getTextAsset',
          summary: 'Read a small UTF-8 text/markdown/json asset directly without base64 decoding.',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Plain text content' },
          },
        },
      },
      '/api/ai/assets/{id}/chunks/{index}': {
        get: {
          operationId: 'getChunk',
          summary: 'Fetch one 768 KiB raw chunk encoded as base64 text.',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'index', in: 'path', required: true, schema: { type: 'integer', minimum: 0 } },
          ],
          responses: {
            '200': { description: 'Chunk payload with base64 text' },
          },
        },
      },
      '/api/ai/uploads/start': {
        post: {
          operationId: 'startUpload',
          summary: 'Start a chunked upload session for a large generated video or asset.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['filename'],
                  properties: {
                    filename: { type: 'string' },
                    mimeType: { type: 'string' },
                    category: { type: 'string', default: 'video' },
                    tags: { type: 'array', items: { type: 'string' } },
                    description: { type: 'string' },
                    totalChunks: { type: 'integer' },
                  },
                },
              },
            },
          },
          responses: {
            '201': { description: 'Upload session created' },
          },
        },
      },
      '/api/ai/uploads/{uploadId}/chunks/{index}': {
        post: {
          operationId: 'uploadChunk',
          summary: 'Upload one base64 chunk for an active chunked upload session.',
          parameters: [
            { name: 'uploadId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'index', in: 'path', required: true, schema: { type: 'integer', minimum: 0 } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['base64'],
                  properties: {
                    base64: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Chunk received' },
          },
        },
      },
      '/api/ai/uploads/{uploadId}/finish': {
        post: {
          operationId: 'finishUpload',
          summary: 'Assemble chunks and save the finished video to the Admin Dashboard.',
          parameters: [{ name: 'uploadId', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    expectedSha256: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '201': { description: 'Asset saved' },
          },
        },
      },
    },
  };
}
