import { GoogleGenAI } from '@google/genai';

const USER_AGENT_HEADERS = {
  'User-Agent': 'aistudio-build',
};

export function createGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: USER_AGENT_HEADERS,
    },
  });
}

/**
 * Dedicated v1beta client required for Gemini 3.8 TTS (speechMetadata/speechConfig)
 * and Gemini 3.5 Transcribe audio alignment.
 */
export function createGeminiAudioClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: USER_AGENT_HEADERS,
    },
  });
}

// Clients Gemini paresseux : créés seulement au premier usage réel,
// pour que le mode sans Gemini démarre sans avertissement ni clé.
function lazyGeminiClient(factory: () => GoogleGenAI): GoogleGenAI {
  let instance: GoogleGenAI | null = null;
  return new Proxy({} as GoogleGenAI, {
    get(_target, prop) {
      if (!process.env.GEMINI_API_KEY) {
        throw new Error(
          'Gemini n’est pas configuré : ajoute GEMINI_API_KEY dans .env, ou utilise le mode sans Gemini (Groq, Cloudflare ou mode local).',
        );
      }
      if (!instance) instance = factory();
      const value = Reflect.get(instance as object, prop, instance);
      return typeof value === 'function' ? value.bind(instance) : value;
    },
  });
}

// Client texte/image Gemini, instancié à la demande uniquement.
export const geminiAi = lazyGeminiClient(createGeminiClient);

// Client audio Gemini, instancié à la demande uniquement.
export const geminiAudioAi = lazyGeminiClient(createGeminiAudioClient);

export async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const retryable = /429|500|502|503|504|temporar|overloaded|unavailable|timeout/i.test(msg);
      if (!retryable || attempt === maxAttempts) break;
      await new Promise((r) => setTimeout(r, 750 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastErr;
}

export function extractApiError(err: unknown): { status: number; message: string; isBillingOrQuota: boolean } {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403/i.test(msg)) {
    return {
      status: 403,
      message:
        'Accès refusé par Gemini (clé API invalide ou modèle facturé requis). Vérifiez votre clé dans Settings > Secrets.',
      isBillingOrQuota: true,
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota|billing/i.test(msg)) {
    return {
      status: 429,
      message:
        'Quota Gemini atteint ou clé API facturée requise pour ce modèle (Nano Banana / Veo). Activez une clé facturée dans Settings > Secrets ou utilisez le style Stickman 2.5D.',
      isBillingOrQuota: true,
    };
  }
  if (/NOT_FOUND|404/i.test(msg)) {
    return {
      status: 404,
      message: `Modèle ou ressource IA introuvable : ${msg}`,
      isBillingOrQuota: false,
    };
  }
  return {
    status: 500,
    message: msg || 'Erreur serveur lors de la génération IA.',
    isBillingOrQuota: false,
  };
}
