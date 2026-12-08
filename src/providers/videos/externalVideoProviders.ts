import {
  VideoGenerationProvider,
  VideoGenerationRequest,
  VideoGenerationResult,
} from '../../types/media';

/**
 * Extensible Kling AI Image-to-Video provider adapter.
 */
export class KlingVideoProvider implements VideoGenerationProvider {
  readonly id = 'kling_video';
  readonly name = 'Kling AI Video';
  readonly minClipSec = 5;
  readonly maxClipSec = 10;

  isConfigured(): boolean {
    return Boolean(process.env.KLING_ACCESS_KEY && process.env.KLING_SECRET_KEY);
  }

  async generateClip(_req: VideoGenerationRequest): Promise<VideoGenerationResult> {
    if (!this.isConfigured()) {
      throw new Error('Kling AI non configuré (KLING_ACCESS_KEY / KLING_SECRET_KEY absents).');
    }
    throw new Error('Connecteur Kling AI prêt pour activation — Google Gemini Omni Flash / Veo est actif par défaut.');
  }
}

/**
 * Extensible Runway Gen Image-to-Video provider adapter.
 */
export class RunwayVideoProvider implements VideoGenerationProvider {
  readonly id = 'runway_video';
  readonly name = 'Runway Video API';
  readonly minClipSec = 4;
  readonly maxClipSec = 10;

  isConfigured(): boolean {
    return Boolean(process.env.RUNWAY_API_KEY);
  }

  async generateClip(_req: VideoGenerationRequest): Promise<VideoGenerationResult> {
    if (!this.isConfigured()) {
      throw new Error('Runway API non configurée (RUNWAY_API_KEY absent).');
    }
    throw new Error('Connecteur Runway prêt pour activation — Google Gemini Omni Flash / Veo est actif par défaut.');
  }
}
