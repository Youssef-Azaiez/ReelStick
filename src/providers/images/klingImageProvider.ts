import {
  ImageGenerationProvider,
  ImageGenerationRequest,
  ImageGenerationResult,
} from '../../types/media';

/**
 * Extensible Kling Image Provider adapter.
 * Checks KLING_ACCESS_KEY & KLING_SECRET_KEY cleanly; never fabricates mock images.
 */
export class KlingImageProvider implements ImageGenerationProvider {
  readonly id = 'kling_image';
  readonly name = 'Kling Image API';

  isConfigured(): boolean {
    return Boolean(process.env.KLING_ACCESS_KEY && process.env.KLING_SECRET_KEY);
  }

  async generateImage(_req: ImageGenerationRequest): Promise<ImageGenerationResult> {
    if (!this.isConfigured()) {
      throw new Error(
        'Kling Image API non configurée (variables serveur KLING_ACCESS_KEY / KLING_SECRET_KEY absentes).',
      );
    }
    throw new Error(
      'Kling Image API prête pour branchement JWT sur endpoint officiel api.klingai.com — utilisez Google Gemini Image par défaut.',
    );
  }
}
