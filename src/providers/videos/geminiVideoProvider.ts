import { geminiAi } from '../../server/geminiClient';
import { validateMimeMatchesBuffer } from '../../server/security';
import {
  VideoGenerationProvider,
  VideoGenerationRequest,
  VideoGenerationResult,
} from '../../types/media';

/**
 * Real Google Gemini Omni Flash / Veo Image-to-Video Provider using the Interactions API.
 * Strictly respects clip duration bounds (3s to 10s per clip) and never simulates clips.
 */
export class GeminiVideoProvider implements VideoGenerationProvider {
  readonly id = 'gemini_veo_omni';
  readonly name = 'Google Gemini Omni Flash / Veo';
  readonly minClipSec = 3;
  readonly maxClipSec = 10;

  isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY);
  }

  async generateClip(req: VideoGenerationRequest): Promise<VideoGenerationResult> {
    if (!this.isConfigured()) {
      throw new Error('GEMINI_API_KEY manquante sur le serveur.');
    }

    const clampedSec = Math.max(
      this.minClipSec,
      Math.min(this.maxClipSec, Math.round(req.durationSec || 5)),
    );
    const aspectRatio = req.aspectRatio || '9:16';
    const resolution = req.resolution || '720p';

    const inputParts: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    if (req.sourceImage) {
      inputParts.push({
        type: 'image',
        mime_type: req.sourceImage.mimeType,
        data: req.sourceImage.base64Data,
      });
    }

    if (req.referenceImages && req.referenceImages.length > 0) {
      for (const ref of req.referenceImages.slice(0, 2)) {
        inputParts.push({
          type: 'image',
          mime_type: ref.mimeType,
          data: ref.base64Data,
        });
      }
    }

    const motionPrompt = `${req.prompt}. Camera movement: ${req.cameraMovement}. Maintain exact character identity, face, wardrobe, objects, and setting from the reference image without morphing or abrupt scene changes.`;
    inputParts.push({
      type: 'text',
      text: motionPrompt,
    });

    const interaction = await (geminiAi.interactions.create as Function)(
      {
        model: 'gemini-omni-1.2-flash',
        input: inputParts,
        background: false,
        store: false,
        stream: false,
        response_format: {
          type: 'video',
          aspect_ratio: aspectRatio,
          duration: `${clampedSec}s`,
          resolution,
        },
      },
      { timeout: 300000 },
    );

    const videoPart = interaction?.output_video;
    if (!videoPart?.data) {
      throw new Error(
        'Aucune séquence vidéo retournée par gemini-omni-1.2-flash. Vérifiez votre clé API facturée dans Settings > Secrets.',
      );
    }

    const buffer = Buffer.from(videoPart.data, 'base64');
    const verifiedMime = validateMimeMatchesBuffer(buffer, 'video') || videoPart.mime_type || 'video/mp4';

    return {
      buffer,
      mimeType: verifiedMime,
      durationSec: clampedSec,
      width: aspectRatio === '9:16' ? (resolution === '1080p' ? 1080 : 720) : 1280,
      height: aspectRatio === '9:16' ? (resolution === '1080p' ? 1920 : 1280) : 720,
      provider: this.id,
      model: 'gemini-omni-1.2-flash',
      providerJobId: interaction?.id,
      estimatedCostUsd: null,
    };
  }
}
