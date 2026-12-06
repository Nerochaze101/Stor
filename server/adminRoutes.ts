import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import multer from 'multer';
import {
  claimAdminPassword,
  getAuthMode,
  issueAdminToken,
  requireAdminAuth,
  verifyAdminPassword,
} from './auth.ts';
import type { AssetStore } from './storage.ts';
import { CHUNK_SIZE, computeChunkCount } from './types.ts';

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

async function cleanupTempFile(filePath: string | undefined): Promise<void> {
  if (!filePath) return;
  await fs.promises.rm(filePath, { force: true }).catch(() => {});
}

export function createAdminRouter(store: AssetStore, maxUploadMb: number): Router {
  const router = express.Router();
  const maxUploadBytes = maxUploadMb * 1024 * 1024;
  const uploadTempDir = path.join(os.tmpdir(), 'asset-store-uploads');
  fs.mkdirSync(uploadTempDir, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        cb(null, uploadTempDir);
      },
      filename: (_req, _file, cb) => {
        cb(null, `${crypto.randomUUID()}.upload`);
      },
    }),
    limits: {
      fileSize: maxUploadBytes,
      files: 1,
    },
  });

  router.get('/auth-status', async (_req: Request, res: Response) => {
    try {
      const mode = await getAuthMode(store);
      const stats = await store.getStats();
      res.json({
        mode,
        maxUploadMb,
        storageBackend: stats.backend,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read auth status' });
    }
  });

  router.post('/setup', async (req: Request, res: Response) => {
    try {
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const result = await claimAdminPassword(store, password);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      const token = issueAdminToken();
      res.status(201).json({ token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to claim admin password' });
    }
  });

  router.post('/login', async (req: Request, res: Response) => {
    try {
      const mode = await getAuthMode(store);
      if (mode === 'unclaimed') {
        res.status(409).json({ error: 'Admin password not yet claimed. Complete initial setup first.' });
        return;
      }
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const valid = await verifyAdminPassword(store, password);
      if (!valid) {
        res.status(401).json({ error: 'Invalid password' });
        return;
      }
      const token = issueAdminToken();
      res.json({ token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Login failed' });
    }
  });

  router.get('/verify', requireAdminAuth, (_req: Request, res: Response) => {
    res.json({ authenticated: true });
  });

  router.get('/assets', requireAdminAuth, async (_req: Request, res: Response) => {
    try {
      const [assets, stats] = await Promise.all([store.listAllForAdmin(), store.getStats()]);
      res.json({
        assets,
        stats: {
          ...stats,
          chunkSizeBytes: CHUNK_SIZE,
          maxUploadMb,
          mcpSecretEnabled: Boolean((process.env.MCP_SECRET ?? '').trim()),
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list assets' });
    }
  });

  router.post(
    '/assets',
    requireAdminAuth,
    upload.single('file'),
    async (req: Request, res: Response) => {
      const tempPath = req.file?.path;
      try {
        if (!req.file) {
          res.status(400).json({ error: 'No file provided' });
          return;
        }

        const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        const filename =
          typeof req.body?.filename === 'string' && req.body.filename.trim()
            ? req.body.filename.trim()
            : originalName || 'unnamed-asset';

        const category = typeof req.body?.category === 'string' ? req.body.category.trim() : 'general';
        const tags = parseTagsInput(req.body?.tags);
        const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';

        const created = await store.createAsset({
          tempFilePath: req.file.path,
          filename,
          mimeType: req.file.mimetype || 'application/octet-stream',
          category: category || 'general',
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
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to upload asset' });
      } finally {
        await cleanupTempFile(tempPath);
      }
    }
  );

  router.patch('/assets/:id', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id ?? '');
      const updates: {
        filename?: string;
        category?: string;
        tags?: string[];
        description?: string;
      } = {};

      if (typeof req.body?.filename === 'string') {
        updates.filename = req.body.filename;
      }
      if (typeof req.body?.category === 'string') {
        updates.category = req.body.category;
      }
      if (req.body?.tags !== undefined) {
        updates.tags = parseTagsInput(req.body.tags);
      }
      if (typeof req.body?.description === 'string') {
        updates.description = req.body.description;
      }

      const updated = await store.updateMetadata(id, updates);
      res.json({
        asset: {
          ...updated,
          chunkCount: computeChunkCount(updated.sizeBytes),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update asset';
      const status = msg.startsWith('Asset not found') ? 404 : 400;
      res.status(status).json({ error: msg });
    }
  });

  router.put(
    '/assets/:id/file',
    requireAdminAuth,
    upload.single('file'),
    async (req: Request, res: Response) => {
      const tempPath = req.file?.path;
      try {
        if (!req.file) {
          res.status(400).json({ error: 'No replacement file provided' });
          return;
        }
        const id = String(req.params.id ?? '');
        const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        const filename =
          typeof req.body?.filename === 'string' && req.body.filename.trim()
            ? req.body.filename.trim()
            : originalName;

        const updated = await store.replaceAssetFile({
          id,
          tempFilePath: req.file.path,
          filename,
          mimeType: req.file.mimetype || 'application/octet-stream',
        });

        res.json({
          asset: {
            ...updated,
            chunkCount: computeChunkCount(updated.sizeBytes),
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to replace asset file';
        const status = msg.startsWith('Asset not found') ? 404 : 500;
        res.status(status).json({ error: msg });
      } finally {
        await cleanupTempFile(tempPath);
      }
    }
  );

  router.delete('/assets/:id', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id ?? '');
      await store.deleteAsset(id);
      res.json({ deleted: id });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete asset';
      const status = msg.startsWith('Asset not found') ? 404 : 400;
      res.status(status).json({ error: msg });
    }
  });

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: `File exceeds maximum upload limit of ${maxUploadMb} MB`,
        });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Upload error' });
  });

  return router;
}
