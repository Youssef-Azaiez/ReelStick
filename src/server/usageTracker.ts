import fs from 'fs';
import path from 'path';
import { JobUsageSummary } from '../types/jobs';

export type UsageProviderId = 'groq' | 'cloudflare' | 'gemini' | 'elevenlabs' | 'ffmpeg';
export type UsageCategory = 'text' | 'image' | 'video' | 'voice' | 'qa' | 'alignment' | 'export';

export interface UsageLogEntry {
  timestamp: number;
  jobId?: string;
  provider: UsageProviderId;
  category: UsageCategory;
  model: string;
  latencyMs: number;
  success: boolean;
  cached?: boolean;
  error?: string;
  estimatedNeurons?: number;
  estimatedTokens?: number;
}

export interface ProviderUsageBreakdown {
  provider: UsageProviderId;
  totalCalls: number;
  successCalls: number;
  failedCalls: number;
  cachedCalls: number;
  avgLatencyMs: number;
  estimatedNeurons: number;
  estimatedTokens: number;
  models: string[];
}

export interface GlobalUsageSummary {
  totalCalls: number;
  successCalls: number;
  failedCalls: number;
  cachedCalls: number;
  last24hCalls: number;
  last24hCloudflareImages: number;
  last24hEstimatedNeurons: number;
  cloudflareDailyFreeNeurons: number;
  byProvider: ProviderUsageBreakdown[];
  recentErrors: Array<{ timestamp: number; provider: string; model: string; error: string }>;
  transparencyNote: string;
  updatedAt: number;
}

const DATA_ROOT = path.resolve(process.cwd(), '.reelstick-data');
const USAGE_FILE = path.join(DATA_ROOT, 'usage-log.json');
const MAX_ENTRIES = 600;
const CLOUDFLARE_DAILY_FREE_NEURONS = 10_000;

let memoryEntries: UsageLogEntry[] | null = null;

function ensureDir(): void {
  if (!fs.existsSync(DATA_ROOT)) {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
  }
}

function loadEntries(): UsageLogEntry[] {
  if (memoryEntries) return memoryEntries;
  try {
    if (fs.existsSync(USAGE_FILE)) {
      const raw = fs.readFileSync(USAGE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memoryEntries = parsed.slice(-MAX_ENTRIES);
        return memoryEntries;
      }
    }
  } catch {
    // Corrupted log file — start fresh safely
  }
  memoryEntries = [];
  return memoryEntries;
}

