import { execFileSync } from 'child_process';
import {
  CLOUDFLARE_DEFAULT_IMAGE_MODEL,
  CloudflareImageProvider,
} from '../providers/images/cloudflareImageProvider';
import { GeminiImageProvider } from '../providers/images/geminiImageProvider';
import { KlingImageProvider } from '../providers/images/klingImageProvider';
import { GeminiVideoProvider } from '../providers/videos/geminiVideoProvider';
import { KlingVideoProvider, RunwayVideoProvider } from '../providers/videos/externalVideoProviders';
import {
  CLOUDFLARE_TTS_MODEL,
  CloudflareVoiceProvider,
  ElevenLabsVoiceProvider,
  GeminiVoiceProvider,
  isGeminiTtsInCooldown,
} from '../providers/voices/voiceProviders';
import { GeminiSubtitleAlignmentProvider } from './subtitleEngine';
// Voix locale sans clé : Piper ou espeak détectés sur la machine.
import { LocalVoiceProvider, detectLocalTts } from '../providers/voices/localVoiceProvider';
import { getCloudflareEnvPresence } from '../server/cloudflareClient';
import { getLastGroqDiagnostic, isGroqConfigured } from '../server/groqClient';
import { CostEstimateSummary } from '../types/jobs';
import {
  ImageGenerationProvider,
  ProviderStatusSummary,
  SubtitleAlignmentProvider,
  VideoGenerationProvider,
  VoiceGenerationProvider,
} from '../types/media';
import { CostMode, VisualStyle } from '../types/story';

export const imageProviders: Record<string, ImageGenerationProvider> = {
  cloudflare_flux: new CloudflareImageProvider(),
  gemini_image: new GeminiImageProvider(),
  kling_image: new KlingImageProvider(),
};

export const videoProviders: Record<string, VideoGenerationProvider> = {
  gemini_veo_omni: new GeminiVideoProvider(),
  kling_video: new KlingVideoProvider(),
  runway_video: new RunwayVideoProvider(),
};

export const voiceProviders: Record<string, VoiceGenerationProvider> = {
  gemini_tts: new GeminiVoiceProvider(),
  cloudflare_aura_en: new CloudflareVoiceProvider(),
  elevenlabs_tts: new ElevenLabsVoiceProvider(),
  local_tts: new LocalVoiceProvider(),
};

export const alignmentProvider: SubtitleAlignmentProvider = new GeminiSubtitleAlignmentProvider();

export function getActiveImageProvider(preferredId?: string): ImageGenerationProvider {
  if (preferredId && imageProviders[preferredId]?.isConfigured()) {
    return imageProviders[preferredId];
  }
  // Priority: Cloudflare Workers AI FLUX.1 Schnell (verified HTTP 200), fallback: Gemini Image
  if (imageProviders.cloudflare_flux.isConfigured()) {
    return imageProviders.cloudflare_flux;
  }
  return imageProviders.gemini_image;
}

/**
 * Returns the ordered fallback chain of configured image providers (Cloudflare first, Gemini fallback).
 */
export function getImageProviderChain(preferredId?: string): ImageGenerationProvider[] {
  const ordered: ImageGenerationProvider[] = [];
  const pushIfConfigured = (p?: ImageGenerationProvider) => {
    if (p && p.isConfigured() && !ordered.some((o) => o.id === p.id)) {
      ordered.push(p);
    }
  };
  if (preferredId) pushIfConfigured(imageProviders[preferredId]);
  pushIfConfigured(imageProviders.cloudflare_flux);
  pushIfConfigured(imageProviders.gemini_image);
  pushIfConfigured(imageProviders.kling_image);
  return ordered;
}

export function getActiveVideoProvider(preferredId?: string): VideoGenerationProvider {
  if (preferredId && videoProviders[preferredId]?.isConfigured()) {
    return videoProviders[preferredId];
  }
  return getVideoProviderChain()[0] || videoProviders.gemini_veo_omni;
}

export function getActiveVoiceProvider(preferredId?: string): VoiceGenerationProvider {
  if (preferredId && voiceProviders[preferredId]?.isConfigured()) {
    return voiceProviders[preferredId];
  }
  return getVoiceProviderChain('fr')[0] || voiceProviders.local_tts;
}

