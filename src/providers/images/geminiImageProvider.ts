import { geminiAi, withRetry } from '../../server/geminiClient';
import { validateMimeMatchesBuffer } from '../../server/security';
import { recordProviderUsage } from '../../server/usageTracker';
import {
  ImageGenerationProvider,
  ImageGenerationRequest,
  ImageGenerationResult,
} from '../../types/media';

/**
 * Real Google Gemini Image Generation Provider:
 * - Economy / Smart: 'gemini-3.1-flash-lite-image' (Nano Banana)
 * - Cinematic: 'gemini-nano-banana-2.1' (Nano Banana Pro, 1K vertical 9:16)
 * Supports native multimodal character reference images via inlineData parts.
 * NEVER falls back to SVG or simulated placeholder images.
 */
export class GeminiImageProvider implements ImageGenerationProvider {
  readonly id = 'gemini_image';
  readonly name = 'Google Gemini Image (Nano Banana / Pro)';

  isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY);
  }

  async generateImage(req: ImageGenerationRequest): Promise<ImageGenerationResult> {
    if (!this.isConfigured()) {
      throw new Error('GEMINI_API_KEY manquante sur le serveur.');
    }

    const usePro = req.costMode === 'cinematic';
    const model = usePro ? 'gemini-nano-banana-2.1' : 'gemini-3.1-flash-lite-image';
    const aspectRatio = req.aspectRatio || '9:16';

    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [];

    // Pass persistent character / visual reference images first for cross-scene identity consistency
    if (req.referenceImages && req.referenceImages.length > 0) {
      for (const ref of req.referenceImages.slice(0, 3)) {
        parts.push({
          text: `REFERENCE IMAGE for consistent visual identity (${ref.label}): Keep the exact face, hair, clothing, colors, and proportions of this character.`,
        });
        parts.push({
          inlineData: {
            mimeType: ref.mimeType,
            data: ref.base64Data,
          },
        });
      }
    }

    const negativeBlock =
      req.negativeHints && req.negativeHints.length > 0
        ? `\nSTRICTLY AVOID: ${req.negativeHints.join(', ')}, text overlays, subtitles, watermarks, logos, split panels.`
        : '\nSTRICTLY AVOID: text overlays, subtitles, watermarks, logos, split panels, deformed faces.';

    parts.push({
      text: `${req.prompt}\n\nVertical ${aspectRatio} full-bleed cinematic frame.${negativeBlock}`,
    });

    const config: Record<string, unknown> = {
      imageConfig: usePro
        ? { aspectRatio, imageSize: '1K' }
        : { aspectRatio },
    };

    const started = Date.now();
    try {
      const response = await withRetry(() =>
        geminiAi.models.generateContent({
          model,
          contents: { parts },
          config,
        }),
      );

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const buffer = Buffer.from(part.inlineData.data, 'base64');
          const verifiedMime = validateMimeMatchesBuffer(buffer, 'image');
          if (!verifiedMime) {
            throw new Error('Le fournisseur image a renvoyé des données binaires non valides.');
          }
          recordProviderUsage({
            jobId: req.jobId,
            provider: 'gemini',
            category: 'image',
            model,
            latencyMs: Date.now() - started,
            success: true,
          });
          return {
            buffer,
            mimeType: verifiedMime,
            width: aspectRatio === '9:16' ? 768 : 1024,
            height: aspectRatio === '9:16' ? 1344 : 1024,
            provider: this.id,
            model,
            estimatedCostUsd: null,
          };
        }
      }

      throw new Error(
        `Aucune image renvoyée par ${model}. Vérifiez la clé API facturée dans Settings > Secrets ou ajustez le prompt.`,
      );
    } catch (err) {
      recordProviderUsage({
        jobId: req.jobId,
        provider: 'gemini',
        category: 'image',
        model,
        latencyMs: Date.now() - started,
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }
}
