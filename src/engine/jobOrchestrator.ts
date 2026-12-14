import crypto from 'crypto';
import fs from 'fs';
import {
  computePromptHash,
  findCachedAssetByHash,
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
  getVoiceProviderChain,
  shouldAnimateSceneWithAiVideo,
} from './videoGenerationEngine';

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
): Promise<ImageGenerationResult> {
  const chain = getImageProviderChain();
  if (chain.length === 0) {
    throw new Error(
      'Aucun fournisseur d’images configuré côté serveur (CLOUDFLARE_API_TOKEN ou GEMINI_API_KEY requis).',
    );
  }
  let lastErr: unknown;
  for (const provider of chain) {
    try {
      return await provider.generateImage(req);
    } catch (err) {
      lastErr = err;
      const { message } = extractApiError(err);
      console.warn(`[ImagePipeline] ${provider.id} a échoué, tentative secours: ${message}`);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Échec de génération d’image sur tous les moteurs.');
}

async function synthesizeVoiceWithFallback(req: {
  text: string;
  language: 'fr' | 'en';
  voice: string;
  jobId?: string;
}) {
  const chain = getVoiceProviderChain(req.language);
  if (chain.length === 0) {
    throw new Error('Aucun fournisseur vocal configuré côté serveur.');
  }
  let lastErr: unknown;
  for (const provider of chain) {
    try {
      return await provider.synthesize(req);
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
  const format = input.format || (targetMinutes > 1 ? 'series' : 'full60');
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

  let job = loadGenerationJob(jobId);
  if (!job) {
    activeControllers.delete(jobId);
    return;
  }
  let project = loadServerProject(job.projectId);
  if (!project) {
    saveGenerationJob({ ...job, status: 'failed', error: 'Projet introuvable sur le serveur.' });
    activeControllers.delete(jobId);
    return;
  }

  job = saveGenerationJob({ ...job, status: 'running', error: undefined });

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
      const totalChapters = Math.max(1, Math.ceil(job.targetMinutes));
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

    // STEP 5: Generating real scene images (NEVER falls back to SVG/placeholders!)
    if (!isStepDone(job, 'generating_images')) {
      if (checkAborted(jobId)) return;
      if (job.visualStyle === 'stickman_2_5d') {
        job = updateStep(job, 'generating_images', {
          status: 'skipped',
          completedItems: project.scenes.length,
          totalItems: project.scenes.length,
          detail: 'Mode Stickman 2.5D sélectionné (rendu vectoriel/canvas natif).',
        });
      } else {
        const total = project.scenes.length;
        const primaryImgName = getImageProviderChain()[0]?.name || 'Fournisseur images';
        job = updateStep(job, 'generating_images', {
          status: 'running',
          startedAt: Date.now(),
          completedItems: 0,
          totalItems: total,
          detail: `Génération d’images réelles via ${primaryImgName} (0/${total})...`,
        });

        let generatedCount = 0;
        let lastImgError: string | undefined;
        let usedProviders = new Set<string>();

        for (let i = 0; i < project.scenes.length; i++) {
          if (checkAborted(jobId)) return;
          const scene = project.scenes[i];
          if (scene.imageAssetId) {
            generatedCount++;
            if (scene.imageProvider) usedProviders.add(scene.imageProvider);
            job = updateStep(job, 'generating_images', {
              completedItems: generatedCount,
              totalItems: total,
              detail: `Image ${generatedCount}/${total} (déjà validée)`,
            });
            continue;
          }

          const fullPrompt = composeEnrichedScenePrompt(scene, project.storyBible);
          const promptHash = computePromptHash(`scene_img|${scene.id}|${job.visualStyle}|${fullPrompt}`);
          const cached = findCachedAssetByHash(project.id, 'scene_image', promptHash);

          if (cached) {
            scene.imageAssetId = cached.assetId;
            scene.imageUrl = cached.url;
            scene.imageProvider = cached.provider;
            scene.imageModel = cached.model;
            if (cached.provider) usedProviders.add(cached.provider);
            recordProviderUsage({
              jobId,
              provider: cached.provider === 'cloudflare_flux' ? 'cloudflare' : 'gemini',
              category: 'image',
              model: cached.model || 'cached',
              latencyMs: 0,
              success: true,
              cached: true,
            });
            generatedCount++;
          } else {
            try {
              const refs = buildReferenceBuffersForScene(project.storyBible, scene.characterIds);
              const out = await generateImageWithFallback({
                projectId: project.id,
                sceneId: scene.id,
                jobId,
                prompt: fullPrompt,
                visualStyle: job.visualStyle,
                costMode: job.costMode,
                aspectRatio: '9:16',
                referenceImages: refs,
              });
              const asset = saveMediaAsset({
                projectId: project.id,
                sceneId: scene.id,
                kind: 'scene_image',
                buffer: out.buffer,
                mimeType: out.mimeType,
                provider: out.provider,
                model: out.model,
                promptHash,
                metadata: { sceneNumber: i + 1 },
              });
              scene.imageAssetId = asset.assetId;
              scene.imageUrl = asset.url;
              scene.imageProvider = out.provider;
              scene.imageModel = out.model;
              usedProviders.add(out.provider);
              generatedCount++;
            } catch (err) {
              const { status, message } = extractApiError(err);
              lastImgError = message;
              if (status === 403 || status === 429) {
                break;
              }
            }
          }

          if (i === 0 && scene.imageUrl) {
            project.coverImageUrl = scene.imageUrl;
          }
          project = saveServerProject(project);
          job = updateStep(job, 'generating_images', {
            completedItems: generatedCount,
            totalItems: total,
            detail: `Images réelles générées : ${generatedCount}/${total}`,
          });
        }

        if (generatedCount === 0 && lastImgError) {
          job = updateStep(job, 'generating_images', {
            status: 'failed',
            completedItems: 0,
            totalItems: total,
            finishedAt: Date.now(),
            error: lastImgError,
            detail: 'Fournisseurs image indisponibles — aucune fausse image générée.',
          });
          throw new Error(`Impossible de générer les images de la vidéo : ${lastImgError}`);
        } else {
          const provLabel = Array.from(usedProviders).join(' + ') || primaryImgName;
          job = updateStep(job, 'generating_images', {
            status: 'completed',
            completedItems: generatedCount,
            totalItems: total,
            finishedAt: Date.now(),
            detail: lastImgError
              ? `${generatedCount}/${total} images via ${provLabel} (${lastImgError.slice(0, 80)})`
              : `${generatedCount}/${total} images réelles générées (${provLabel})`,
          });
        }
      }
    }

    // STEP 6: Multimodal Visual Consistency Quality Control (100-pt rubric, max 2 auto-retries)
    if (!isStepDone(job, 'checking_consistency')) {
      if (checkAborted(jobId)) return;
      const scenesWithImages = project.scenes.filter((s) => Boolean(s.imageAssetId));
      if (scenesWithImages.length === 0 || !project.storyBible) {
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
        let checked = 0;
        let passedCount = 0;

        for (let i = 0; i < project.scenes.length; i++) {
          if (checkAborted(jobId)) return;
          const scene = project.scenes[i];
          if (!scene.imageAssetId) continue;
          if (scene.imageQuality?.passed) {
            checked++;
            passedCount++;
            continue;
          }

          const structured = toStructuredScene(scene, i);
          let bestAssetId = scene.imageAssetId;
          let bestUrl = scene.imageUrl;
          let bestQuality: QualityCheckResult | undefined = scene.imageQuality;

          for (let attempt = 1; attempt <= maxQaAttempts; attempt++) {
            const mediaData = readMediaAssetBuffer(scene.imageAssetId);
            if (!mediaData) break;
            try {
              const qa = await evaluateSceneImageQuality({
                imageBuffer: mediaData.buffer,
                mimeType: mediaData.record.mimeType,
                scene: structured,
                bible: project.storyBible!,
                attempt,
              });

              if (!bestQuality || qa.scores.totalScore >= bestQuality.scores.totalScore) {
                bestQuality = qa;
                bestAssetId = scene.imageAssetId;
                bestUrl = scene.imageUrl;
              }

              if (qa.passed || attempt >= maxQaAttempts || !qa.correctivePrompt) {
                break;
              }

              const refs = buildReferenceBuffersForScene(project.storyBible, scene.characterIds);
              const correctedPrompt = `${composeEnrichedScenePrompt(scene, project.storyBible)}\nCORRECTION REQUIRED: ${qa.correctivePrompt}`;
              const regen = await generateImageWithFallback({
                projectId: project.id,
                sceneId: scene.id,
                prompt: correctedPrompt,
                visualStyle: job.visualStyle,
                costMode: job.costMode,
                aspectRatio: '9:16',
                referenceImages: refs,
              });
              const newAsset = saveMediaAsset({
                projectId: project.id,
                sceneId: scene.id,
                kind: 'scene_image',
                buffer: regen.buffer,
                mimeType: regen.mimeType,
                provider: regen.provider,
                model: regen.model,
                metadata: { sceneNumber: i + 1, qaAttempt: attempt + 1 },
              });
              scene.imageAssetId = newAsset.assetId;
              scene.imageUrl = newAsset.url;
            } catch {
              break;
            }
          }

          // Always preserve the highest-scoring image (never lose a validated asset!)
          scene.imageAssetId = bestAssetId;
          scene.imageUrl = bestUrl;
          scene.imageQuality = bestQuality;
          if (bestQuality?.passed) passedCount++;
          checked++;
          project = saveServerProject(project);

          job = updateStep(job, 'checking_consistency', {
            completedItems: checked,
            totalItems: total,
            detail: `QA visuel : ${checked}/${total} analysées · ${passedCount} validées (≥80/100)`,
          });
        }

        job = updateStep(job, 'checking_consistency', {
          status: 'completed',
          completedItems: checked,
          totalItems: total,
          finishedAt: Date.now(),
          detail: `${passedCount}/${total} scènes validées ≥80/100`,
        });
      }
    }

    // STEP 7: Animating scenes (Image-to-Video via Veo/Omni/Kling/Runway)
    if (!isStepDone(job, 'animating_scenes')) {
      if (checkAborted(jobId)) return;
      const currentCostMode = job.costMode;
      const currentVisualStyle = job.visualStyle;
      const totalScenesCount = project.scenes.length;
      const targets = project.scenes
        .map((scene, idx) => ({ scene, idx }))
        .filter(
          ({ scene, idx }) =>
            Boolean(scene.imageAssetId) &&
            shouldAnimateSceneWithAiVideo({
              costMode: currentCostMode,
              visualStyle: currentVisualStyle,
              sceneIndex: idx,
              totalScenes: totalScenesCount,
            }),
        );

      if (targets.length === 0) {
        job = updateStep(job, 'animating_scenes', {
          status: 'skipped',
          detail:
            job.costMode === 'economy'
              ? 'Mode Economy : mouvements caméra cinéma FFmpeg sur images HD.'
              : 'Aucune image source éligible pour l’animation vidéo IA.',
        });
      } else {
        const videoProvider = getActiveVideoProvider();
        job = updateStep(job, 'animating_scenes', {
          status: 'running',
          startedAt: Date.now(),
          completedItems: 0,
          totalItems: targets.length,
          detail: `Animation Image-to-Video IA (0/${targets.length})...`,
        });

        let animated = 0;
        let lastVidError: string | undefined;

        for (const { scene, idx } of targets) {
          if (checkAborted(jobId)) return;
          if (scene.videoAssetId) {
            animated++;
            continue;
          }
          const imgData = scene.imageAssetId ? readMediaAssetBuffer(scene.imageAssetId) : null;
          if (!imgData) continue;

          try {
            const out = await videoProvider.generateClip({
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
            });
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
            project = saveServerProject(project);
          } catch (err) {
            const { status, message } = extractApiError(err);
            lastVidError = message;
            if (status === 403 || status === 429) break;
          }

          job = updateStep(job, 'animating_scenes', {
            completedItems: animated,
            totalItems: targets.length,
            detail: `Clips vidéo IA : ${animated}/${targets.length}`,
          });
        }

        job = updateStep(job, 'animating_scenes', {
          status: animated > 0 ? 'completed' : 'skipped',
          completedItems: animated,
          totalItems: targets.length,
          finishedAt: Date.now(),
          detail:
            animated > 0
              ? `${animated}/${targets.length} clips vidéo IA natifs générés (+ animation cinéma FFmpeg sur le reste)`
              : `0 clip vidéo IA natif (compte vidéo facturé requis : Veo/Kling/Runway) — animation cinéma FFmpeg (zoom/pan + transitions fluides) appliquée.${lastVidError ? ` (${lastVidError.slice(0, 70)})` : ''}`,
        });
      }
    }

    // STEP 8 & 9: Creating French & English Voiceovers (Gemini TTS -> automatic fallback Cloudflare MeloTTS)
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

      const total = project.scenes.length;
      job = updateStep(job, stepKey, {
        status: 'running',
        startedAt: Date.now(),
        completedItems: 0,
        totalItems: total,
        detail: `Synthèse vocale ${lang.toUpperCase()} (0/${total})...`,
      });

      let voiced = 0;
      const usedVoiceProviders = new Set<string>();
      for (let i = 0; i < project.scenes.length; i++) {
        if (checkAborted(jobId)) return;
        const scene = project.scenes[i];
        const loc = scene.localized?.[lang];
        const spokenText = (loc?.narration || scene.narration || '').trim();
        if (!spokenText) continue;

        if (loc?.audioAssetId) {
          voiced++;
          continue;
        }

        const hash = computePromptHash(`tts|${lang}|${project.voice}|${spokenText}`);
        const cached = findCachedAssetByHash(project.id, 'voice_audio', hash);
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
          if (voiced > 0) {
            await new Promise((r) => setTimeout(r, 1500));
          }
          const out = await synthesizeVoiceWithFallback({
            text: spokenText,
            language: lang,
            voice: project.voice,
            jobId,
          });
          audioBuffer = out.buffer;
          usedVoiceProviders.add(out.provider);
          const saved = saveMediaAsset({
            projectId: project.id,
            sceneId: scene.id,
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
        if (!scene.localized) scene.localized = {};
        scene.localized[lang] = {
          beatLabel: loc?.beatLabel || scene.beatLabel,
          narration: spokenText,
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
          // L'image reste le temps de la voix, plus une courte respiration constante.
          scene.durationSec = sceneScreenDurationSec({ audioDurationSec: wavInfo.durationSec }, false);
          scene.speechStartSec = wavInfo.speechStartSec;
          scene.speechEndSec = wavInfo.speechEndSec;
          scene.speechEnvelope = wavInfo.speechEnvelope;
        }

        voiced++;
        project = saveServerProject(project);
        job = updateStep(job, stepKey, {
          completedItems: voiced,
          totalItems: total,
          detail: `Voix ${lang.toUpperCase()} : ${voiced}/${total} scènes`,
        });
      }

      const voiceProvLabel = Array.from(usedVoiceProviders).join(' + ') || 'TTS';
      job = updateStep(job, stepKey, {
        status: 'completed',
        completedItems: voiced,
        totalItems: total,
        finishedAt: Date.now(),
        detail: `${voiced}/${total} voix ${lang.toUpperCase()} générées (${voiceProvLabel})`,
      });
    }

    // STEP 10: Synchronizing word-level subtitles
    if (!isStepDone(job, 'synchronizing_subtitles')) {
      if (checkAborted(jobId)) return;
      const total = project.scenes.length * job.languages.length;
      job = updateStep(job, 'synchronizing_subtitles', {
        status: 'running',
        startedAt: Date.now(),
        completedItems: 0,
        totalItems: total,
        detail: 'Alignement mot-à-mot des sous-titres FR & EN...',
      });

      let aligned = 0;
      for (const lang of job.languages) {
        for (const scene of project.scenes) {
          if (checkAborted(jobId)) return;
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

          if (scene.localized?.[lang]) {
            scene.localized[lang]!.wordTimestamps = words;
          }
          if (lang === project.language) {
            scene.wordTimestamps = words;
          }
          aligned++;
        }
      }

      project = saveServerProject(project);
      job = updateStep(job, 'synchronizing_subtitles', {
        status: 'completed',
        completedItems: aligned,
        totalItems: total,
        finishedAt: Date.now(),
        detail: `Sous-titres mot-à-mot alignés (${job.languages.map((l) => l.toUpperCase()).join(' + ')})`,
      });
    }

    // STEP 11: Real Automatic Server-Side FFmpeg MP4 Assembly + Mandatory FFprobe Integrity Verification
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
      const musicBuffer = await loadMusicBufferForExport(project.musicTrackId);
      const aiVideoClipCount = project.scenes.filter((s) => Boolean(s.videoAssetId)).length;
      const finalExports: Partial<Record<'fr' | 'en', FinalMp4ExportMeta>> = {
        ...(project.finalExports || {}),
      };

      let renderedCount = 0;
      for (const lang of exportLangs) {
        if (checkAborted(jobId)) return;
        job = updateStep(job, 'editing_video', {
          completedItems: renderedCount,
          totalItems: exportLangs.length,
          detail: `Encodage MP4 ${lang.toUpperCase()} + mixage audio + vérification FFprobe...`,
        });

        const exported = await exportProjectToServerMp4({
          project,
          language: lang,
          includeSubtitles,
          includeMusic: Boolean(musicBuffer),
          musicVolume: 0.16,
          musicBuffer,
          resolution: '1080p',
        });

        // Strict integrity verification: file must exist on disk and pass ffprobe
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
      }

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
      const totalChapters = Math.max(1, Math.ceil(job.targetMinutes));
      const pack = await generatePublicationPack({
        titleFr: project.localizedMeta?.fr?.title || project.title,
        titleEn: project.localizedMeta?.en?.title || project.title,
        synopsis: project.sourceStory,
        analysis: project.storyAnalysis,
        totalChapters,
      });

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