/**
 * Chaîne vocale par langue, Gemini optionnel :
 * - ElevenLabs premier choix FR et EN quand ELEVENLABS_API_KEY est présente.
 * - Secours automatique : voix locale Piper/espeak, Cloudflare Aura-2 en EN,
 *   puis Gemini seulement si sa clé est présente.
 * Une clé absente, invalide ou en erreur bascule donc sans blocage et
 * sans jamais produire une vidéo muette en silence.
 */
export function getVoiceProviderChain(language: 'fr' | 'en' = 'fr'): VoiceGenerationProvider[] {
  const ordered: VoiceGenerationProvider[] = [];
  const push = (provider?: VoiceGenerationProvider) => {
    if (provider && provider.isConfigured() && !ordered.some((o) => o.id === provider.id)) {
      ordered.push(provider);
    }
  };
  // ElevenLabs d'abord, dans les deux langues, dès que la clé est détectée.
  push(voiceProviders.elevenlabs_tts);
  // La voix locale n'entre que si un moteur réel est détecté pour la langue.
  if (detectLocalTts(language)) push(voiceProviders.local_tts);
  if (language === 'en') push(voiceProviders.cloudflare_aura_en);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  if (hasGemini) push(voiceProviders.gemini_tts);
  return ordered;
}

// Fournisseurs vidéo réellement configurés : sans eux, on bascule
// immédiatement sur l'animation cinéma FFmpeg, sans attente inutile.
export function getVideoProviderChain(): VideoGenerationProvider[] {
  return Object.values(videoProviders).filter((provider) => provider.isConfigured());
}

/**
 * Decides which scenes receive full AI Image-to-Video animation vs smooth FFmpeg cinema motion,
 * honoring Economy / Smart / Cinematic cost tiers transparently.
 */
export function shouldAnimateSceneWithAiVideo(params: {
  costMode: CostMode;
  visualStyle: VisualStyle;
  sceneIndex: number;
  totalScenes: number;
}): boolean {
  if (params.visualStyle === 'stickman_2_5d') return false;
  if (params.costMode === 'economy') return false;
  if (params.costMode === 'cinematic') return true;
  // Smart mode: animate opening hook, key dramatic turns (every 3rd scene), and climax/ending
  return (
    params.sceneIndex === 0 ||
    params.sceneIndex === params.totalScenes - 1 ||
    params.sceneIndex % 3 === 0
  );
}

/**
 * Pre-generation transparent call & resource estimator (never invents fake USD prices).
 */
export function buildGenerationEstimate(params: {
  targetMinutes: number;
  visualStyle: VisualStyle;
  costMode: CostMode;
  languages: ('fr' | 'en')[];
}): CostEstimateSummary {
  const mins = Math.max(0.5, Math.min(20, Number(params.targetMinutes) || 1));
  // Scènes calibrées sur le rythme de rétention, environ une par 4,85 s.
  const estimatedScenes = Math.max(6, Math.round((mins * 60) / 4.85));
  const isStickman = params.visualStyle === 'stickman_2_5d';
  const aiImageCalls = isStickman ? 0 : estimatedScenes + 2; // scenes + up to 2 character refs
  const aiVideoClips = isStickman
    ? 0
    : params.costMode === 'economy'
      ? 0
      : params.costMode === 'cinematic'
        ? estimatedScenes
        : Math.max(2, Math.ceil(estimatedScenes / 3));
  const ttsCalls = estimatedScenes * Math.max(1, params.languages.length);
  const qaCalls = isStickman ? 0 : estimatedScenes;

  const cfReady = imageProviders.cloudflare_flux.isConfigured();
  const imgEngineLabel = cfReady
    ? 'Cloudflare FLUX.1 Schnell'
    : process.env.GEMINI_API_KEY
      ? 'Gemini Image'
      : 'décors procéduraux locaux (sans clé)';

  const note = isStickman
    ? 'Mode Stickman 2.5D : narration, storyboard, voix off et montage MP4 complet.'
    : params.costMode === 'economy'
      ? `Mode Economy : ${aiImageCalls} images IA via ${imgEngineLabel} + animation cinéma FFmpeg (zoom/pan fluides, 0 clip vidéo IA payant) + MP4 vérifié.`
      : params.costMode === 'smart'
        ? `Mode Smart : ${aiImageCalls} images IA via ${imgEngineLabel} + tentative ${aiVideoClips} clips vidéo IA sur scènes clés (repli automatique animation cinéma FFmpeg si aucun moteur vidéo payant actif).`
        : `Mode Cinematic : ${aiImageCalls} images haute qualité (${imgEngineLabel}) + tentative ${aiVideoClips} clips vidéo IA + contrôle qualité visuel + MP4 vérifié.`;

  return {
    costMode: params.costMode,
    visualStyle: params.visualStyle,
    estimatedScenes,
    aiImageCalls,
    aiVideoClips,
    ttsCalls,
    qaCalls,
    note,
  };
}

