import { getCloudflareEnvPresence } from '../../server/cloudflareClient';
import { validateMimeMatchesBuffer } from '../../server/security';
import { recordProviderUsage } from '../../server/usageTracker';
import {
  ImageGenerationProvider,
  ImageGenerationRequest,
  ImageGenerationResult,
} from '../../types/media';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
export const CLOUDFLARE_DEFAULT_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';

function scrubCfSecrets(raw: string, accountId?: string | null, apiToken?: string | null): string {
  let out = String(raw || 'Erreur Cloudflare Workers AI');
  if (apiToken && apiToken.length >= 6) out = out.split(apiToken).join('[CF_TOKEN_REDACTED]');
  if (accountId && accountId.length >= 6) out = out.split(accountId).join('[CF_ACCOUNT_REDACTED]');
  out = out.replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer [REDACTED]');
  return out.slice(0, 320);
}

/**
 * Production Image Provider backed by Cloudflare Workers AI (`@cf/black-forest-labs/flux-1-schnell`).
 * - Verified HTTP 200 live on Cloudflare Workers AI free tier (10,000 Neurons/day).
 * - Validates returned binary magic bytes before accepting any image.
 * - Never exposes CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN in errors or responses.
 * - Records every real call in the server UsageTracker.
 */
export class CloudflareImageProvider implements ImageGenerationProvider {
  readonly id = 'cloudflare_flux';
  readonly name = 'Cloudflare Workers AI (FLUX.1 Schnell)';

  isConfigured(): boolean {
    const env = getCloudflareEnvPresence();
    if (!env.configured) return false;
    const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    return /^[a-f0-9]{32}$/i.test(accountId);
  }

  async generateImage(req: ImageGenerationRequest): Promise<ImageGenerationResult> {
    const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

    if (!accountId || !apiToken || !/^[a-f0-9]{32}$/i.test(accountId)) {
      throw new Error(
        'Cloudflare Workers AI non configuré (CLOUDFLARE_ACCOUNT_ID 32 hex ou CLOUDFLARE_API_TOKEN manquant).',
      );
    }

    const model = CLOUDFLARE_DEFAULT_IMAGE_MODEL;
    const aspectRatio = req.aspectRatio || '9:16';
    const steps = req.costMode === 'cinematic' ? 6 : 4;

    const framingHint =
      aspectRatio === '9:16'
        ? 'Vertical 9:16 portrait composition, centered subject framed cleanly for vertical video, no text, no watermark, no split frames.'
        : 'High-detail cinematic composition, no text, no watermark.';

    const negativeBlock =
      req.negativeHints && req.negativeHints.length > 0
        ? ` Avoid: ${req.negativeHints.slice(0, 6).join(', ')}.`
        : '';

    // FLUX.1 Schnell works best with focused, descriptive prompts (<= 1400 chars)
    const cleanPrompt = `${req.prompt.trim().slice(0, 1150)}\n${framingHint}${negativeBlock}`;

    const runUrl = `${CF_API_BASE}/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
    const started = Date.now();
    let lastError = 'Erreur inconnue Cloudflare Workers AI';

    for (let attempt = 1; attempt <= 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 45_000);
      try {
        const resp = await fetch(runUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            prompt: cleanPrompt,
            steps,
          }),
          signal: ctrl.signal,
        });

        const contentType = (resp.headers.get('content-type') || '').toLowerCase();

        if (!resp.ok) {
          let detail = `HTTP ${resp.status}`;
          if (contentType.includes('application/json')) {
            const j = (await resp.json().catch(() => ({}))) as {
              errors?: Array<{ code?: number; message?: string }>;
            };
            if (Array.isArray(j.errors) && j.errors.length > 0) {
              detail = j.errors
                .map((e) => `${e.code ? `[${e.code}] ` : ''}${e.message || 'Erreur API'}`)
                .join(' · ');
            }
          } else {
            const txt = await resp.text().catch(() => '');
            if (txt) detail = txt;
          }
          lastError = scrubCfSecrets(`Cloudflare Workers AI (${resp.status}) : ${detail}`, accountId, apiToken);

          // Retry once on transient 5xx only
          if (resp.status >= 500 && resp.status < 600 && attempt < 2) {
            await new Promise((r) => setTimeout(r, 900));
            continue;
          }
          throw new Error(lastError);
        }

        let buffer: Buffer | null = null;
        if (contentType.includes('application/json')) {
          const jsonBody = (await resp.json()) as {
            result?: { image?: string };
            errors?: Array<{ code?: number; message?: string }>;
          };
          const b64 = jsonBody?.result?.image;
          if (typeof b64 === 'string' && b64.length > 32) {
            buffer = Buffer.from(b64, 'base64');
          } else {
            throw new Error('Cloudflare Workers AI n’a pas renvoyé le champ result.image.');
          }
        } else {
          buffer = Buffer.from(await resp.arrayBuffer());
        }

        const verifiedMime = buffer ? validateMimeMatchesBuffer(buffer, 'image') : null;
        if (!buffer || !verifiedMime) {
          throw new Error('Octets image invalides renvoyés par Cloudflare Workers AI.');
        }

        recordProviderUsage({
          jobId: req.jobId,
          provider: 'cloudflare',
          category: 'image',
          model,
          latencyMs: Date.now() - started,
          success: true,
          estimatedNeurons: steps * 3,
        });

        return {
          buffer,
          mimeType: verifiedMime,
          width: 1024,
          height: 1024,
          provider: this.id,
          model,
          estimatedCostUsd: null,
        };
      } catch (err) {
        lastError = scrubCfSecrets(err instanceof Error ? err.message : String(err), accountId, apiToken);
        if (attempt < 2 && /abort|timeout|fetch failed|502|503|504/i.test(lastError)) {
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        recordProviderUsage({
          jobId: req.jobId,
          provider: 'cloudflare',
          category: 'image',
          model,
          latencyMs: Date.now() - started,
          success: false,
          error: lastError,
        });
        throw new Error(lastError);
      } finally {
        clearTimeout(timer);
      }
    }

    throw new Error(lastError);
  }
}
