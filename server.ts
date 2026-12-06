import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createAdminRouter } from './server/adminRoutes.ts';
import { constantTimeStringEqual } from './server/auth.ts';
import { createMcpServer } from './server/mcp.ts';
import { AssetStore } from './server/storage.ts';
import { CHUNK_SIZE } from './server/types.ts';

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

export async function startServer(): Promise<void> {
  const port = Number(process.env.PORT) || 3000;
  const maxUploadMb = resolveMaxUploadMb();
  const mcpSecret = (process.env.MCP_SECRET ?? '').trim();

  const store = new AssetStore();
  await store.init();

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

    const mcpServer = createMcpServer(store);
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

  if (mcpSecret) {
    app.options('/mcp', (_req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      res.status(204).end();
    });

    app.all('/mcp', (_req: Request, res: Response) => {
      setMcpCorsHeaders(res);
      res.status(401).json({
        error: 'MCP secret path segment required: use /mcp/<secret>',
      });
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
