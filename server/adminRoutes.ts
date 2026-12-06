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
  issueStreamToken,
  requireAdminAuth,
  verifyAdminPassword,
  verifyStreamToken,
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

  router.post('/assets/:id/stream-token', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id ?? '');
      const meta = await store.getAssetMetadata(id);
      if (!meta) {
        res.status(404).json({ error: `Asset not found: ${id}` });
        return;
      }
      const st = issueStreamToken(id);
      const encodedId = encodeURIComponent(id);
      const encodedToken = encodeURIComponent(st);
      res.json({
        streamUrl: `/api/admin/assets/${encodedId}/stream?st=${encodedToken}`,
        downloadUrl: `/api/admin/assets/${encodedId}/stream?st=${encodedToken}&download=1`,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create stream URL' });
    }
  });

  router.get('/assets/:id/stream', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id ?? '');
      const token = typeof req.query.st === 'string' ? req.query.st : '';
      if (!token || !verifyStreamToken(token, id)) {
        res.status(401).json({ error: 'Invalid or expired stream token' });
        return;
      }

      const meta = await store.getAssetMetadata(id);
      if (!meta) {
        res.status(404).json({ error: `Asset not found: ${id}` });
        return;
      }

      const totalSize = meta.sizeBytes;
      const safeFilename = meta.filename.replace(/["\r\n\\]/g, '_');

      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
      res.setHeader('Cache-Control', 'private, max-age=300');
      if (req.query.download === '1') {
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      } else {
        res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
      }

      if (totalSize === 0) {
        res.status(200).setHeader('Content-Length', '0').end();
        return;
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }

        const startStr = match[1];
        const endStr = match[2];
        let start = startStr ? Number.parseInt(startStr, 10) : 0;
        let end = endStr ? Number.parseInt(endStr, 10) : totalSize - 1;

        if (!startStr && endStr) {
          const suffixLength = Number.parseInt(endStr, 10);
          start = Math.max(0, totalSize - suffixLength);
          end = totalSize - 1;
        }

        if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= totalSize || end < start) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }

        end = Math.min(end, totalSize - 1);
        const chunkLength = end - start + 1;

        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(chunkLength));

        const stream = store.createAssetReadStream(id, start, end);
        res.on('close', () => {
          if ('destroy' in stream && typeof stream.destroy === 'function') {
            stream.destroy();
          }
        });
        stream.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else res.end();
        });
        stream.pipe(res);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(totalSize));
      const stream = store.createAssetReadStream(id);
      res.on('close', () => {
        if ('destroy' in stream && typeof stream.destroy === 'function') {
          stream.destroy();
        }
      });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      stream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Stream failed' });
      }
    }
  });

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

  router.get('/rules', requireAdminAuth, async (_req: Request, res: Response) => {
    try {
      const rules = await store.getActiveRules();
      res.json({ rules });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load rules' });
    }
  });

  router.put('/rules', requireAdminAuth, async (req: Request, res: Response) => {
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    const id = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
    const filename =
      typeof req.body?.filename === 'string' && req.body.filename.trim()
        ? path.basename(req.body.filename.trim())
        : 'rules.md';
    const description =
      typeof req.body?.description === 'string'
        ? req.body.description.trim()
        : 'Active AI rules enforced via MCP server instructions and get_rules';

    if (!content.trim()) {
      res.status(400).json({ error: 'Rules content cannot be empty' });
      return;
    }
    if (Buffer.byteLength(content, 'utf8') > 256 * 1024) {
      res.status(413).json({ error: 'Inline rules editor supports up to 256 KB; upload larger files via Upload Assets.' });
      return;
    }

    const tempFile = path.join(uploadTempDir, `${crypto.randomUUID()}.rules.md`);
    try {
      await fs.promises.writeFile(tempFile, content, 'utf8');

      let saved;
      if (id) {
        const existing = await store.getAssetMetadata(id);
        if (existing) {
          saved = await store.replaceAssetFile({
            id,
            tempFilePath: tempFile,
            filename,
            mimeType: 'text/markdown',
          });
          saved = await store.updateMetadata(id, {
            filename,
            category: 'rules',
            description,
          });
        }
      }

      if (!saved) {
        saved = await store.createAsset({
          tempFilePath: tempFile,
          filename,
          mimeType: 'text/markdown',
          category: 'rules',
          tags: ['ai-rules'],
          description,
        });
      }

      const rules = await store.getActiveRules();
      res.json({ rule: saved, rules });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save rules' });
    } finally {
      await cleanupTempFile(tempFile);
    }
  });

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