let cachedFfmpegAvailable: boolean | null = null;
export function isFfmpegAvailable(): boolean {
  if (cachedFfmpegAvailable !== null) return cachedFfmpegAvailable;
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    cachedFfmpegAvailable = true;
  } catch {
    cachedFfmpegAvailable = false;
  }
  return cachedFfmpegAvailable;
}

export function getProviderStatuses(): ProviderStatusSummary[] {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  const hasGroq = isGroqConfigured();
  const hasCloudflare = imageProviders.cloudflare_flux.isConfigured();
  const cfEnv = getCloudflareEnvPresence();
  const groqDiag = getLastGroqDiagnostic();
  return [
    {
      id: 'groq_text',
      category: 'story',
      name: 'Groq Text Engine (Prioritaire texte)',
      model: groqDiag
        ? `${groqDiag.qualityModel} · ${groqDiag.fastModel}`
        : 'openai/gpt-oss-120b · openai/gpt-oss-20b (auto)',
      configured: hasGroq,
      requiresPaidBilling: false,
      notes:
        'Prioritaire pour Story Engine, reformulation narrative, traduction FR/EN et packs TikTok, sans Gemini. Secours : mode local.' ,
    },
    {
      id: 'gemini_story',
      category: 'story',
      name: 'Gemini Story Fallback & Visual QA (Multimodal)',
      model: 'gemini-4-hydrogen',
      configured: hasGemini,
      requiresPaidBilling: false,
      notes: 'Optionnel : juge multimodal 100 pts et secours texte. Sans clé Gemini, Groq ou le mode local prennent le relais.',
    },
    {
      id: 'cloudflare_flux',
      category: 'image',
      name: 'Cloudflare Workers AI · FLUX.1 Schnell (Prioritaire images)',
      model: CLOUDFLARE_DEFAULT_IMAGE_MODEL,
      configured: hasCloudflare,
      requiresPaidBilling: false,
      notes: hasCloudflare
        ? 'Actif en priorité pour toutes les images de scènes (secours automatique Gemini). Palier gratuit : 10 000 Neurons / jour (non illimité).'
        : cfEnv.accountIdPresent || cfEnv.apiTokenPresent
          ? 'Configuration incomplète : vérifiez CLOUDFLARE_ACCOUNT_ID (32 caractères hex) et CLOUDFLARE_API_TOKEN.'
          : 'Configurez CLOUDFLARE_ACCOUNT_ID et CLOUDFLARE_API_TOKEN dans les Secrets pour la génération d’images prioritaire.',
    },
    {
      id: 'gemini_image',
      category: 'image',
      name: 'Google Gemini Image (Secours images)',
      model: 'gemini-3.1-flash-lite-image / gemini-nano-banana-2.1',
      configured: hasGemini,
      requiresPaidBilling: true,
      notes: 'Secours automatique si Cloudflare Workers AI atteint son quota ou renvoie une erreur. Nécessite une clé Gemini facturée.',
    },
    {
      id: 'kling_image',
      category: 'image',
      name: 'Kling Image API',
      model: 'kling-image',
      configured: imageProviders.kling_image.isConfigured(),
      requiresPaidBilling: true,
      notes: 'Optionnel via KLING_ACCESS_KEY et KLING_SECRET_KEY.',
    },
    {
      id: 'gemini_veo_omni',
      category: 'video',
      name: 'Google Gemini Omni Flash / Veo (Vidéo IA native)',
      model: 'gemini-omni-1.2-flash',
      configured: hasGemini,
      requiresPaidBilling: true,
      notes: 'Image-to-Video natif 9:16 via Interactions API (compte Gemini facturé requis). Sans facturation, ReelStick applique une animation cinéma FFmpeg (Ken Burns + transitions fluides) clairement signalée.',
    },
    {
      id: 'kling_video',
      category: 'video',
      name: 'Kling AI Video',
      model: 'kling-video',
      configured: videoProviders.kling_video.isConfigured(),
      requiresPaidBilling: true,
      notes: 'Optionnel via KLING_ACCESS_KEY et KLING_SECRET_KEY.',
    },
    {
      id: 'runway_video',
      category: 'video',
      name: 'Runway Video API',
      model: 'runway-gen',
      configured: videoProviders.runway_video.isConfigured(),
      requiresPaidBilling: true,
      notes: 'Optionnel via RUNWAY_API_KEY.',
    },
    {
      id: 'gemini_tts',
      category: 'voice',
      name: 'Google Gemini 3.8 TTS (FR & EN)',
      model: 'gemini-3.8-flash-lite-tts',
      configured: hasGemini,
      requiresPaidBilling: false,
      notes: 'Optionnel : voix FR et EN si clé présente. Sans Gemini : ElevenLabs, Cloudflare en EN, ou voix locale.',
    },
    {
      id: 'cloudflare_aura_en',
      category: 'voice',
      name: 'Cloudflare Workers AI · Deepgram Aura-2 (Secours EN)',
      model: CLOUDFLARE_TTS_MODEL,
      configured: voiceProviders.cloudflare_aura_en.isConfigured(),
      requiresPaidBilling: false,
      notes: 'Synthèse vocale anglaise (EN) sur Workers AI (palier gratuit 10 000 Neurons/jour) utilisée automatiquement en secours si Gemini TTS atteint son quota.',
    },
    {
      id: 'elevenlabs_tts',
      category: 'voice',
      name: 'ElevenLabs Multilingual v2',
      model: 'eleven_multilingual_v2',
      configured: voiceProviders.elevenlabs_tts.isConfigured(),
      requiresPaidBilling: true,
      notes: 'Premier choix de voix FR et EN quand ELEVENLABS_API_KEY est présente dans .env ; bascule automatique vers Piper local ou Cloudflare EN si elle échoue.',
    },
    {
      id: 'gemini_transcribe',
      category: 'alignment',
      name: 'Gemini 3.5 Transcribe Alignment',
      model: 'gemini-3.5-transcribe',
      configured: hasGemini,
      requiresPaidBilling: false,
      notes: 'Alignement mot-à-mot des sous-titres avec repli énergétique WAV haute précision.',
    },
    {
      id: 'local_tts',
      category: 'voice',
      name: 'Voix locale Piper / espeak (sans clé)',
      model: detectLocalTts('fr')?.label || detectLocalTts('en')?.label || 'non détectée',
      configured: Boolean(detectLocalTts('fr') || detectLocalTts('en')),
      requiresPaidBilling: false,
      notes:
        'Voix FR et EN 100 % locale si Piper (modèle déclaré dans .env) ou espeak-ng est installé. Aucune clé, aucun envoi réseau.',
    },
    {
      id: 'local_storyboard',
      category: 'story',
      name: 'Storyboard local (sans clé)',
      model: 'reelstick-local',
      configured: true,
      requiresPaidBilling: false,
      notes:
        'Sans Groq ni Gemini, le storyboard est construit localement depuis ton prompt, avec décors procéduraux. Qualité plus simple, mais vidéo toujours produite.',
    },
    {
      id: 'ffmpeg_server',
      category: 'export',
      name: 'FFmpeg Server MP4 Renderer + FFprobe',
      model: 'H.264 / AAC / 1080×1920 30fps',
      configured: isFfmpegAvailable(),
      requiresPaidBilling: false,
      notes: 'Rendu MP4 réel côté serveur avec normalisation audio et vérification FFprobe.',
    },
  ];
}