function persistEntries(entries: UsageLogEntry[]): void {
  try {
    ensureDir();
    const tmp = `${USAGE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(entries.slice(-MAX_ENTRIES), null, 2), 'utf8');
    fs.renameSync(tmp, USAGE_FILE);
  } catch {
    // Non-fatal telemetry write error
  }
}

function scrubSecretText(raw?: string): string | undefined {
  if (!raw) return undefined;
  let clean = String(raw);
  const secrets = [
    process.env.GROQ_API_KEY,
    process.env.GEMINI_API_KEY,
    process.env.CLOUDFLARE_API_TOKEN,
    process.env.CLOUDFLARE_ACCOUNT_ID,
    process.env.ELEVENLABS_API_KEY,
  ];
  for (const sec of secrets) {
    if (sec && sec.trim().length >= 6) {
      clean = clean.split(sec.trim()).join('[REDACTED]');
    }
  }
  clean = clean.replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer [REDACTED]');
  return clean.slice(0, 260);
}

/**
 * Records a single real provider or FFmpeg invocation for transparent cost & quota observability.
 */
export function recordProviderUsage(entry: Omit<UsageLogEntry, 'timestamp'>): UsageLogEntry {
  const entries = loadEntries();
  const full: UsageLogEntry = {
    ...entry,
    timestamp: Date.now(),
    latencyMs: Math.max(0, Math.round(entry.latencyMs || 0)),
    error: scrubSecretText(entry.error),
  };
  entries.push(full);
  if (entries.length > MAX_ENTRIES) {
    entries.splice(0, entries.length - MAX_ENTRIES);
  }
  persistEntries(entries);
  return full;
}

export function getJobUsageSummary(jobId: string): JobUsageSummary {
  const entries = loadEntries().filter((e) => e.jobId === jobId);
  const providersMap = new Map<
    string,
    { calls: number; cached: number; failed: number; models: Set<string> }
  >();

  let totalCalls = 0;
  let cachedHits = 0;
  let failedCalls = 0;
  let cloudflareImages = 0;
  let estimatedNeurons = 0;
  let textCalls = 0;
  let voiceCalls = 0;
  let aiVideoClips = 0;

  for (const e of entries) {
    totalCalls += 1;
    if (e.cached) cachedHits += 1;
    if (!e.success) failedCalls += 1;
    if (e.provider === 'cloudflare' && e.category === 'image' && e.success && !e.cached) {
      cloudflareImages += 1;
      estimatedNeurons += e.estimatedNeurons || 12;
    }
    if (e.category === 'text') textCalls += 1;
    if (e.category === 'voice') voiceCalls += 1;
    if (e.category === 'video' && e.success) aiVideoClips += 1;

    const bucket = providersMap.get(e.provider) || {
      calls: 0,
      cached: 0,
      failed: 0,
      models: new Set<string>(),
    };
    bucket.calls += 1;
    if (e.cached) bucket.cached += 1;
    if (!e.success) bucket.failed += 1;
    if (e.model) bucket.models.add(e.model);
    providersMap.set(e.provider, bucket);
  }

  const providersUsed = Array.from(providersMap.entries()).map(([provider, b]) => ({
    provider,
    calls: b.calls,
    cached: b.cached,
    failed: b.failed,
    models: Array.from(b.models),
  }));

  return {
    totalCalls,
    cachedHits,
    failedCalls,
    textCalls,
    cloudflareImages,
    estimatedCloudflareNeurons: estimatedNeurons,
    voiceCalls,
    aiVideoClips,
    providersUsed,
    quotaNotice:
      'Quotas gratuits soumis aux limites fournisseurs (Cloudflare : 10 000 Neurons/jour ; Groq : 1 000 req/jour & 8 000 TPM ; Gemini : selon palier de clé).',
  };
}

export function getGlobalUsageSummary(): GlobalUsageSummary {
  const entries = loadEntries();
  const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;

  const map = new Map<
    UsageProviderId,
    {
      total: number;
      success: number;
      failed: number;
      cached: number;
      latencySum: number;
      neurons: number;
      tokens: number;
      models: Set<string>;
    }
  >();

  let successCalls = 0;
  let failedCalls = 0;
  let cachedCalls = 0;
  let last24hCalls = 0;
  let last24hCloudflareImages = 0;
  let last24hEstimatedNeurons = 0;
  const recentErrors: Array<{ timestamp: number; provider: string; model: string; error: string }> = [];

  for (const e of entries) {
    if (e.success) successCalls += 1;
    else failedCalls += 1;
    if (e.cached) cachedCalls += 1;
    if (e.timestamp >= cutoff24h) {
      last24hCalls += 1;
      if (e.provider === 'cloudflare' && e.category === 'image' && e.success && !e.cached) {
        last24hCloudflareImages += 1;
        last24hEstimatedNeurons += e.estimatedNeurons || 12;
      }
    }
    if (!e.success && e.error) {
      recentErrors.push({
        timestamp: e.timestamp,
        provider: e.provider,
        model: e.model,
        error: e.error,
      });
    }

    const b = map.get(e.provider) || {
      total: 0,
      success: 0,
      failed: 0,
      cached: 0,
      latencySum: 0,
      neurons: 0,
      tokens: 0,
      models: new Set<string>(),
    };
    b.total += 1;
    if (e.success) b.success += 1;
    else b.failed += 1;
    if (e.cached) b.cached += 1;
    b.latencySum += e.latencyMs || 0;
    b.neurons += e.estimatedNeurons || 0;
    b.tokens += e.estimatedTokens || 0;
    if (e.model) b.models.add(e.model);
    map.set(e.provider, b);
  }

  const byProvider: ProviderUsageBreakdown[] = Array.from(map.entries()).map(([provider, b]) => ({
    provider,
    totalCalls: b.total,
    successCalls: b.success,
    failedCalls: b.failed,
    cachedCalls: b.cached,
    avgLatencyMs: b.total > 0 ? Math.round(b.latencySum / b.total) : 0,
    estimatedNeurons: b.neurons,
    estimatedTokens: b.tokens,
    models: Array.from(b.models),
  }));

  return {
    totalCalls: entries.length,
    successCalls,
    failedCalls,
    cachedCalls,
    last24hCalls,
    last24hCloudflareImages,
    last24hEstimatedNeurons,
    cloudflareDailyFreeNeurons: CLOUDFLARE_DAILY_FREE_NEURONS,
    byProvider,
    recentErrors: recentErrors.slice(-8).reverse(),
    transparencyNote:
      'Compteurs mesurés côté serveur sur les appels réels. Aucun service IA n’est illimité : Cloudflare offre 10 000 Neurons gratuits/jour, Groq applique des limites requêtes/TPM, et la vidéo IA native (Veo/Kling/Runway) nécessite un compte facturé.',
    updatedAt: Date.now(),
  };
}
