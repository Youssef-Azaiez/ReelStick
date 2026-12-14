import { GroqDiagnosticResult, GroqRateLimitSnapshot } from '../types/media';

const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

/**
 * Preferred verified production chat models on Groq (text-only — NEVER image/video).
 * Actual selection always verifies against GET /openai/v1/models on the active API key.
 */
const PREFERRED_QUALITY_MODELS = [
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'qwen/qwen3-32b',
  'openai/gpt-oss-20b',
  'llama-3.1-8b-instant',
];

const PREFERRED_FAST_MODELS = [
  'llama-3.1-8b-instant',
  'openai/gpt-oss-20b',
  'llama-3.3-70b-versatile',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
];

function isReasoningGroqModel(model: string): boolean {
  return /(gpt-oss|qwen3|deepseek-r1)/i.test(model);
}

/** Models to exclude from text chat selection (audio/speech/guard/moderation models). */
const NON_CHAT_MODEL_PATTERN = /(whisper|tts|playai|guard|safeguard|orpheus|embed|compound)/i;

const MODEL_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes to avoid redundant /models calls

interface ModelCache {
  fetchedAt: number;
  chatModels: string[];
}

let modelCache: ModelCache | null = null;
let groqCooldownUntil = 0;
let lastRateLimits: GroqRateLimitSnapshot | undefined;
let lastDiagnostic: GroqDiagnosticResult | null = null;

function getGroqApiKey(): string | null {
  const raw = process.env.GROQ_API_KEY?.trim();
  if (!raw || raw === 'MY_GROQ_API_KEY') return null;
  return raw;
}

/**
 * Scrubs any accidental secret token patterns before returning diagnostic or API error messages.
 */
export function sanitizeGroqError(rawMessage: string): string {
  return String(rawMessage || 'Erreur inconnue Groq')
    .replace(/gsk_[a-zA-Z0-9_-]{12,}/g, '[GROQ_KEY_REDACTED]')
    .replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer [REDACTED]')
    .slice(0, 320);
}

export function isGroqConfigured(): boolean {
  return Boolean(getGroqApiKey());
}

export function isGroqInCooldown(): boolean {
  return Date.now() < groqCooldownUntil;
}

export function getGroqCooldownRemainingSec(): number {
  return Math.max(0, Math.ceil((groqCooldownUntil - Date.now()) / 1000));
}

export function getLastGroqDiagnostic(): GroqDiagnosticResult | null {
  return lastDiagnostic;
}

export function getLastGroqRateLimits(): GroqRateLimitSnapshot | undefined {
  return lastRateLimits;
}

function captureRateLimitHeaders(headers: Headers): GroqRateLimitSnapshot | undefined {
  const snap: GroqRateLimitSnapshot = {
    limitRequests: headers.get('x-ratelimit-limit-requests') || undefined,
    remainingRequests: headers.get('x-ratelimit-remaining-requests') || undefined,
    limitTokens: headers.get('x-ratelimit-limit-tokens') || undefined,
    remainingTokens: headers.get('x-ratelimit-remaining-tokens') || undefined,
    resetRequests: headers.get('x-ratelimit-reset-requests') || undefined,
    resetTokens: headers.get('x-ratelimit-reset-tokens') || undefined,
  };
  if (Object.values(snap).some(Boolean)) {
    lastRateLimits = snap;
    return snap;
  }
  return lastRateLimits;
}

/**
 * Fetches and caches the live list of chat-capable models actually available on this Groq API key.
 */
