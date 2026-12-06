import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createAdminRouter } from './server/adminRoutes.ts';
import { buildOpenApiSpec, createAiRouter, extractBearerOrSecretHeader } from './server/aiRoutes.ts';
import { constantTimeStringEqual } from './server/auth.ts';
import { createMcpServer } from './server/mcp.ts';
import { AssetStore } from './server/storage.ts';
import { CHUNK_SIZE, computeChunkCount } from './server/types.ts';
import { McpUploadManager } from './server/uploadSessions.ts';

function resolveMaxUploadMb(): number {
  const raw = Number(process.env.MAX_UPLOAD_MB);
  if (Number.isFinite(raw) && raw >= 100) {
    return Math.floor(raw);
  }
  return 100;
}

function setMcpCorsHeaders(res: Response): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID'
  );
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, Mcp-Protocol-Version');
}

function parseTagsInput(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

export async function startServer(): Promise<void> {
  const port = Number(process.env.PORT) || 3000;
  const maxUploadMb = resolveMaxUploadMb();
  const maxUploadBytes = maxUploadMb * 1024 * 1024;
  const mcpSecret = (process.env.MCP_SECRET ?? '').trim();

  const store = new AssetStore();
  await store.init();
  await store.getActiveRules();
  const uploadManager = new McpUploadManager(maxUploadMb);

  const artifactUploadDir = path.join(os.tmpdir(), 'asset-store-artifact-uploads');
  fs.mkdirSync(artifactUploadDir, { recursive: true });
  const artifactUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, artifactUploadDir),
      filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.upload`),
    }),
    limits: {
      fileSize: maxUploadBytes,
      files: 1,
    },
  });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(express.json({ limit: '4mb' }));

  const handleMcpRequest = async (req: Request, res: Response): Promise<void> => {
    setMcpCorsHeaders(res);

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    if (req.method !== 'POST' && req.method !== 'GET' && req.method !== 'DELETE') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    await store.getActiveRules();
    const mcpServer = createMcpServer(store, uploadManager);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      mcpServer.close().catch(() => {});
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('MCP transport error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'Internal server error',
          },
          id: null,
        });
      }
    }
  };

  const handleDirectArtifactUpload = (req: Request, res: Response): void => {
    setMcpCorsHeaders(res);
    artifactUpload.single('file')(req, res, async (uploadErr: unknown) => {
      const tempPath = req.file?.path;
      try {
        if (uploadErr) {
          if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({ error: `File exceeds maximum upload limit of ${maxUploadMb} MB` });
            return;
          }
          res.status(400).json({ error: uploadErr instanceof Error ? uploadErr.message : 'Upload failed' });
          return;
        }
        if (!req.file) {
          res.status(400).json({ error: 'No file provided in multipart field "file"' });
          return;
        }

        const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        const filename =
          typeof req.body?.filename === 'string' && req.body.filename.trim()
            ? req.body.filename.trim()
            : originalName || 'rendered-video.mp4';

        const category = typeof req.body?.category === 'string' && req.body.category.trim()
          ? req.body.category.trim()
          : 'video';
        const tags = parseTagsInput(req.body?.tags);
        const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';

        const created = await store.createAsset({
          tempFilePath: req.file.path,
          filename,
          mimeType: req.file.mimetype || 'application/octet-stream',
          category,
          tags,
          description,
        });

        res.status(201).json({
          asset: {
            ...created,
            chunkCount: computeChunkCount(created.sizeBytes),
          },
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save uploaded file' });
      } finally {
        if (tempPath) {
          await fs.promises.rm(tempPath, { force: true }).catch(() => {});
        }
      }
    });
  };

  if (mcpSecret) {
    app.options('/mcp', (_req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      res.status(204).end();
    });

    app.all('/mcp', async (req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      const bearer = extractBearerOrSecretHeader(req);
      if (bearer && constantTimeStringEqual(bearer, mcpSecret)) {
        await handleMcpRequest(req, res);
        return;
      }
      res.status(401).json({
        error: 'MCP secret required: use /mcp/<secret> or Authorization: Bearer <secret>',
      });
    });

    app.options('/mcp/upload', (_req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      res.status(204).end();
    });

    app.post('/mcp/upload', (req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      const bearer = extractBearerOrSecretHeader(req);
      if (bearer && constantTimeStringEqual(bearer, mcpSecret)) {
        handleDirectArtifactUpload(req, res);
        return;
      }
      res.status(401).json({
        error: 'MCP secret required: use /mcp/<secret>/upload or Authorization: Bearer <secret>',
      });
    });

    app.options('/mcp/:secret/upload', (_req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      res.status(204).end();
    });

    app.post('/mcp/:secret/upload', (req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      const candidate = String(req.params.secret ?? '');
      if (!constantTimeStringEqual(candidate, mcpSecret)) {
        res.status(403).json({ error: 'Invalid MCP secret' });
        return;
      }
      handleDirectArtifactUpload(req, res);
    });

    app.options('/mcp/:secret', (_req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      res.status(204).end();
    });

    app.all('/mcp/:secret', async (req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      const candidate = String(req.params.secret ?? '');
      if (!constantTimeStringEqual(candidate, mcpSecret)) {
        res.status(403).json({ error: 'Invalid MCP secret' });
        return;
      }
      await handleMcpRequest(req, res);
    });
  } else {
    app.options('/mcp/upload', (_req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      res.status(204).end();
    });
    app.post('/mcp/upload', handleDirectArtifactUpload);
    app.all('/mcp', handleMcpRequest);
  }

  app.get('/healthz', async (_req: Request, res: Response) => {
    try {
      const stats = await store.getStats();
      res.json({
        status: 'ok',
        storage: stats.backend,
        assetCount: stats.assetCount,
        totalBytes: stats.totalBytes,
      });
    } catch (err) {
      res.status(500).json({
        status: 'error',
        error: err instanceof Error ? err.message : 'Health check failed',
      });
    }
  });

  app.get('/api/info', async (_req: Request, res: Response) => {
    try {
      const stats = await store.getStats();
      res.json({
        storageBackend: stats.backend,
        bucketName: stats.backend === 'gcs' ? stats.bucketName : undefined,
        assetCount: stats.assetCount,
        totalBytes: stats.totalBytes,
        maxUploadMb,
        mcpSecretRequired: Boolean(mcpSecret),
        chunkSizeBytes: CHUNK_SIZE,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load store info' });
    }
  });

  app.options('/openapi.json', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.status(204).end();
  });

  app.get('/openapi.json', (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || req.protocol;
    const host = req.get('host') || `localhost:${port}`;
    const baseUrl = `${proto}://${host}`;
    res.json(buildOpenApiSpec(baseUrl, Boolean(mcpSecret)));
  });

  app.use('/api/ai', createAiRouter(store, uploadManager, mcpSecret));

  app.use('/api/admin', createAdminRouter(store, maxUploadMb));

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req: Request, res: Response, next: NextFunction) => {
      if (!fs.existsSync(indexHtmlPath)) {
        next();
        return;
      }
      res.sendFile(indexHtmlPath);
    });
  }

  app.listen(port, '0.0.0.0', () => {
    const mcpPath = mcpSecret ? '/mcp/<MCP_SECRET>' : '/mcp';
    console.log(
      JSON.stringify({
        event: 'server_started',
        port,
        storage: store.backend,
        bucketName: store.bucketName ?? null,
        mcpPath,
        maxUploadMb,
      })
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
