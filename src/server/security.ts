import type { NextFunction, Request, Response } from 'express';
import path from 'path';

/**
 * Approved external media hosts for stock/creative-commons downloads.
 * Blocks SSRF against localhost, metadata IPs, and private RFC1918 networks.
 */
const ALLOWED_MEDIA_HOST_SUFFIXES = [
  'openverse.org',
  'wikimedia.org',
  'staticflickr.com',
  'flickr.com',
  'incompetech.com',
  'pexels.com',
  'pixabay.com',
  'unsplash.com',
];

const PRIVATE_IP_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^::1$/,
  /^fc/i,
  /^fd/i,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
];

export function isSafeExternalMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || PRIVATE_IP_PATTERNS.some((rx) => rx.test(host))) return false;
    return ALLOWED_MEDIA_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`),
    );
  } catch {
    return false;
  }
}

/**
 * Strict path confinement helper preventing path traversal outside baseDir.
 */
export function resolveSafePath(baseDir: string, ...segments: string[]): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, ...segments);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Chemin de fichier non autorisé.');
  }
  return resolved;
}

export function sanitizeId(raw: unknown, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

export function validateMimeMatchesBuffer(buf: Buffer, expectedKind: 'image' | 'audio' | 'video'): string | null {
  if (!buf || buf.length < 12) return null;

  if (expectedKind === 'image') {
    // PNG: 89 50 4E 47
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    // WEBP: RIFF....WEBP
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
      return 'image/webp';
    }
    return null;
  }

  if (expectedKind === 'audio') {
    // WAV: RIFF....WAVE
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE') {
      return 'audio/wav';
    }
    // MP3: ID3 or frame sync FF FB / FF F3 / FF F2
    if (
      buf.subarray(0, 3).toString('ascii') === 'ID3' ||
      (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
    ) {
      return 'audio/mpeg';
    }
    return null;
  }

  if (expectedKind === 'video') {
    // MP4 / MOV: ....ftyp
    if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return 'video/mp4';
    // WebM: 1A 45 DF A3
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm';
    return null;
  }

  return null;
}

/**
 * Simple sliding-window in-memory rate limiter for heavy AI/render endpoints.
 */
export function createRateLimiter(opts: { windowMs: number; maxRequests: number }) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || req.socket.remoteAddress || 'local';
    const now = Date.now();
    const cutoff = now - opts.windowMs;
    const recent = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= opts.maxRequests) {
      res.status(429).json({
        error: 'Trop de requêtes en peu de temps. Patientez quelques secondes avant de relancer.',
      });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 500) {
      const oldestKey = hits.keys().next().value;
      if (oldestKey) hits.delete(oldestKey);
    }
    next();
  };
}

/**
 * Bounds concurrent heavy generation jobs on the server.
 */
export class ConcurrencyGate {
  private active = 0;
  constructor(private readonly maxConcurrent: number) {}

  tryAcquire(): boolean {
    if (this.active >= this.maxConcurrent) return false;
    this.active += 1;
    return true;
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
  }

  getActiveCount(): number {
    return this.active;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.tryAcquire()) {
      throw new Error('Le serveur traite déjà plusieurs rendus vidéo simultanés. Réessayez dans quelques secondes.');
    }
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}
