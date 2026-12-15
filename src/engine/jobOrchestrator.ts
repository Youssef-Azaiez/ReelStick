import crypto from 'crypto';
import fs from 'fs';
import {
  computePromptHash,
  findCachedAssetByHash,
  findCachedAssetByHashAnyProject,
  getAssetFilePath,
  listGenerationJobs,
  loadGenerationJob,
  loadServerProject,
  readMediaAssetBuffer,
  saveGenerationJob,
  saveMediaAsset,
  saveServerProject,
} from '../providers/storage/diskStorage';
import { analyzeWavBufferServer } from '../providers/voices/voiceProviders';
import { extractApiError } from '../server/geminiClient';
import { loadMusicBufferForExport } from '../server/musicLoader';
import { getJobUsageSummary, recordProviderUsage } from '../server/usageTracker';
import {
  createInitialJobSteps,
  FinalMp4ExportMeta,
  GenerationJob,
  GenerationStepKey,
} from '../types/jobs';
import { ImageGenerationRequest, ImageGenerationResult } from '../types/media';
import { CostMode, QualityCheckResult, StoryBible, StructuredScene, VisualStyle } from '../types/story';
import { VideoLanguage, VideoProject, VideoScene, VoiceName } from '../types/video';
import { exportProjectToServerMp4 } from './ffmpegExportEngine';
// La durée d'écran de chaque scène suit la narration réelle, respiration comprise.
import { defaultVoiceForLanguage, sceneScreenDurationSec } from './voiceSync';
import { evaluateSceneImageQuality } from './imageQualityControl';
import {
  analyzeSynopsis,
  buildStructuredStoryboard,
  createVisualBible,
  generatePublicationPack,
  getVisualStyleDirective,
} from './storyEngine';
import {
  alignmentProvider,
  buildGenerationEstimate,
  getActiveVideoProvider,
  getImageProviderChain,
  getVideoProviderChain,
  getVoiceProviderChain,
  shouldAnimateSceneWithAiVideo,
} from './videoGenerationEngine';
// Parallélisation bornée, déduplication et attentes bornées du pipeline.
import {
  concurrencyFromEnv,
  createProgressThrottle,
  groupByKey,
  mapWithConcurrency,
  withTimeout,
} from './performance';
// Décors procéduraux locaux : jamais d'écran vide sans fournisseur d'images.
import { buildProceduralSceneSvg } from './localMode';
// Débit du moteur vocal principal, pour calibrer le script de rétention.
import { speechRateForProvider } from './retention';
// Message clair quand aucune voix n'est disponible pour la langue.
import { missingVoiceMessage } from '../providers/voices/localVoiceProvider';

export interface CreateJobInput {
  synopsis: string;
  targetMinutes: number;
  visualStyle: VisualStyle;
  costMode: CostMode;
  languages: ('fr' | 'en')[];
  primaryLanguage?: VideoLanguage;
  format?: 'full60' | 'series';
  voice?: VoiceName;
  musicTrackId?: string;
  includeSubtitles?: boolean;
}

const activeControllers = new Map<string, AbortController>();

/**
 * Generates a real scene image using the ordered multi-provider chain:
 * 1. Cloudflare Workers AI (`@cf/black-forest-labs/flux-1-schnell`) when configured
 * 2. Automatic fallback to Gemini Image (`gemini-3.1-flash-lite-image` / Pro) if Cloudflare errors or hits quota
 * Never fabricates SVG or fake placeholder images.
 */
async function generateImageWithFallback(
  req: ImageGenerationRequest,
): Promise<ImageGenerationResult | null> {
  const chain = getImageProviderChain();
  // Sans fournisseur d'images, l'appelant bascule sur les décors procéduraux.
  if (chain.length === 0) return null;
  for (const provider of chain) {
    try {
      // Attente bornée par fournisseur : bascule rapide vers le secours.
      return await withTimeout(provider.generateImage(req), 50_000, provider.name);
    } catch (err) {
      const { message } = extractApiError(err);
      console.warn(`[ImagePipeline] ${provider.id} a échoué, tentative secours: ${message}`);
    }
  }
  return null;
}

// Fabrique et enregistre un décor procédural local pour une scène.
function saveProceduralSceneImage(params: {
  projectId: string;
  scene: VideoScene;
  sceneIndex: number;
  promptHash: string;
}): { assetId: string; url: string } {
  const svg = buildProceduralSceneSvg({
    prompt: params.scene.visualPrompt || params.scene.narration,
    narration: params.scene.narration,
    sceneIndex: params.sceneIndex,
    includeStickman: true,
    // Première seconde : décor étrange qui arrête le scroll.
    hook: params.sceneIndex === 0,
  });
  const asset = saveMediaAsset({
    projectId: params.projectId,
    sceneId: params.scene.id,
    kind: 'scene_image',
    buffer: Buffer.from(svg, 'utf8'),
    mimeType: 'image/svg+xml',
    provider: 'procedural_local',
    model: 'reelstick-procedural-svg',
    promptHash: params.promptHash,
    metadata: { sceneNumber: params.sceneIndex + 1 },
  });
  return { assetId: asset.assetId, url: asset.url };
}