export async function fetchAvailableGroqChatModels(forceRefresh = false): Promise<string[]> {
  const apiKey = getGroqApiKey();
  if (!apiKey) return [];

  if (!forceRefresh && modelCache && Date.now() - modelCache.fetchedAt < MODEL_CACHE_TTL_MS) {
    return modelCache.chatModels;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${GROQ_BASE_URL}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });

    captureRateLimitHeaders(res.headers);

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Groq /models HTTP ${res.status}: ${sanitizeGroqError(errBody)}`);
    }

    const payload = (await res.json()) as {
      data?: Array<{ id?: string; active?: boolean }>;
    };
    const rawList = Array.isArray(payload.data) ? payload.data : [];
    const chatModels = rawList
      .filter((m) => m && typeof m.id === 'string' && m.active !== false && !NON_CHAT_MODEL_PATTERN.test(m.id))
      .map((m) => m.id as string)
      .sort();

    modelCache = {
      fetchedAt: Date.now(),
      chatModels,
    };
    return chatModels;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Selects the highest-priority model actually available in Groq's live model registry.
 */
export async function selectVerifiedGroqModel(
  tier: 'quality' | 'fast',
  forceRefresh = false,
): Promise<{ model: string; availableChatModels: string[] }> {
  const available = await fetchAvailableGroqChatModels(forceRefresh);
  const candidates = tier === 'quality' ? PREFERRED_QUALITY_MODELS : PREFERRED_FAST_MODELS;

  for (const preferred of candidates) {
    if (available.includes(preferred)) {
      return { model: preferred, availableChatModels: available };
    }
  }

  if (available.length > 0) {
    return { model: available[0], availableChatModels: available };
  }

  // Fallback default if /models list came back empty (should not happen on valid key)
  return {
    model: tier === 'quality' ? 'openai/gpt-oss-120b' : 'openai/gpt-oss-20b',
    availableChatModels: [],
  };
}

/**
 * Extracts a JSON object cleanly from LLM text output (handles occasional markdown fences).
 */
function parseJsonResponseText(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      return JSON.parse(fenced[1].trim());
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Réponse Groq non-JSON.');
  }
}

export interface GroqJsonCallParams {
  tier: 'quality' | 'fast';
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

export interface GroqJsonCallResult<T> {
  data: T;
  model: string;
  latencyMs: number;
  rateLimits?: GroqRateLimitSnapshot;
}

/**
 * Executes a structured JSON text completion on Groq with quota-aware retries and cooldowns.
 * Strictly for text tasks — never image or video generation.
 */
export async function groqChatJson<T>(params: GroqJsonCallParams): Promise<GroqJsonCallResult<T>> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    throw new Error('GROQ_API_KEY non configurée sur le serveur.');
  }
  if (isGroqInCooldown()) {
    throw new Error(
      `Groq en pause quota (${getGroqCooldownRemainingSec()}s restantes) — bascule automatique vers Gemini.`,
    );
  }

  const { model } = await selectVerifiedGroqModel(params.tier);
  const isReasoning = isReasoningGroqModel(model);
  const baseMaxTokens = params.maxTokens ?? (params.tier === 'quality' ? 4096 : 1400);
  // Reasoning models consume completion tokens for internal chain-of-thought before emitting JSON
  let effectiveMaxTokens = isReasoning
    ? Math.min(6144, Math.max(baseMaxTokens * 2, 3200))
    : Math.min(6144, Math.max(baseMaxTokens, 1200));
  let useStrictJsonFormat = true;
  const maxAttempts = 2;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const started = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 35_000);

    try {
      const requestBody: Record<string, unknown> = {
        model,
        temperature: params.temperature ?? 0.35,
        max_completion_tokens: effectiveMaxTokens,
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userPrompt },
        ],
      };
      if (useStrictJsonFormat) {
        requestBody.response_format = { type: 'json_object' };
      }
      if (/gpt-oss/i.test(model)) {
        requestBody.reasoning_effort = 'low';
      }

      const res = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      const rateLimits = captureRateLimitHeaders(res.headers);
      const latencyMs = Date.now() - started;

      if (res.status === 429) {
        const retryAfterSec = Math.max(1, Math.min(30, Number(res.headers.get('retry-after')) || 12));
        const bodyText = await res.text().catch(() => '');
        // If daily token limit or long retry, enter cooldown immediately so Gemini takes over cleanly
        if (retryAfterSec > 4 || /tokens per day|TPD|RPD/i.test(bodyText) || attempt === maxAttempts) {
          groqCooldownUntil = Date.now() + Math.max(20_000, retryAfterSec * 1000);
          throw new Error(`Quota Groq atteint (HTTP 429): ${sanitizeGroqError(bodyText)}`);
        }
        await new Promise((r) => setTimeout(r, retryAfterSec * 1000));
        continue;
      }

      if (res.status === 401 || res.status === 403) {
        const bodyText = await res.text().catch(() => '');
        groqCooldownUntil = Date.now() + 60_000;
        throw new Error(`Authentification Groq refusée (HTTP ${res.status}): ${sanitizeGroqError(bodyText)}`);
      }

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        if (res.status === 400 && /json_validate_failed/i.test(bodyText) && attempt < maxAttempts) {
          effectiveMaxTokens = Math.min(6144, effectiveMaxTokens + 1800);
          useStrictJsonFormat = false;
          continue;
        }
        const retryable = res.status >= 500 && attempt < maxAttempts;
        if (retryable) {
          await new Promise((r) => setTimeout(r, 700 * attempt));
          continue;
        }
        throw new Error(`Erreur Groq HTTP ${res.status}: ${sanitizeGroqError(bodyText)}`);
      }

      const payload = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = payload.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error('Réponse Groq vide.');
      }

      const parsed = parseJsonResponseText(content) as T;
      return {
        data: parsed,
        model,
        latencyMs,
        rateLimits,
      };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isAbortOrNet = /abort|network|fetch failed|ECONNRESET|ETIMEDOUT/i.test(msg);
      if (isAbortOrNet && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
        continue;
      }
      break;
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastErr instanceof Error
    ? new Error(sanitizeGroqError(lastErr.message))
    : new Error('Échec de la requête Groq.');
}

/**
 * Runs a minimal live diagnostic check against Groq:
 * 1. Verifies GROQ_API_KEY and discovers available chat models via GET /openai/v1/models
 * 2. Executes a tiny 1-token-budget chat ping (max_tokens: 12) on the verified fast model
 * Returns latency, verified models, rate-limit headers, and any sanitized error.
 */
export async function runGroqMinimalDiagnostic(): Promise<GroqDiagnosticResult> {
  const checkedAt = Date.now();
  const buildQuotaSummary = (
    qModel: string,
    fModel: string,
    limits?: GroqRateLimitSnapshot,
  ): string => {
    if (limits?.limitRequests || limits?.limitTokens) {
      return `Limites gratuites mesurées en direct sur ${fModel} : ${limits.limitRequests || '?'} req/jour (${limits.remainingRequests || '?'} restantes) · ${limits.limitTokens || '?'} tokens/min (${limits.remainingTokens || '?'} restants). Story Engine : ${qModel}.`;
    }
    return `Modèles Groq sélectionnés automatiquement via /openai/v1/models (Story : ${qModel} · Rapide : ${fModel}). Quotas gratuits appliqués automatiquement avec secours Gemini.`;
  };
  const routingPolicy =
    'Auto : Groq prioritaire pour Story Engine, reformulation, traduction FR/EN et packs TikTok ; secours automatique Gemini. Images, vidéos, QA visuelle et voix restent 100 % sur Gemini.';

  const apiKey = getGroqApiKey();
  if (!apiKey) {
    const res: GroqDiagnosticResult = {
      ok: false,
      configured: false,
      provider: 'groq',
      model: 'non configuré',
      qualityModel: 'auto',
      fastModel: 'auto',
      latencyMs: 0,
      availableChatModels: [],
      freeTierSummary: buildQuotaSummary('auto', 'auto'),
      routingPolicy,
      error: 'Variable serveur GROQ_API_KEY absente. Ajoutez-la dans Settings > Secrets côté serveur.',
      checkedAt,
    };
    lastDiagnostic = res;
    return res;
  }

  const started = Date.now();
  try {
    const { model: fastModel, availableChatModels } = await selectVerifiedGroqModel('fast', true);
    const { model: qualityModel } = await selectVerifiedGroqModel('quality', false);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    let reply = '';
    let rateLimits = lastRateLimits;

    try {
      const pingBody: Record<string, unknown> = {
        model: fastModel,
        temperature: 0,
        max_completion_tokens: isReasoningGroqModel(fastModel) ? 96 : 24,
        messages: [{ role: 'user', content: 'Reply with OK only.' }],
      };
      if (/gpt-oss/i.test(fastModel)) {
        pingBody.reasoning_effort = 'low';
      }
      const pingRes = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(pingBody),
        signal: controller.signal,
      });

      rateLimits = captureRateLimitHeaders(pingRes.headers);

      if (!pingRes.ok) {
        const errBody = await pingRes.text().catch(() => '');
        throw new Error(`HTTP ${pingRes.status}: ${sanitizeGroqError(errBody)}`);
      }

      const payload = (await pingRes.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      reply = String(payload.choices?.[0]?.message?.content || 'OK').trim().slice(0, 40);
      // Clear cooldown on successful live diagnostic
      groqCooldownUntil = 0;
    } finally {
      clearTimeout(timeout);
    }

    const result: GroqDiagnosticResult = {
      ok: true,
      configured: true,
      provider: 'groq',
      model: fastModel,
      qualityModel,
      fastModel,
      latencyMs: Date.now() - started,
      reply,
      availableChatModels,
      rateLimits,
      freeTierSummary: buildQuotaSummary(qualityModel, fastModel, rateLimits),
      routingPolicy,
      checkedAt: Date.now(),
    };
    lastDiagnostic = result;
    return result;
  } catch (err) {
    const message = sanitizeGroqError(err instanceof Error ? err.message : String(err));
    const result: GroqDiagnosticResult = {
      ok: false,
      configured: true,
      provider: 'groq',
      model: 'auto',
      qualityModel: 'auto',
      fastModel: 'auto',
      latencyMs: Date.now() - started,
      availableChatModels: modelCache?.chatModels || [],
      rateLimits: lastRateLimits,
      freeTierSummary: buildQuotaSummary('auto', 'auto', lastRateLimits),
      routingPolicy,
      error: message,
      checkedAt: Date.now(),
    };
    lastDiagnostic = result;
    return result;
  }
}
