import { groqChatJson, isGroqConfigured, isGroqInCooldown, sanitizeGroqError } from './groqClient';
import { recordProviderUsage } from './usageTracker';

/**
 * Strictly text-only tasks eligible for Groq priority routing.
 * Image generation, video generation, multimodal QA, TTS, and audio alignment
 * are intentionally excluded and MUST always stay on Gemini / media providers.
 */
export type GroqEligibleTextTask =
  | 'story_analysis'
  | 'visual_bible'
  | 'storyboard'
  | 'narrative_idea'
  | 'translation'
  | 'tiktok_pack'
  | 'viral_hooks';

export interface RoutedTextResult<T> {
  data: T;
  provider: 'groq' | 'gemini';
  model: string;
  latencyMs: number;
  fallbackUsed: boolean;
  fallbackReason?: string;
}

export interface RoutedTextJsonParams<T> {
  task: GroqEligibleTextTask;
  groqTier: 'quality' | 'fast';
  groqSystemPrompt: string;
  groqUserPrompt: string;
  groqMaxTokens?: number;
  groqTemperature?: number;
  /** Optional structural validator; if Groq output fails validation, cleanly falls back to Gemini. */
  validate?: (candidate: unknown) => candidate is T;
  /** Gemini fallback executor (used automatically if Groq is unconfigured, rate-limited, or errors). */
  geminiFallback: () => Promise<T>;
  /** Optional override for testing/mocking the Groq call cleanly without network. */
  groqExecutor?: typeof groqChatJson;
}

const ELIGIBLE_TASKS = new Set<string>([
  'story_analysis',
  'visual_bible',
  'storyboard',
  'narrative_idea',
  'translation',
  'tiktok_pack',
  'viral_hooks',
]);

export function isTaskEligibleForGroq(task: string): task is GroqEligibleTextTask {
  return ELIGIBLE_TASKS.has(task);
}

/**
 * Automatic Text Provider Selector:
 * 1. Uses Groq FIRST for compatible text tasks when GROQ_API_KEY is configured and not rate-limited.
 * 2. Falls back transparently to Gemini (`gemini-4-hydrogen`) if Groq is absent, rate-limited, errors, or fails validation.
 * 3. NEVER routes image, video, multimodal QA, or audio tasks to Groq.
 */
export async function routeStructuredTextJson<T>(
  params: RoutedTextJsonParams<T>,
): Promise<RoutedTextResult<T>> {
  let fallbackReason: string | undefined;

  if (isTaskEligibleForGroq(params.task) && (params.groqExecutor || (isGroqConfigured() && !isGroqInCooldown()))) {
    const exec = params.groqExecutor || groqChatJson;
    const groqStart = Date.now();
    try {
      const groqRes = await exec<T>({
        tier: params.groqTier,
        systemPrompt: params.groqSystemPrompt,
        userPrompt: params.groqUserPrompt,
        maxTokens: params.groqMaxTokens,
        temperature: params.groqTemperature,
      });

      if (!params.validate || params.validate(groqRes.data)) {
        if (!params.groqExecutor) {
          recordProviderUsage({
            provider: 'groq',
            category: 'text',
            model: groqRes.model,
            latencyMs: groqRes.latencyMs,
            success: true,
          });
        }
        return {
          data: groqRes.data,
          provider: 'groq',
          model: groqRes.model,
          latencyMs: groqRes.latencyMs,
          fallbackUsed: false,
        };
      }
      fallbackReason = 'Validation JSON Groq incomplète — bascule vers Gemini.';
    } catch (err) {
      fallbackReason = sanitizeGroqError(err instanceof Error ? err.message : String(err));
      if (!params.groqExecutor) {
        recordProviderUsage({
          provider: 'groq',
          category: 'text',
          model: params.groqTier === 'quality' ? 'groq-quality' : 'groq-fast',
          latencyMs: Date.now() - groqStart,
          success: false,
          error: fallbackReason,
        });
      }
      console.warn(`[TextRouter] Groq (${params.task}) fallback -> Gemini: ${fallbackReason}`);
    }
  } else if (isGroqConfigured() && isGroqInCooldown()) {
    fallbackReason = 'Groq temporairement en pause quota — bascule automatique vers Gemini.';
  }

  // Fallback to Gemini (or primary if Groq is not configured)
  const started = Date.now();
  try {
    const data = await params.geminiFallback();
    const latencyMs = Date.now() - started;
    if (!params.groqExecutor) {
      recordProviderUsage({
        provider: 'gemini',
        category: 'text',
        model: 'gemini-4-hydrogen',
        latencyMs,
        success: true,
      });
    }
    return {
      data,
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      latencyMs,
      fallbackUsed: Boolean(fallbackReason),
      fallbackReason,
    };
  } catch (err) {
    if (!params.groqExecutor) {
      recordProviderUsage({
        provider: 'gemini',
        category: 'text',
        model: 'gemini-4-hydrogen',
        latencyMs: Date.now() - started,
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    throw err;
  }
}