async function synthesizeVoiceWithFallback(req: {
  text: string;
  language: 'fr' | 'en';
  voice: string;
  jobId?: string;
}) {
  const chain = getVoiceProviderChain(req.language);
  if (chain.length === 0) {
    throw new Error(missingVoiceMessage(req.language));
  }
  let lastErr: unknown;
  for (const provider of chain) {
    try {
      // Attente bornée : un moteur vocal lent laisse la place au secours.
      return await withTimeout(provider.synthesize(req), 45_000, provider.name);
    } catch (err) {
      lastErr = err;
      const { message } = extractApiError(err);
      console.warn(`[VoicePipeline] ${provider.id} a échoué, tentative secours: ${message}`);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Échec de synthèse vocale sur tous les moteurs.');
}

function recalcProgress(job: GenerationJob): number {
  const total = job.steps.length || 12;
  let score = 0;
  for (const s of job.steps) {
    if (s.status === 'completed' || s.status === 'skipped') {
      score += 1;
    } else if (s.status === 'running') {
      const frac =
        s.totalItems > 0 ? Math.min(0.95, s.completedItems / s.totalItems) : 0.25;
      score += frac;
    }
  }
  return Math.min(100, Math.round((score / total) * 100));
}

function updateStep(
  job: GenerationJob,
  key: GenerationStepKey,
  patch: Partial<GenerationJob['steps'][number]>,
): GenerationJob {
  const nextSteps = job.steps.map((s) => {
    if (s.key !== key) return s;
    const merged = { ...s, ...patch };
    if (merged.totalItems > 0) {
      merged.progressPercent = Math.min(
        100,
        Math.round((merged.completedItems / merged.totalItems) * 100),
      );
    } else if (merged.status === 'completed' || merged.status === 'skipped') {
      merged.progressPercent = 100;
    }
    return merged;
  });
  const nextJob: GenerationJob = {
    ...job,
    currentStep: key,
    steps: nextSteps,
  };
  nextJob.progress = recalcProgress(nextJob);
  return saveGenerationJob(nextJob);
}

function isStepDone(job: GenerationJob, key: GenerationStepKey): boolean {
  const s = job.steps.find((st) => st.key === key);
  return s?.status === 'completed' || s?.status === 'skipped';
}

function checkAborted(jobId: string): boolean {
  const ctrl = activeControllers.get(jobId);
  if (ctrl?.signal.aborted) return true;
  const fresh = loadGenerationJob(jobId);
  return fresh?.status === 'cancelled' || fresh?.status === 'paused';
}

function buildReferenceBuffersForScene(
  bible: StoryBible | undefined,
  characterIds: string[] | undefined,
): Array<{ label: string; mimeType: string; base64Data: string }> {
  if (!bible || !characterIds || characterIds.length === 0) return [];
  const refs: Array<{ label: string; mimeType: string; base64Data: string }> = [];
  for (const cid of characterIds.slice(0, 2)) {
    const profile = bible.characters.find((c) => c.characterId === cid);
    if (!profile?.referenceAssetId) continue;
    const data = readMediaAssetBuffer(profile.referenceAssetId);
    if (data) {
      refs.push({
        label: `${profile.name} (${profile.characterId})`,
        mimeType: data.record.mimeType,
        base64Data: data.buffer.toString('base64'),
      });
    }
  }
  return refs;
}

function composeEnrichedScenePrompt(scene: VideoScene, bible?: StoryBible): string {
  const basePrompt = (scene.visualPrompt || scene.narration || '').trim();
  if (!bible) return basePrompt;

  const styleDir = getVisualStyleDirective(bible.visualStyle);
  const activeChars = bible.characters.filter((c) => scene.characterIds?.includes(c.characterId));
  const activeLoc = bible.locations.find((l) => l.locationId === scene.locationId);

  const charSpec =
    activeChars.length > 0
      ? `CHARACTERS (keep exact identity, face, hair, wardrobe): ${activeChars
          .map(
            (c) =>
              `${c.name} [${c.apparentAge}, ${c.face}, hair: ${c.hairstyle}, wearing: ${c.wardrobe}, accessories: ${c.accessories.join(', ') || 'none'}]`,
          )
          .join('; ')}.`
      : '';
  const locSpec = activeLoc
    ? `LOCATION: ${activeLoc.name} (${activeLoc.architecture}, era: ${activeLoc.era}, lighting: ${activeLoc.lighting}, atmosphere: ${activeLoc.atmosphere}).`
    : '';
  const reqSpec =
    scene.requiredElements && scene.requiredElements.length > 0
      ? `MUST CLEARLY SHOW: ${scene.requiredElements.join(', ')}.`
      : '';
  const forbidSpec =
    scene.forbiddenElements && scene.forbiddenElements.length > 0
      ? `STRICTLY AVOID: ${scene.forbiddenElements.join(', ')}, text overlays, watermarks, split panels.`
      : 'STRICTLY AVOID: text overlays, watermarks, captions, borders.';

  return [
    `STYLE: ${styleDir}`,
    `SCENE ACTION: ${basePrompt}`,
    charSpec,
    locSpec,
    reqSpec,
    forbidSpec,
  ]
    .filter(Boolean)
    .join('\n');
}

function mapStructuredToVideoScenes(
  structured: StructuredScene[],
  primaryLanguage: VideoLanguage,
  isSeries: boolean,
): VideoScene[] {
  return structured.map((sc, idx) => {
    const nextChapter = structured[idx + 1]?.chapterNumber;
    const isChapterEnd = Boolean(isSeries && nextChapter && nextChapter > sc.chapterNumber);
    const activeNarration = primaryLanguage === 'en' ? sc.narrationEn : sc.narrationFr;
    const beatFr = `Chapitre ${sc.chapterNumber} · Plan ${sc.sceneNumber}`;
    const beatEn = `Chapter ${sc.chapterNumber} · Shot ${sc.sceneNumber}`;

    return {
      id: sc.sceneId || `scene_${String(idx + 1).padStart(3, '0')}`,
      beatLabel: primaryLanguage === 'en' ? beatEn : beatFr,
      narration: activeNarration,
      durationSec: sc.durationSec,
      environment: 'dark_dramatic',
      camera: /pan.*left/i.test(sc.cameraMovement)
        ? 'pan_left'
        : /pan.*right/i.test(sc.cameraMovement)
          ? 'pan_right'
          : /zoom.*out|pull/i.test(sc.cameraMovement)
            ? 'zoom_out'
            : /whip/i.test(sc.cameraMovement)
              ? 'whip_in'
              : /dolly|push/i.test(sc.cameraMovement)
                ? 'dolly_push'
                : 'zoom_in',
      characters: [],
      effect: 'none',
      prop: { type: 'none', primaryText: '' },
      sfx: 'whoosh',
      visualPrompt: sc.imagePrompt,
      animationPrompt: sc.animationPrompt,
      requiredElements: sc.requiredElements,
      forbiddenElements: sc.forbiddenElements,
      characterIds: sc.characters,
      locationId: sc.locationId,
      cameraShot: sc.cameraShot,
      lighting: sc.lighting,
      mood: sc.mood,
      chapterNumber: sc.chapterNumber,
      visualKeywords: sc.objects.slice(0, 3).join(' '),
      ambientParticles: 'dust',
      partBreakAfter: isChapterEnd,
      // Accroche première seconde et rôle de rétention conservés jusqu'à l'export.
      hookTextFr: sc.hookTextFr,
      hookTextEn: sc.hookTextEn,
      retentionRole: sc.retentionRole,
      localized: {
        fr: {
          beatLabel: beatFr,
          narration: sc.narrationFr,
          propPrimaryText: '',
        },
        en: {
          beatLabel: beatEn,
          narration: sc.narrationEn,
          propPrimaryText: '',
        },
      },
    };
  });
}

function toStructuredScene(scene: VideoScene, index: number): StructuredScene {
  return {
    sceneId: scene.id,
    sceneNumber: index + 1,
    chapterNumber: scene.chapterNumber || 1,
    startTime: 0,
    durationSec: scene.durationSec,
    narrationFr: scene.localized?.fr?.narration || scene.narration,
    narrationEn: scene.localized?.en?.narration || scene.narration,
    visualDescription: scene.visualPrompt || scene.narration,
    requiredElements: scene.requiredElements || [],
    forbiddenElements: scene.forbiddenElements || ['text overlay', 'watermark'],
    characters: scene.characterIds || [],
    locationId: scene.locationId || 'location_001',
    objects: scene.visualKeywords ? scene.visualKeywords.split(/\s+/) : [],
    mood: scene.mood || 'dramatic',
    cameraShot: scene.cameraShot || 'Medium shot',
    cameraMovement: scene.camera || 'zoom_in',
    lighting: scene.lighting || 'cinematic lighting',
    imagePrompt: scene.visualPrompt || scene.narration,
    animationPrompt: scene.animationPrompt || 'Slow cinematic camera push-in',
    transition: 'whip_pan',
    soundEffects: [scene.sfx || 'whoosh'],
    subtitleTextFr: scene.localized?.fr?.narration || scene.narration,
    subtitleTextEn: scene.localized?.en?.narration || scene.narration,
    hookTextFr: scene.hookTextFr,
    hookTextEn: scene.hookTextEn,
    retentionRole: scene.retentionRole,
  };
}

/**
 * Starts a persistent async 12-step ReelStick V2 generation job and returns immediately.
 */
export function startGenerationJob(input: CreateJobInput): {
  job: GenerationJob;
  project: VideoProject;
} {
  const now = Date.now();
  const normalizedSynopsis = input.synopsis.trim();
  const targetMinutes = Math.max(0.5, Math.min(20, Number(input.targetMinutes) || 1));
  const languages: ('fr' | 'en')[] =
    Array.isArray(input.languages) && input.languages.length > 0 ? input.languages : ['fr', 'en'];
  const primaryLanguage: VideoLanguage = input.primaryLanguage || languages[0] || 'fr';
  // Le format rétention 61-75 s reste une vidéo complète, pas une série.
  const format = input.format === 'series' && targetMinutes > 1.25 ? 'series' : 'full60';
  const includeSubtitles = input.includeSubtitles !== false;

  // Prevent accidental double-click / duplicate job launches within 10 seconds
  const recentJobs = listGenerationJobs();
  for (const existingJob of recentJobs) {
    if (
      (existingJob.status === 'running' || existingJob.status === 'queued') &&
      now - existingJob.createdAt < 10_000 &&
      existingJob.visualStyle === input.visualStyle &&
      existingJob.targetMinutes === targetMinutes
    ) {
      const existingProj = loadServerProject(existingJob.projectId);
      if (existingProj && existingProj.sourceStory.trim() === normalizedSynopsis) {
        return { job: existingJob, project: existingProj };
      }
    }
  }

  const projectId = `proj_${now}_${crypto.randomBytes(3).toString('hex')}`;
  const jobId = `job_${now}_${crypto.randomBytes(3).toString('hex')}`;

  const estimate = buildGenerationEstimate({
    targetMinutes,
    visualStyle: input.visualStyle,
    costMode: input.costMode,
    languages,
  });

  const project: VideoProject = {
    id: projectId,
    title: 'Création en cours...',
    caption: '',
    hashtags: [],
    language: primaryLanguage,
    format,
    targetMinutes,
    visualStyle: input.visualStyle,
    costMode: input.costMode,
    lastJobId: jobId,
    includeSubtitles,
    // Sans choix explicite, la voix par défaut suit la langue principale.
    voice: (input.voice || defaultVoiceForLanguage(primaryLanguage)) as VoiceName,
    musicStyle: 'dramatic_pulse',
    musicTrackId: input.musicTrackId || 'hidden_agenda',
    backdropMode: input.visualStyle === 'stickman_2_5d' ? 'ai_svg' : 'procedural',
    subtitleStyle: 'karaoke_gold',
    subtitlePosition: 'lower_mid',
    transitionStyle: 'whip_pan',
    cinemaGrade: 'cinematic_warm',
    autoDucking: true,
    sourceStory: normalizedSynopsis,
    scenes: [],
    createdAt: now,
    updatedAt: now,
  };

  const job: GenerationJob = {
    jobId,
    projectId,
    status: 'queued',
    currentStep: 'understanding_story',
    progress: 0,
    steps: createInitialJobSteps(),
    costMode: input.costMode,
    visualStyle: input.visualStyle,
    targetMinutes,
    languages,
    includeSubtitles,
    estimate,
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  saveServerProject(project);
  saveGenerationJob(job);

  void runJobPipeline(jobId);

  return { job, project };
}

export function cancelGenerationJob(jobId: string): GenerationJob | null {
  const ctrl = activeControllers.get(jobId);
  if (ctrl) {
    ctrl.abort();
    activeControllers.delete(jobId);
  }
  const job = loadGenerationJob(jobId);
  if (!job) return null;
  const updated: GenerationJob = {
    ...job,
    status: 'cancelled',
    error: 'Génération annulée par l’utilisateur.',
  };
  return saveGenerationJob(updated);
}

export function resumeGenerationJob(
  jobId: string,
  retryStepKey?: GenerationStepKey,
): GenerationJob | null {
  const existing = loadGenerationJob(jobId);
  if (!existing) return null;

  const nextSteps = existing.steps.map((s) => {
    if (retryStepKey && s.key === retryStepKey) {
      return { ...s, status: 'pending' as const, error: undefined, detail: undefined };
    }
    if (s.status === 'failed' || s.status === 'running') {
      return { ...s, status: 'pending' as const, error: undefined };
    }
    return s;
  });

  const updated = saveGenerationJob({
    ...existing,
    status: 'queued',
    error: undefined,
    retryCount: existing.retryCount + 1,
    steps: nextSteps,
  });

  void runJobPipeline(jobId);
  return updated;
}

/**
 * Executes the 12-step resumable pipeline cleanly, skipping steps and media assets
 * that have already completed so retries never duplicate work or lose validated assets.
 */
export async function runJobPipeline(jobId: string): Promise<void> {
  if (activeControllers.has(jobId)) return;
  const controller = new AbortController();
  activeControllers.set(jobId, controller);

  const loadedJob = loadGenerationJob(jobId);
  if (!loadedJob) {
    activeControllers.delete(jobId);
    return;
  }
  const loadedProject = loadServerProject(loadedJob.projectId);
  if (!loadedProject) {
    saveGenerationJob({ ...loadedJob, status: 'failed', error: 'Projet introuvable sur le serveur.' });
    activeControllers.delete(jobId);
    return;
  }
  // Types non nuls explicites : les fermetures parallèles restent sûres.
  let job: GenerationJob = loadedJob;
  let project: VideoProject = loadedProject;

  job = saveGenerationJob({ ...job, status: 'running', error: undefined });
  // La musique se charge en arrière-plan pendant les autres étapes.
  const musicPromise = loadMusicBufferForExport(project.musicTrackId).catch(() => undefined);

  try {
    // STEP 1: Understanding your story
    if (!isStepDone(job, 'understanding_story')) {
      if (checkAborted(jobId)) return;
      job = updateStep(job, 'understanding_story', {
        status: 'running',
        startedAt: Date.now(),
        detail: 'Analyse narrative, chronologie et faits du synopsis...',
      });
      const analysis = await analyzeSynopsis(project.sourceStory);
      project = saveServerProject({ ...project, storyAnalysis: analysis });
      job = updateStep(job, 'understanding_story', {
        status: 'completed',
        completedItems: 1,
        totalItems: 1,
        finishedAt: Date.now(),
        detail: `${analysis.genre} · ${analysis.era} (${analysis.chronologicalEvents.length} événements clés)`,
      });
    }

    // STEP 2: Writing the narrative structure
    if (!isStepDone(job, 'writing_narrative')) {
      if (checkAborted(jobId)) return;
      job = updateStep(job, 'writing_narrative', {
        status: 'running',
        startedAt: Date.now(),
        detail: `Calibration de l’arc narratif (${job.targetMinutes} min)...`,
      });
      const totalChapters = job.targetMinutes <= 1.25 ? 1 : Math.ceil(job.targetMinutes);
      job = updateStep(job, 'writing_narrative', {
        status: 'completed',
        completedItems: 1,
        totalItems: 1,
        finishedAt: Date.now(),
        detail: `${totalChapters} chapitre(s) d’environ 1 minute planifié(s)`,
      });
    }

    // STEP 3: Creating the Visual Bible (+ Character Reference Portraits for real image modes)
    if (!isStepDone(job, 'creating_visual_bible')) {
      if (checkAborted(jobId)) return;
      job = updateStep(job, 'creating_visual_bible', {
        status: 'running',
        startedAt: Date.now(),
        detail: 'Construction de la Visual Bible (personnages, costumes, décors)...',
      });
      const bible =
        project.storyBible ||
        (await createVisualBible(
          project.sourceStory,
          project.storyAnalysis!,
          job.visualStyle,
        ));

      // Generate character reference sheets ONLY when primary provider supports multimodal image refs (Gemini Image).
      // When Cloudflare FLUX.1 Schnell is primary (text-to-image), keep rich persistent textual descriptors in every prompt to save Neurons!
      const primaryImgProvider = getImageProviderChain()[0];
      let refNote = `${bible.characters.length} personnages · ${bible.locations.length} lieux`;
      if (
        job.visualStyle !== 'stickman_2_5d' &&
        bible.characters.length > 0 &&
        primaryImgProvider?.id === 'gemini_image'
      ) {
        const styleDir = getVisualStyleDirective(job.visualStyle);
        for (const char of bible.characters.slice(0, 2)) {
          if (checkAborted(jobId)) return;
          if (char.referenceAssetId) continue;
          try {
            const refPrompt = `${styleDir}
CHARACTER REFERENCE SHEET PORTRAIT (vertical 9:16, neutral studio-lit medium shot, clear face and outfit visible, ZERO text, ZERO watermarks):
Name/Role: ${char.name} (${char.role}), apparent age ${char.apparentAge}.
Face: ${char.face}. Hair: ${char.hairstyle}.
Wardrobe: ${char.wardrobe}. Palette: ${char.colors.join(', ')}.
Accessories: ${char.accessories.join(', ') || 'none'}. Distinctive features: ${char.distinctiveFeatures}.`;
            const hash = computePromptHash(`char_ref|${char.characterId}|${refPrompt}`);
            const cached = findCachedAssetByHash(project.id, 'character_ref', hash);
            if (cached) {
              char.referenceAssetId = cached.assetId;
              char.referenceImageUrl = cached.url;
            } else {
              const out = await generateImageWithFallback({
                projectId: project.id,
                sceneId: char.characterId,
                prompt: refPrompt,
                visualStyle: job.visualStyle,
                costMode: job.costMode,
                aspectRatio: '9:16',
              });
              if (!out) throw new Error('Aucun fournisseur d’images disponible.');
              const asset = saveMediaAsset({
                projectId: project.id,
                kind: 'character_ref',
                buffer: out.buffer,
                mimeType: out.mimeType,
                provider: out.provider,
                model: out.model,
                promptHash: hash,
                metadata: { characterId: char.characterId, name: char.name },
              });
              char.referenceAssetId = asset.assetId;
              char.referenceImageUrl = asset.url;
            }
          } catch (err) {
            const { message } = extractApiError(err);
            refNote = `${bible.characters.length} personnages (réf. portrait ignorée : ${message.slice(0, 90)})`;
            break;
          }
        }
      } else if (job.visualStyle !== 'stickman_2_5d' && primaryImgProvider?.id === 'cloudflare_flux') {
        refNote = `${bible.characters.length} personnages · ${bible.locations.length} lieux (cohérence Visual Bible FLUX active)`;
      }

      project = saveServerProject({ ...project, storyBible: bible });
      job = updateStep(job, 'creating_visual_bible', {
        status: 'completed',
        completedItems: 1,
        totalItems: 1,
        finishedAt: Date.now(),
        detail: refNote,
      });
    }

    // STEP 4: Building the Storyboard
    if (!isStepDone(job, 'building_storyboard')) {
      if (checkAborted(jobId)) return;
      job = updateStep(job, 'building_storyboard', {
        status: 'running',
        startedAt: Date.now(),
        detail: 'Découpage chronologique bilingue FR + EN et prompts de plans...',
      });
      const sb = await buildStructuredStoryboard({
        synopsis: project.sourceStory,
        analysis: project.storyAnalysis!,
        bible: project.storyBible!,
        targetMinutes: job.targetMinutes,
        isSeries: project.format === 'series',
        // Calibrage sur le moteur vocal principal de chaque langue :
        // ElevenLabs narrant plus lentement que Piper, le script s'adapte.
        rateFr: speechRateForProvider(getVoiceProviderChain('fr')[0]?.id, 'fr'),
        rateEn: speechRateForProvider(getVoiceProviderChain('en')[0]?.id, 'en'),
      });
      const scenes = mapStructuredToVideoScenes(
        sb.scenes,
        project.language,
        project.format === 'series',
      );
      project = saveServerProject({
        ...project,
        title: project.language === 'en' ? sb.titleEn : sb.titleFr,
        musicStyle: sb.musicStyle,
        scenes,
        localizedMeta: {
          fr: {
            title: sb.titleFr,
            caption: project.localizedMeta?.fr?.caption || '',
            hashtags: project.localizedMeta?.fr?.hashtags || [],
            cliffhangerText: project.format === 'series' ? 'ABONNE-TOI POUR LA PARTIE 2' : '',
          },
          en: {
            title: sb.titleEn,
            caption: project.localizedMeta?.en?.caption || '',
            hashtags: project.localizedMeta?.en?.hashtags || [],
            cliffhangerText: project.format === 'series' ? 'FOLLOW FOR PART 2' : '',
          },
        },
      });
      job = updateStep(job, 'building_storyboard', {
        status: 'completed',
        completedItems: scenes.length,
        totalItems: scenes.length,
        finishedAt: Date.now(),
        detail: `${scenes.length} scènes bilingues FR + EN structurées`,
      });
    }

    // STEP 5: Images de scènes en parallèle borné, dédupliquées par prompt.
    // Sans fournisseur d'images (ou style stickman), décors procéduraux
    // locaux instantanés : jamais d'écran vide, jamais de blocage Gemini.
    if (!isStepDone(job, 'generating_images')) {
      if (checkAborted(jobId)) return;
      const total = project.scenes.length;
      const useProceduralOnly = job.visualStyle === 'stickman_2_5d' || getImageProviderChain().length === 0;
      job = updateStep(job, 'generating_images', {
        status: 'running',
        startedAt: Date.now(),
        completedItems: 0,
        totalItems: total,
        detail: useProceduralOnly
          ? `Décors procéduraux locaux (0/${total})...`
          : `Images de scènes en parallèle (0/${total})...`,
      });

      // Regroupe les scènes au visuel identique : un seul appel par groupe,
      // le même asset est réutilisé entre scènes et entre FR et EN.
      const pending = project.scenes
        .map((scene, index) => ({ scene, index }))
        .filter(({ scene }) => !scene.imageAssetId);
      const promptOf = (scene: VideoScene) => composeEnrichedScenePrompt(scene, project.storyBible);
      const hashOf = (scene: VideoScene) =>
        computePromptHash(`scene_img|${job.visualStyle}|${promptOf(scene)}`);
      const groups = [...groupByKey(pending, ({ scene }) => hashOf(scene)).values()];
      const usedProviders = new Set<string>();
      let proceduralCount = 0;
      const shouldReport = createProgressThrottle(200);
      let finishedScenes = total - pending.length;

      await mapWithConcurrency(
        groups,
        concurrencyFromEnv('REELSTICK_IMAGE_CONCURRENCY', 4),
        async (group) => {
          const first = group[0];
          const promptHash = hashOf(first.scene);
          // Cache partagé entre projets : la version courte réutilise les visuels déjà produits.
          const cached = findCachedAssetByHashAnyProject('scene_image', promptHash);
          let assetId: string;
          let url: string;
          let provider: string;
          let model: string | undefined;

          if (cached) {
            assetId = cached.assetId;
            url = cached.url;
            provider = cached.provider || 'cache';
            model = cached.model;
          } else if (useProceduralOnly) {
            const saved = saveProceduralSceneImage({
              projectId: project.id,
              scene: first.scene,
              sceneIndex: first.index,
              promptHash,
            });
            assetId = saved.assetId;
            url = saved.url;
            provider = 'procedural_local';
            model = 'reelstick-procedural-svg';
            proceduralCount += group.length;
          } else {
            const refs = buildReferenceBuffersForScene(project.storyBible, first.scene.characterIds);
            const out = await generateImageWithFallback({
              projectId: project.id,
              sceneId: first.scene.id,
              jobId,
              prompt: promptOf(first.scene),
              visualStyle: job.visualStyle,
              costMode: job.costMode,
              aspectRatio: '9:16',
              referenceImages: refs,
            });
            if (out) {
              const asset = saveMediaAsset({
                projectId: project.id,
                sceneId: first.scene.id,
                kind: 'scene_image',
                buffer: out.buffer,
                mimeType: out.mimeType,
                provider: out.provider,
                model: out.model,
                promptHash,
                metadata: { sceneNumber: first.index + 1 },
              });
              assetId = asset.assetId;
              url = asset.url;
              provider = out.provider;
              model = out.model;
            } else {
              // Tous les fournisseurs ont échoué : décor local plutôt qu'échec du job.
              const saved = saveProceduralSceneImage({
                projectId: project.id,
                scene: first.scene,
                sceneIndex: first.index,
                promptHash,
              });
              assetId = saved.assetId;
              url = saved.url;
              provider = 'procedural_local';
              model = 'reelstick-procedural-svg';
              proceduralCount += group.length;
            }
          }

          usedProviders.add(provider);
          for (const { scene } of group) {
            scene.imageAssetId = assetId;
            scene.imageUrl = url;
            scene.imageProvider = provider;
            scene.imageModel = model;
          }
          finishedScenes += group.length;
          if (shouldReport() || finishedScenes >= total) {
            job = updateStep(job, 'generating_images', {
              completedItems: finishedScenes,
              totalItems: total,
              detail: `Images de scènes : ${finishedScenes}/${total}`,
            });
          }
        },
      );

      const firstImage = project.scenes.find((scene) => scene.imageUrl)?.imageUrl;
      if (firstImage) project.coverImageUrl = firstImage;
      project = saveServerProject(project);
      const provLabel = [...usedProviders].join(' + ') || 'procédural local';
      job = updateStep(job, 'generating_images', {
        status: 'completed',
        completedItems: total,
        totalItems: total,
        finishedAt: Date.now(),
        detail:
          proceduralCount > 0
            ? `${total}/${total} visuels (${provLabel}, dont ${proceduralCount} décor(s) procédural(aux) local(aux))`
            : `${total}/${total} images générées (${provLabel})`,
      });
    }


    // STEP 6: Contrôle qualité visuel multimodal, seulement avec Gemini.
    // Sans clé Gemini, étape sautée proprement : la vidéo n'attend pas.
    if (!isStepDone(job, 'checking_consistency')) {
      if (checkAborted(jobId)) return;
      const scenesWithImages = project.scenes.filter(
        (scene) => Boolean(scene.imageAssetId) && scene.imageProvider !== 'procedural_local',
      );
      if (!process.env.GEMINI_API_KEY?.trim()) {
        job = updateStep(job, 'checking_consistency', {
          status: 'skipped',
          completedItems: scenesWithImages.length,
          totalItems: scenesWithImages.length,
          detail: 'Contrôle visuel IA sauté (mode sans Gemini), décors et export vérifiés localement.',
        });
      } else if (scenesWithImages.length === 0 || !project.storyBible) {
        job = updateStep(job, 'checking_consistency', {
          status: 'skipped',
          detail: 'Aucune image raster générée à contrôler.',
        });
      } else {
        const total = scenesWithImages.length;
        job = updateStep(job, 'checking_consistency', {
          status: 'running',
          startedAt: Date.now(),
          completedItems: 0,
          totalItems: total,
          detail: `Contrôle qualité visuel multimodal (0/${total})...`,
        });
        const maxQaAttempts = job.costMode === 'economy' ? 1 : 2;
        let passedCount = 0;
        const shouldReport = createProgressThrottle(200);

        // Contrôles en parallèle borné : chaque scène est indépendante.
        await mapWithConcurrency(
          project.scenes.map((scene, index) => ({ scene, index })).filter(({ scene }) => scene.imageAssetId && scene.imageProvider !== 'procedural_local'),
          concurrencyFromEnv('REELSTICK_QA_CONCURRENCY', 3),
          async ({ scene, index }) => {
            if (scene.imageQuality?.passed) {
              passedCount++;
              return;
            }
            const structured = toStructuredScene(scene, index);
            let bestAssetId = scene.imageAssetId;
            let bestUrl = scene.imageUrl;
            let bestQuality: QualityCheckResult | undefined = scene.imageQuality;
            for (let attempt = 1; attempt <= maxQaAttempts; attempt++) {
              const mediaData = readMediaAssetBuffer(scene.imageAssetId!);
              if (!mediaData) break;
              try {
                const qa = await withTimeout(
                  evaluateSceneImageQuality({
                    imageBuffer: mediaData.buffer,
                    mimeType: mediaData.record.mimeType,
                    scene: structured,
                    bible: project.storyBible!,
                    attempt,
                  }),
                  35_000,
                  'Contrôle visuel',
                );
                if (!bestQuality || qa.scores.totalScore >= bestQuality.scores.totalScore) {
                  bestQuality = qa;
                  bestAssetId = scene.imageAssetId;
                  bestUrl = scene.imageUrl;
                }
                if (qa.passed || attempt >= maxQaAttempts || !qa.correctivePrompt) break;
                const refs = buildReferenceBuffersForScene(project.storyBible, scene.characterIds);
                const regen = await generateImageWithFallback({
                  projectId: project.id,
                  sceneId: scene.id,
                  prompt: `${composeEnrichedScenePrompt(scene, project.storyBible)}\nCORRECTION REQUIRED: ${qa.correctivePrompt}`,
                  visualStyle: job.visualStyle,
                  costMode: job.costMode,
                  aspectRatio: '9:16',
                  referenceImages: refs,
                });
                if (!regen) break;
                const newAsset = saveMediaAsset({
                  projectId: project.id,
                  sceneId: scene.id,
                  kind: 'scene_image',
                  buffer: regen.buffer,
                  mimeType: regen.mimeType,
                  provider: regen.provider,
                  model: regen.model,
                  metadata: { sceneNumber: index + 1, qaAttempt: attempt + 1 },
                });
                scene.imageAssetId = newAsset.assetId;
                scene.imageUrl = newAsset.url;
              } catch {
                break;
              }
            }
            scene.imageAssetId = bestAssetId;
            scene.imageUrl = bestUrl;
            scene.imageQuality = bestQuality;
            if (bestQuality?.passed) passedCount++;
          },
          (completed) => {
            if (shouldReport() || completed >= total) {
              job = updateStep(job, 'checking_consistency', {
                completedItems: completed,
                totalItems: total,
                detail: `QA visuel : ${completed}/${total} analysées`,
              });
            }
          },
        );

        project = saveServerProject(project);
        job = updateStep(job, 'checking_consistency', {
          status: 'completed',
          completedItems: total,
          totalItems: total,
          finishedAt: Date.now(),
          detail: `${passedCount}/${total} scènes validées ≥80/100`,
        });
      }
    }


    // STEP 7: Animation vidéo IA seulement si un moteur est configuré.
    // Sinon, bascule immédiate sur l'animation cinéma FFmpeg, sans attente.
    if (!isStepDone(job, 'animating_scenes')) {
      if (checkAborted(jobId)) return;
      const targets = project.scenes
        .map((scene, idx) => ({ scene, idx }))
        .filter(
          ({ scene, idx }) =>
            Boolean(scene.imageAssetId) &&
            scene.imageProvider !== 'procedural_local' &&
            shouldAnimateSceneWithAiVideo({
              costMode: job.costMode,
              visualStyle: job.visualStyle,
              sceneIndex: idx,
              totalScenes: project.scenes.length,
            }),
        );
      const videoChain = getVideoProviderChain();

      if (targets.length === 0 || videoChain.length === 0) {
        job = updateStep(job, 'animating_scenes', {
          status: 'skipped',
          detail:
            videoChain.length === 0
              ? 'Aucun moteur vidéo IA configuré : animation cinéma FFmpeg (zoom/pan + transitions) appliquée.'
              : 'Mode Economy ou style stickman : mouvements caméra cinéma FFmpeg.',
        });
      } else {
        const videoProvider = videoChain[0];
        job = updateStep(job, 'animating_scenes', {
          status: 'running',
          startedAt: Date.now(),
          completedItems: 0,
          totalItems: targets.length,
          detail: `Animation Image-to-Video IA (0/${targets.length})...`,
        });
        let animated = 0;
        let lastVidError: string | undefined;
        const shouldReport = createProgressThrottle(200);

        // Clips en parallèle borné, chaque scène est indépendante.
        await mapWithConcurrency(
          targets,
          concurrencyFromEnv('REELSTICK_VIDEO_CONCURRENCY', 2),
          async ({ scene, idx }) => {
            if (scene.videoAssetId) {
              animated++;
              return;
            }
            const imgData = scene.imageAssetId ? readMediaAssetBuffer(scene.imageAssetId) : null;
            if (!imgData) return;
            try {
              const out = await withTimeout(
                videoProvider.generateClip({
                  projectId: project.id,
                  sceneId: scene.id,
                  prompt:
                    scene.animationPrompt ||
                    `Smooth cinematic ${scene.camera} motion bringing this scene naturally to life`,
                  cameraMovement: scene.camera || 'zoom_in',
                  durationSec: Math.max(3, Math.min(8, Math.round(scene.durationSec || 5))),
                  aspectRatio: '9:16',
                  sourceImage: {
                    mimeType: imgData.record.mimeType,
                    base64Data: imgData.buffer.toString('base64'),
                  },
                }),
                240_000,
                videoProvider.name,
              );
              const vAsset = saveMediaAsset({
                projectId: project.id,
                sceneId: scene.id,
                kind: 'scene_video',
                buffer: out.buffer,
                mimeType: out.mimeType,
                provider: out.provider,
                model: out.model,
                durationSec: out.durationSec,
                metadata: { sceneNumber: idx + 1 },
              });
              scene.videoAssetId = vAsset.assetId;
              scene.videoUrl = vAsset.url;
              scene.videoProvider = out.provider;
              scene.videoDurationSec = out.durationSec;
              animated++;
            } catch (err) {
              lastVidError = extractApiError(err).message;
            }
          },
          (completed) => {
            if (shouldReport() || completed >= targets.length) {
              job = updateStep(job, 'animating_scenes', {
                completedItems: completed,
                totalItems: targets.length,
                detail: `Clips vidéo IA : ${animated}/${targets.length}`,
              });
            }
          },
        );

        project = saveServerProject(project);
        job = updateStep(job, 'animating_scenes', {
          status: animated > 0 ? 'completed' : 'skipped',
          completedItems: animated,
          totalItems: targets.length,
          finishedAt: Date.now(),
          detail:
            animated > 0
              ? `${animated}/${targets.length} clips vidéo IA natifs générés (+ animation cinéma FFmpeg sur le reste)`
              : `0 clip vidéo IA natif — animation cinéma FFmpeg appliquée.${lastVidError ? ` (${lastVidError.slice(0, 70)})` : ''}`,
        });
      }
    }


    // STEP 8 & 9: Voix FR et EN en parallèle borné, sans pause artificielle.
    // Chaînes sans Gemini : ElevenLabs, Cloudflare (EN), voix locale.
    for (const lang of ['fr', 'en'] as const) {
      const stepKey: GenerationStepKey = lang === 'fr' ? 'creating_voice_fr' : 'creating_voice_en';
      if (isStepDone(job, stepKey)) continue;
      if (checkAborted(jobId)) return;

      if (!job.languages.includes(lang)) {
        job = updateStep(job, stepKey, {
          status: 'skipped',
          detail: `Langue ${lang.toUpperCase()} non demandée.`,
        });
        continue;
      }

      const chain = getVoiceProviderChain(lang);
      if (chain.length === 0) throw new Error(missingVoiceMessage(lang));

      const total = project.scenes.length;
      job = updateStep(job, stepKey, {
        status: 'running',
        startedAt: Date.now(),
        completedItems: 0,
        totalItems: total,
        detail: `Synthèse vocale ${lang.toUpperCase()} via ${chain.map((provider) => provider.name).join(' → ')} (0/${total})...`,
      });

      // Regroupe les narrations identiques : une seule synthèse par texte.
      const pending = project.scenes
        .map((scene, index) => ({
          scene,
          index,
          text: (scene.localized?.[lang]?.narration || scene.narration || '').trim(),
        }))
        .filter((entry) => entry.text && !entry.scene.localized?.[lang]?.audioAssetId);
      const groups = [...groupByKey(pending, (entry) => `${lang}|${project.voice}|${entry.text}`).values()];
      const usedVoiceProviders = new Set<string>();
      let voiced = total - pending.length;
      const shouldReport = createProgressThrottle(200);
      // Gemini seul reste prudent sur les quotas, les autres moteurs vont vite.
      const voiceConcurrency =
        chain.length === 1 && chain[0].id === 'gemini_tts'
          ? 2
          : concurrencyFromEnv('REELSTICK_VOICE_CONCURRENCY', 4);

      await mapWithConcurrency(groups, voiceConcurrency, async (group) => {
        const first = group[0];
        const hash = computePromptHash(`tts|${chain[0].id}|${lang}|${project.voice}|${first.text}`);
        // Cache partagé entre projets : même narration, même moteur, zéro nouvel appel.
        const cached = findCachedAssetByHashAnyProject('voice_audio', hash);
        let audioBuffer: Buffer;
        let assetId: string;
        let audioUrl: string;

        if (cached) {
          const fp = getAssetFilePath(cached);
          audioBuffer = fp && fs.existsSync(fp) ? fs.readFileSync(fp) : Buffer.alloc(0);
          assetId = cached.assetId;
          audioUrl = cached.url;
          if (cached.provider) usedVoiceProviders.add(cached.provider);
        } else {
          const out = await synthesizeVoiceWithFallback({
            text: first.text,
            language: lang,
            voice: project.voice,
            jobId,
          });
          audioBuffer = out.buffer;
          usedVoiceProviders.add(out.provider);
          const saved = saveMediaAsset({
            projectId: project.id,
            sceneId: first.scene.id,
            kind: 'voice_audio',
            buffer: out.buffer,
            mimeType: out.mimeType,
            provider: out.provider,
            model: out.model,
            promptHash: hash,
            metadata: { language: lang, voice: project.voice },
          });
          assetId = saved.assetId;
          audioUrl = saved.url;
        }

        const wavInfo = analyzeWavBufferServer(audioBuffer);
        for (const { scene, text } of group) {
          const loc = scene.localized?.[lang];
          if (!scene.localized) scene.localized = {};
          scene.localized[lang] = {
            beatLabel: loc?.beatLabel || scene.beatLabel,
            narration: text,
            propPrimaryText: loc?.propPrimaryText || '',
            propSecondaryText: loc?.propSecondaryText,
            audioAssetId: assetId,
            audioUrl,
            audioDurationSec: wavInfo.durationSec,
            speechStartSec: wavInfo.speechStartSec,
            speechEndSec: wavInfo.speechEndSec,
            speechEnvelope: wavInfo.speechEnvelope,
          };
          if (lang === project.language) {
            scene.audioAssetId = assetId;
            scene.audioUrl = audioUrl;
            scene.audioDurationSec = wavInfo.durationSec;
            // L'image reste le temps de la voix, plus une courte respiration.
            scene.durationSec = sceneScreenDurationSec({ audioDurationSec: wavInfo.durationSec }, false);
            scene.speechStartSec = wavInfo.speechStartSec;
            scene.speechEndSec = wavInfo.speechEndSec;
            scene.speechEnvelope = wavInfo.speechEnvelope;
          }
        }
        voiced += group.length;
        if (shouldReport() || voiced >= total) {
          job = updateStep(job, stepKey, {
            completedItems: voiced,
            totalItems: total,
            detail: `Voix ${lang.toUpperCase()} : ${voiced}/${total} scènes`,
          });
        }
      });

      project = saveServerProject(project);
      const voiceProvLabel = [...usedVoiceProviders].join(' + ') || chain[0].name;
      job = updateStep(job, stepKey, {
        status: 'completed',
        completedItems: voiced,
        totalItems: total,
        finishedAt: Date.now(),
        detail: `${voiced}/${total} voix ${lang.toUpperCase()} générées (${voiceProvLabel})`,
      });
    }


    // STEP 10: Sous-titres alignés en parallèle, alignement local sans Gemini.
    if (!isStepDone(job, 'synchronizing_subtitles')) {
      if (checkAborted(jobId)) return;
      const tasks = job.languages.flatMap((lang) =>
        project.scenes.map((scene) => ({ lang, scene })),
      );
      const total = tasks.length;
      job = updateStep(job, 'synchronizing_subtitles', {
        status: 'running',
        startedAt: Date.now(),
        completedItems: 0,
        totalItems: total,
        detail: 'Alignement mot-à-mot des sous-titres...',
      });
      const shouldReport = createProgressThrottle(200);

      await mapWithConcurrency(
        tasks,
        concurrencyFromEnv('REELSTICK_SUBTITLE_CONCURRENCY', 4),
        async ({ lang, scene }) => {
          const loc = scene.localized?.[lang];
          const text = (loc?.narration || scene.narration || '').trim();
          const dur = loc?.audioDurationSec || scene.durationSec || 4;
          const audioData = loc?.audioAssetId ? readMediaAssetBuffer(loc.audioAssetId) : null;
          const words = await alignmentProvider.alignWords({
            audioBuffer: audioData?.buffer || Buffer.alloc(0),
            mimeType: audioData?.record.mimeType || 'audio/wav',
            expectedText: text,
            language: lang,
            durationSec: dur,
          });
          if (scene.localized?.[lang]) scene.localized[lang]!.wordTimestamps = words;
          if (lang === project.language) scene.wordTimestamps = words;
        },
        (completed) => {
          if (shouldReport() || completed >= total) {
            job = updateStep(job, 'synchronizing_subtitles', {
              completedItems: completed,
              totalItems: total,
              detail: `Sous-titres alignés : ${completed}/${total}`,
            });
          }
        },
      );

      project = saveServerProject(project);
      job = updateStep(job, 'synchronizing_subtitles', {
        status: 'completed',
        completedItems: total,
        totalItems: total,
        finishedAt: Date.now(),
        detail: `Sous-titres mot-à-mot alignés (${job.languages.map((l) => l.toUpperCase()).join(' + ')})`,
      });
    }


    // Le pack de publication part en parallèle de l'encodage : il ne
    // dépend que du titre et du synopsis, inutile d'attendre le MP4.
    const publicationPromise = isStepDone(job, 'preparing_publication_pack')
      ? null
      : generatePublicationPack({
          titleFr: project.localizedMeta?.fr?.title || project.title,
          titleEn: project.localizedMeta?.en?.title || project.title,
          synopsis: project.sourceStory,
          analysis: project.storyAnalysis,
          totalChapters: job.targetMinutes <= 1.25 ? 1 : Math.ceil(job.targetMinutes),
        }).then(
          (pack) => ({ pack, error: null as Error | null }),
          (error: unknown) => ({
            pack: null,
            error: error instanceof Error ? error : new Error(String(error)),
          }),
        );

    // STEP 11: Montage FFmpeg 1080×1920, exports FR/EN en parallèle borné.
    if (!isStepDone(job, 'editing_video')) {
      if (checkAborted(jobId)) return;
      const exportLangs = job.languages.length > 0 ? job.languages : [project.language];
      job = updateStep(job, 'editing_video', {
        status: 'running',
        startedAt: Date.now(),
        completedItems: 0,
        totalItems: exportLangs.length,
        detail: `Montage automatique FFmpeg 1080×1920 H.264/AAC (0/${exportLangs.length})...`,
      });

      const firstImage = project.scenes.find((s) => s.imageUrl)?.imageUrl;
      if (firstImage) {
        project.coverImageUrl = firstImage;
      }

      const includeSubtitles = job.includeSubtitles !== false;
      const musicBuffer = await musicPromise;
      const aiVideoClipCount = project.scenes.filter((s) => Boolean(s.videoAssetId)).length;
      const finalExports: Partial<Record<'fr' | 'en', FinalMp4ExportMeta>> = {
        ...(project.finalExports || {}),
      };

      let renderedCount = 0;
      // Les deux langues s'encodent en même temps, concurrence bornée à 2.
      await mapWithConcurrency(
        exportLangs,
        concurrencyFromEnv('REELSTICK_EXPORT_CONCURRENCY', 2),
        async (lang) => {
          const exported = await exportProjectToServerMp4({
            project,
            language: lang,
            includeSubtitles,
            includeMusic: Boolean(musicBuffer),
            musicVolume: 0.16,
            musicBuffer,
            resolution: '1080p',
          });

          // Vérification stricte du fichier final par FFprobe.
          const mp4DiskPath = getAssetFilePath(exported.asset);
          if (!exported.probe.valid || !mp4DiskPath || !fs.existsSync(mp4DiskPath)) {
            throw new Error(
              `Échec de vérification du fichier MP4 final (${lang.toUpperCase()}) par FFprobe.`,
            );
          }

          finalExports[lang] = {
            language: lang,
            mp4AssetId: exported.asset.assetId,
            mp4Url: exported.asset.url,
            downloadUrl: `${exported.asset.url}?download=1`,
            srtAssetId: exported.srtAsset.assetId,
            srtUrl: exported.srtAsset.url,
            srtDownloadUrl: `${exported.srtAsset.url}?download=1`,
            durationSec: exported.probe.durationSec,
            width: exported.probe.width,
            height: exported.probe.height,
            fps: exported.probe.fps,
            sizeBytes: exported.probe.sizeBytes,
            codecVideo: exported.probe.codecVideo,
            codecAudio: exported.probe.codecAudio,
            verifiedByFfprobe: exported.probe.valid,
            hasAiVideoClips: aiVideoClipCount > 0,
            aiVideoClipCount,
            sceneCount: exported.sceneCount,
            includeSubtitles,
            includeMusic: Boolean(musicBuffer),
            createdAt: Date.now(),
          };
          renderedCount++;
          job = updateStep(job, 'editing_video', {
            completedItems: renderedCount,
            totalItems: exportLangs.length,
            detail: `MP4 ${lang.toUpperCase()} encodé et vérifié (${renderedCount}/${exportLangs.length})`,
          });
        },
      );

      const primaryMeta = finalExports[project.language] || finalExports.fr || finalExports.en;
      if (!primaryMeta || !primaryMeta.verifiedByFfprobe) {
        throw new Error('Aucun fichier MP4 final vérifié n’a pu être produit.');
      }

      project = saveServerProject({ ...project, finalExports });
      job = saveGenerationJob({ ...job, finalExports });

      const sizeMb = (primaryMeta.sizeBytes / (1024 * 1024)).toFixed(1);
      job = updateStep(job, 'editing_video', {
        status: 'completed',
        completedItems: renderedCount,
        totalItems: exportLangs.length,
        finishedAt: Date.now(),
        detail: `MP4 vérifié par FFprobe (${primaryMeta.width}×${primaryMeta.height} · ${primaryMeta.codecVideo.toUpperCase()}/${primaryMeta.codecAudio.toUpperCase()} · ${primaryMeta.durationSec}s · ${sizeMb} Mo)`,
      });
    }

    // STEP 12: Preparing honest TikTok Publication Pack
    if (!isStepDone(job, 'preparing_publication_pack')) {
      if (checkAborted(jobId)) return;
      job = updateStep(job, 'preparing_publication_pack', {
        status: 'running',
        startedAt: Date.now(),
        detail: 'Rédaction des titres, descriptions et hashtags thématiques FR + EN...',
      });
      // Résultat du pack lancé en parallèle de l'encodage, déjà prêt ici.
      const publicationResult = publicationPromise ? await publicationPromise : null;
      if (!publicationResult?.pack) {
        throw publicationResult?.error || new Error('Pack de publication indisponible.');
      }
      const pack = publicationResult.pack;

      const activePack = pack[project.language];
      project = saveServerProject({
        ...project,
        publicationPack: pack,
        title: activePack.title || project.title,
        caption: activePack.description,
        hashtags: activePack.thematicHashtags,
        localizedMeta: {
          fr: {
            title: pack.fr.title,
            caption: pack.fr.description,
            hashtags: pack.fr.thematicHashtags,
            cliffhangerText: project.format === 'series' ? 'ABONNE-TOI POUR LA PARTIE 2' : '',
          },
          en: {
            title: pack.en.title,
            caption: pack.en.description,
            hashtags: pack.en.thematicHashtags,
            cliffhangerText: project.format === 'series' ? 'FOLLOW FOR PART 2' : '',
          },
        },
      });
      job = updateStep(job, 'preparing_publication_pack', {
        status: 'completed',
        completedItems: 1,
        totalItems: 1,
        finishedAt: Date.now(),
        detail: 'Pack TikTok bilingue FR + EN prêt (suggestions thématiques honnêtes)',
      });
    }

    const finalUsageSummary = getJobUsageSummary(jobId);
    const verifiedExports = project.finalExports || job.finalExports;
    const hasVerifiedMp4 = Boolean(
      verifiedExports &&
        Object.values(verifiedExports).some((exp) => exp && exp.verifiedByFfprobe && exp.mp4AssetId),
    );
    if (!hasVerifiedMp4) {
      throw new Error('Production incomplète : aucun fichier MP4 vérifié trouvé.');
    }

    saveGenerationJob({
      ...job,
      finalExports: verifiedExports,
      usageSummary: finalUsageSummary,
      status: 'completed',
      progress: 100,
    });
  } catch (err) {
    const { message } = extractApiError(err);
    const current = loadGenerationJob(jobId) || job;
    const failedJob = updateStep(current, current.currentStep, {
      status: 'failed',
      error: message,
      finishedAt: Date.now(),
    });
    saveGenerationJob({
      ...failedJob,
      usageSummary: getJobUsageSummary(jobId),
      status: 'failed',
      error: message,
    });
  } finally {
    activeControllers.delete(jobId);
  }
}

/**
 * Regenerates ONLY a single scene's real image + multimodal QA check without touching any other scene.
 * Preserves the previously validated image if regeneration fails!
 */
export async function regenerateSingleSceneImage(params: {
  projectId: string;
  sceneId: string;
  customPrompt?: string;
}): Promise<{ scene: VideoScene; quality?: QualityCheckResult }> {
  const project = loadServerProject(params.projectId);
  if (!project) throw new Error('Projet introuvable sur le serveur.');

  const sceneIdx = project.scenes.findIndex((s) => s.id === params.sceneId);
  if (sceneIdx === -1) throw new Error('Scène introuvable.');

  const scene = project.scenes[sceneIdx];
  if (params.customPrompt && params.customPrompt.trim()) {
    scene.visualPrompt = params.customPrompt.trim().slice(0, 1800);
  }

  const prevAssetId = scene.imageAssetId;
  const prevUrl = scene.imageUrl;
  const prevQuality = scene.imageQuality;

  const fullPrompt = composeEnrichedScenePrompt(scene, project.storyBible);
  const refs = buildReferenceBuffersForScene(project.storyBible, scene.characterIds);

  const out = await generateImageWithFallback({
    projectId: project.id,
    sceneId: scene.id,
    prompt: fullPrompt,
    visualStyle: project.visualStyle || 'cinematic_realism',
    costMode: project.costMode || 'economy',
    aspectRatio: '9:16',
    referenceImages: refs,
  });

  if (!out) {
    throw new Error(
      'Aucun fournisseur d’images disponible pour régénérer cette scène. ' +
        'Ajoute Cloudflare ou Gemini dans .env, ou garde le décor procédural actuel.',
    );
  }
  const saved = saveMediaAsset({
    projectId: project.id,
    sceneId: scene.id,
    kind: 'scene_image',
    buffer: out.buffer,
    mimeType: out.mimeType,
    provider: out.provider,
    model: out.model,
    metadata: { manualRegen: true },
  });

  let qa: QualityCheckResult | undefined;
  if (project.storyBible) {
    try {
      qa = await evaluateSceneImageQuality({
        imageBuffer: out.buffer,
        mimeType: out.mimeType,
        scene: toStructuredScene(scene, sceneIdx),
        bible: project.storyBible,
        attempt: 1,
      });
    } catch {
      // Keep new image even if QA judge transiently fails
    }
  }

  // Never downgrade a previously passed image if the new attempt failed badly
  if (prevQuality?.passed && qa && !qa.passed && qa.scores.totalScore + 10 < prevQuality.scores.totalScore) {
    scene.imageAssetId = prevAssetId;
    scene.imageUrl = prevUrl;
    scene.imageQuality = prevQuality;
    throw new Error(
      `Nouvelle image rejetée par le contrôle qualité (${qa.scores.totalScore}/100 < ancien score ${prevQuality.scores.totalScore}/100). Ancienne image validée conservée.`,
    );
  }

  scene.imageAssetId = saved.assetId;
  scene.imageUrl = saved.url;
  scene.imageProvider = out.provider;
  scene.imageModel = out.model;
  scene.imageQuality = qa;
  if (sceneIdx === 0) project.coverImageUrl = saved.url;

  saveServerProject(project);
  return { scene, quality: qa };
}

/**
 * Animates ONLY a single scene via real Image-to-Video without altering other scenes.
 */
export async function regenerateSingleSceneVideo(params: {
  projectId: string;
  sceneId: string;
  customAnimationPrompt?: string;
}): Promise<VideoScene> {
  const project = loadServerProject(params.projectId);
  if (!project) throw new Error('Projet introuvable sur le serveur.');

  const scene = project.scenes.find((s) => s.id === params.sceneId);
  if (!scene) throw new Error('Scène introuvable.');
  if (!scene.imageAssetId) {
    throw new Error('Générez d’abord une image réelle pour cette scène avant de l’animer.');
  }

  const imgData = readMediaAssetBuffer(scene.imageAssetId);
  if (!imgData) throw new Error('Image source introuvable sur le disque.');

  if (params.customAnimationPrompt && params.customAnimationPrompt.trim()) {
    scene.animationPrompt = params.customAnimationPrompt.trim().slice(0, 600);
  }

  const videoProvider = getActiveVideoProvider();
  const out = await videoProvider.generateClip({
    projectId: project.id,
    sceneId: scene.id,
    prompt: scene.animationPrompt || 'Smooth natural cinematic camera push-in',
    cameraMovement: scene.camera || 'zoom_in',
    durationSec: Math.max(3, Math.min(8, Math.round(scene.durationSec || 5))),
    aspectRatio: '9:16',
    sourceImage: {
      mimeType: imgData.record.mimeType,
      base64Data: imgData.buffer.toString('base64'),
    },
  });

  const saved = saveMediaAsset({
    projectId: project.id,
    sceneId: scene.id,
    kind: 'scene_video',
    buffer: out.buffer,
    mimeType: out.mimeType,
    provider: out.provider,
    model: out.model,
    durationSec: out.durationSec,
    metadata: { manualRegen: true },
  });

  scene.videoAssetId = saved.assetId;
  scene.videoUrl = saved.url;
  scene.videoProvider = out.provider;
  scene.videoDurationSec = out.durationSec;

  saveServerProject(project);
  return scene;
}
