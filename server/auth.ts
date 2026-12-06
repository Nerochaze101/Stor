import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AssetStore } from './storage.ts';

export type AuthMode = 'env' | 'claimed' | 'unclaimed';

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const SESSION_KEY = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = sha256Buffer(a);
  const bufB = sha256Buffer(b);
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function getAuthMode(store: AssetStore): Promise<AuthMode> {
  const envPassword = (process.env.ADMIN_PASSWORD ?? '').trim();
  if (envPassword.length > 0) {
    return 'env';
  }
  const record = await store.readAdminAuthRecord();
  return record ? 'claimed' : 'unclaimed';
}

export async function verifyAdminPassword(store: AssetStore, candidate: string): Promise<boolean> {
  if (!candidate) return false;

  const envPassword = (process.env.ADMIN_PASSWORD ?? '').trim();
  if (envPassword.length > 0) {
    return constantTimeStringEqual(candidate, envPassword);
  }

  const record = await store.readAdminAuthRecord();
  if (!record) return false;

  const saltBuf = Buffer.from(record.salt, 'hex');
  const expectedBuf = Buffer.from(record.hash, 'hex');
  const derived = crypto.scryptSync(candidate, saltBuf, expectedBuf.length);
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export async function claimAdminPassword(
  store: AssetStore,
  password: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const envPassword = (process.env.ADMIN_PASSWORD ?? '').trim();
  if (envPassword.length > 0) {
    return { ok: false, error: 'Admin password is already managed by ADMIN_PASSWORD environment variable' };
  }

  if (password.length < 6) {
    return { ok: false, error: 'Password must be at least 6 characters long' };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, Buffer.from(salt, 'hex'), 64).toString('hex');

  const written = await store.writeAdminAuthRecordIfAbsent({
    salt,
    hash,
    createdAt: new Date().toISOString(),
  });

  if (!written) {
    return { ok: false, error: 'Admin password has already been claimed' };
  }

  return { ok: true };
}

interface TokenPayload {
  sub: 'admin';
  exp: number;
  nonce: string;
}

export function issueAdminToken(): string {
  const payload: TokenPayload = {
    sub: 'admin',
    exp: Date.now() + TOKEN_TTL_MS,
    nonce: crypto.randomUUID(),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_KEY)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

export function verifyAdminToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encodedPayload, sig] = parts;
  if (!encodedPayload || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_KEY)
    .update(encodedPayload)
    .digest('base64url');

  if (!constantTimeStringEqual(sig, expectedSig)) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as TokenPayload;
    return payload.sub === 'admin' && typeof payload.exp === 'number' && payload.exp > Date.now();
  } catch {
    return false;
  }
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!verifyAdminToken(token)) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  next();
}

interface StreamTokenPayload {
  sub: 'stream';
  assetId: string;
  exp: number;
}

const STREAM_TOKEN_TTL_MS = 30 * 60 * 1000;

export function issueStreamToken(assetId: string): string {
  const payload: StreamTokenPayload = {
    sub: 'stream',
    assetId,
    exp: Date.now() + STREAM_TOKEN_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_KEY)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

export function verifyStreamToken(token: string, expectedAssetId: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encodedPayload, sig] = parts;
  if (!encodedPayload || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_KEY)
    .update(encodedPayload)
    .digest('base64url');

  if (!constantTimeStringEqual(sig, expectedSig)) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as StreamTokenPayload;
    return (
      payload.sub === 'stream' &&
      payload.assetId === expectedAssetId &&
      typeof payload.exp === 'number' &&
      payload.exp > Date.now()
    );
  } catch {
    return false;
  }
}

