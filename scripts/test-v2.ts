/**
 * ReelStick V2 — Real Automated Verification Suite
 * Executes real tests (NO mocks of core engines):
 *  1. Security hardening: SSRF allowlist, path traversal confinement, MIME magic-byte validation.
 *  2. Real Server FFmpeg + FFprobe 1080x1920 H.264/AAC 30fps MP4 Export (Full + Chapter 1) + SRT.
 *  3. Persistent Job state & pause/resume step preservation (completed steps are never lost).
 *  4. Real Gemini Story Engine (Synopsis Analysis -> Visual Bible -> Bilingual Storyboard -> Honest Publication Pack)
 *     when GEMINI_API_KEY is configured in the environment.
 *
 * Cleans up all temporary test files from .reelstick-data/ on completion.
 */

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import 'dotenv/config';

import {
  isSafeExternalMediaUrl,
  resolveSafePath,
  validateMimeMatchesBuffer,
} from '../src/server/security';
import { sanitizeGroqError } from '../src/server/groqClient';
import { isTaskEligibleForGroq, routeStructuredTextJson } from '../src/server/textProviderRouter';
import { getJobUsageSummary, recordProviderUsage } from '../src/server/usageTracker';
import { imageProviders, getProviderStatuses } from '../src/engine/videoGenerationEngine';
import {
  cleanupTempDir,
  deleteServerProject,
  getAssetFilePath,
  getTempWorkDir,
  loadGenerationJob,
  saveGenerationJob,
  saveMediaAsset,
  saveServerProject,
  subscribeToJobUpdates,
} from '../src/providers/storage/diskStorage';
import { exportProjectToServerMp4 } from '../src/engine/ffmpegExportEngine';
import {
  analyzeSynopsis,
  buildStructuredStoryboard,
  createVisualBible,
  generatePublicationPack,
} from '../src/engine/storyEngine';
import { createInitialJobSteps, GenerationJob } from '../src/types/jobs';
import { VideoProject } from '../src/types/video';

const execFileAsync = promisify(execFile);

const TEST_PROJECT_ID = `test_v2_proj_${Date.now()}`;
const TEST_JOB_ID = `test_v2_job_${Date.now()}`;

function cleanupTestArtifacts() {
  try {
    deleteServerProject(TEST_PROJECT_ID);
  } catch {
    // ignore
  }
  try {
    const jobFile = path.resolve(process.cwd(), '.reelstick-data', 'jobs', `${TEST_JOB_ID}.json`);
    if (fs.existsSync(jobFile)) fs.unlinkSync(jobFile);
  } catch {
    // ignore
  }
  try {
    const projMediaDir = path.resolve(process.cwd(), '.reelstick-data', 'media', TEST_PROJECT_ID);
    if (fs.existsSync(projMediaDir)) fs.rmSync(projMediaDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
  // Remove test entries from assets-index.json
  try {
    const indexPath = path.resolve(process.cwd(), '.reelstick-data', 'assets-index.json');
    if (fs.existsSync(indexPath)) {
      const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      let changed = false;
      for (const [k, v] of Object.entries(idx) as Array<[string, { projectId?: string }]>) {
        if (v?.projectId === TEST_PROJECT_ID) {
          delete idx[k];
          changed = true;
        }
      }
      if (changed) {
        fs.writeFileSync(indexPath, JSON.stringify(idx, null, 2), 'utf8');
      }
    }
  } catch {
    // ignore
  }
}

async function testSecurityHardening() {
  console.log('\n[TEST 1] Security hardening (SSRF, path confinement, magic bytes)...');

  assert.equal(isSafeExternalMediaUrl('http://127.0.0.1:3000/api/jobs'), false, 'Should block 127.0.0.1');
  assert.equal(isSafeExternalMediaUrl('http://localhost/secret'), false, 'Should block localhost');
  assert.equal(isSafeExternalMediaUrl('http://169.254.169.254/latest/meta-data/'), false, 'Should block cloud metadata IP');
  assert.equal(isSafeExternalMediaUrl('http://10.0.0.1/internal'), false, 'Should block RFC1918 10.x');
  assert.equal(isSafeExternalMediaUrl('file:///etc/passwd'), false, 'Should block file:// protocol');
  assert.equal(isSafeExternalMediaUrl('https://evil-untrusted-host.example/img.png'), false, 'Should block unapproved host');
  assert.equal(
    isSafeExternalMediaUrl('https://upload.wikimedia.org/wikipedia/commons/a/a9/Example.jpg'),
    true,
    'Should allow Wikimedia Commons',
  );
  assert.equal(
    isSafeExternalMediaUrl('https://images.pexels.com/photos/123/test.jpeg'),
    true,
    'Should allow Pexels',
  );

  const baseDir = path.resolve(process.cwd(), '.reelstick-data', 'media');
  const safePath = resolveSafePath(baseDir, 'proj_123', 'scene.png');
  assert.ok(safePath.startsWith(baseDir), 'Safe path must remain inside baseDir');
  assert.throws(
    () => resolveSafePath(baseDir, '..', '..', 'etc', 'passwd'),
    /non autorisé/i,
    'Must block path traversal',
  );

  const fakePng = Buffer.from('<html>not a png image at all</html>');
  assert.equal(validateMimeMatchesBuffer(fakePng, 'image'), null, 'Must reject fake PNG');
  const realPngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  assert.equal(validateMimeMatchesBuffer(realPngHeader, 'image'), 'image/png', 'Must accept PNG magic bytes');

  console.log('  PASS: SSRF allowlist, path confinement, and MIME magic-byte checks verified.');
}

async function testRealFfmpegAndFfprobeExport() {
  console.log('\n[TEST 2] Real FFmpeg 1080x1920 H.264/AAC MP4 Export + FFprobe verification...');
  const workDir = getTempWorkDir('test_fixtures');

  try {
    const img1Path = path.join(workDir, 'frame1.png');
    const img2Path = path.join(workDir, 'frame2.png');
    const wav1Path = path.join(workDir, 'voice1.wav');
    const wav2Path = path.join(workDir, 'voice2.wav');

    await execFileAsync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:duration=0.1:rate=1', '-frames:v', '1', img1Path,
    ]);
    await execFileAsync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'smptebars=size=1080x1920:duration=0.1:rate=1', '-frames:v', '1', img2Path,
    ]);
    await execFileAsync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2.5', '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', wav1Path,
    ]);
    await execFileAsync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=523:duration=2.5', '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', wav2Path,
    ]);

    const img1Rec = saveMediaAsset({
      projectId: TEST_PROJECT_ID,
      sceneId: 'scene_1',
      kind: 'scene_image',
      buffer: fs.readFileSync(img1Path),
      mimeType: 'image/png',
      width: 1080,
      height: 1920,
    });
    const img2Rec = saveMediaAsset({
      projectId: TEST_PROJECT_ID,
      sceneId: 'scene_2',
      kind: 'scene_image',
      buffer: fs.readFileSync(img2Path),
      mimeType: 'image/png',
      width: 1080,
      height: 1920,
    });
    const wav1Rec = saveMediaAsset({
      projectId: TEST_PROJECT_ID,
      sceneId: 'scene_1',
      kind: 'voice_audio',
      buffer: fs.readFileSync(wav1Path),
      mimeType: 'audio/wav',
      durationSec: 2.5,
    });
    const wav2Rec = saveMediaAsset({
      projectId: TEST_PROJECT_ID,
      sceneId: 'scene_2',
      kind: 'voice_audio',
      buffer: fs.readFileSync(wav2Path),
      mimeType: 'audio/wav',
      durationSec: 2.5,
    });

    const project: VideoProject = {
      id: TEST_PROJECT_ID,
      title: 'Test V2 Cinematic Export',
      sourceStory: 'Test V2 FFmpeg export 9:16',
      caption: 'Test export FFmpeg 9:16',
      hashtags: ['test', 'cinema'],
      language: 'fr',
      format: 'series',
      voice: 'Puck',
      musicStyle: 'dramatic_pulse',
      visualStyle: 'cinematic_realism',
      transitionStyle: 'whip_pan',
      costMode: 'economy',
      targetMinutes: 1,
      createdAt: Date.now(),
      scenes: [
        {
          id: 'scene_1',
          beatLabel: 'Chapitre 1 · Plan 1',
          chapterNumber: 1,
          durationSec: 2.5,
          narration: 'Une nuit d’orage sur les toits de Paris, un horloger découvre une clé oubliée.',
          environment: 'dark_dramatic',
          mood: 'suspense',
          camera: 'zoom_in',
          effect: 'none',
          prop: { type: 'none', primaryText: '' },
          sfx: 'whoosh',
          visualPrompt: 'Cinematic rainy Paris rooftop at night, brass key in hand',
          imageAssetId: img1Rec.assetId,
          imageUrl: img1Rec.url,
          audioAssetId: wav1Rec.assetId,
          audioUrl: wav1Rec.url,
          characters: [],
          localized: {
            fr: {
              beatLabel: 'Chapitre 1 · Plan 1',
              narration: 'Une nuit d’orage sur les toits de Paris, un horloger découvre une clé oubliée.',
              propPrimaryText: '',
              audioAssetId: wav1Rec.assetId,
              audioUrl: wav1Rec.url,
              audioDurationSec: 2.5,
            },
            en: {
              beatLabel: 'Chapter 1 · Shot 1',
              narration: 'On a stormy night above Paris rooftops, a watchmaker discovers a forgotten key.',
              propPrimaryText: '',
            },
          },
        },
        {
          id: 'scene_2',
          beatLabel: 'Chapitre 2 · Plan 2',
          chapterNumber: 2,
          durationSec: 2.5,
          narration: 'Derrière la porte secrète, le temps lui-même semble s’être arrêté.',
          environment: 'lab_workshop',
          mood: 'dramatic',
          camera: 'pan_right',
          effect: 'none',
          prop: { type: 'none', primaryText: '' },
          sfx: 'dramatic_hit',
          visualPrompt: 'Ancient hidden clockwork chamber glowing softly',
          imageAssetId: img2Rec.assetId,
          imageUrl: img2Rec.url,
          audioAssetId: wav2Rec.assetId,
          audioUrl: wav2Rec.url,
          characters: [],
          localized: {
            fr: {
              beatLabel: 'Chapitre 2 · Plan 2',
              narration: 'Derrière la porte secrète, le temps lui-même semble s’être arrêté.',
              propPrimaryText: '',
              audioAssetId: wav2Rec.assetId,
              audioUrl: wav2Rec.url,
              audioDurationSec: 2.5,
            },
            en: {
              beatLabel: 'Chapter 2 · Shot 2',
              narration: 'Behind the secret door, time itself appears to have stopped.',
              propPrimaryText: '',
            },
          },
        },
      ],
    };

    saveServerProject(project);

    const fullExport = await exportProjectToServerMp4({
      project,
      language: 'fr',
      includeSubtitles: true,
      resolution: '1080p',
    });

    assert.equal(fullExport.probe.valid, true, 'Full MP4 must pass ffprobe validation');
    assert.equal(fullExport.probe.codecVideo, 'h264', 'Video codec must be h264');
    assert.equal(fullExport.probe.codecAudio, 'aac', 'Audio codec must be aac');
    assert.equal(fullExport.probe.width, 1080, 'Width must be 1080');
    assert.equal(fullExport.probe.height, 1920, 'Height must be 1920');
    assert.ok(fullExport.probe.fps >= 29.5 && fullExport.probe.fps <= 30.5, `FPS should be ~30, got ${fullExport.probe.fps}`);
    // Durée attendue : 2 voix de 2,5 s + respiration 0,35 s + finale 0,6 s = 5,95 s.
    assert.ok(fullExport.probe.durationSec >= 5.8 && fullExport.probe.durationSec <= 6.1, `Duration should be ~5.95s voice-driven with breathing tails, got ${fullExport.probe.durationSec}`);
    assert.ok(
      fullExport.probe.audioDurationSec >= fullExport.probe.durationSec - 0.5,
      `Audio duration (${fullExport.probe.audioDurationSec}s) must cover full video (${fullExport.probe.durationSec}s)`,
    );
    assert.equal(fullExport.asset.metadata?.xfadeTransition, 'slideleft', 'whip_pan must apply slideleft xfade');
    assert.equal(fullExport.asset.metadata?.includeSfx, true, 'Server SFX mixing must be recorded');
    assert.ok(fullExport.probe.sizeBytes > 10_000, 'MP4 file must be non-empty');

    const srtFilePath = getAssetFilePath(fullExport.srtAsset);
    assert.ok(srtFilePath && fs.existsSync(srtFilePath), 'SRT file must exist on disk');
    const srtContent = fs.readFileSync(srtFilePath, 'utf8');
    assert.ok(srtContent.includes('-->'), 'SRT must contain valid timestamps');

    const chap1Export = await exportProjectToServerMp4({
      project,
      language: 'fr',
      chapterNumber: 1,
      includeSubtitles: true,
      resolution: '1080p',
    });

    assert.equal(chap1Export.sceneCount, 1, 'Chapter 1 export must contain 1 scene');
    assert.equal(chap1Export.probe.valid, true, 'Chapter 1 MP4 must pass ffprobe');
    assert.ok(chap1Export.probe.durationSec < fullExport.probe.durationSec, 'Chapter 1 must be shorter than full video');

    const noSubExport = await exportProjectToServerMp4({
      project,
      language: 'fr',
      chapterNumber: 1,
      includeSubtitles: false,
      resolution: '1080p',
    });
    assert.equal(noSubExport.probe.valid, true, 'No-subtitle MP4 must still pass ffprobe');
    assert.equal(noSubExport.probe.width, 1080);

    console.log(
      `  PASS: Full MP4 (${fullExport.probe.width}x${fullExport.probe.height}, ${fullExport.probe.codecVideo}/${fullExport.probe.codecAudio}, ${fullExport.probe.fps}fps, ${fullExport.probe.durationSec}s, ${Math.round(fullExport.probe.sizeBytes / 1024)} KB) + Chapter 1 MP4 (${chap1Export.probe.durationSec}s) + No-Subtitles MP4 + SRT verified via ffprobe.`,
    );
  } finally {
    cleanupTempDir(workDir);
  }
}

async function testJobPersistenceAndResumeState() {
  console.log('\n[TEST 3] Job persistence & resume step preservation...');

  const steps = createInitialJobSteps().map((st, idx) => ({
    ...st,
    status: idx < 4 ? ('completed' as const) : idx === 4 ? ('failed' as const) : ('pending' as const),
    progressPercent: idx < 4 ? 100 : 0,
    error: idx === 4 ? 'Simulated network interruption' : undefined,
  }));

  const job: GenerationJob = {
    jobId: TEST_JOB_ID,
    projectId: TEST_PROJECT_ID,
    status: 'failed',
    currentStep: 'generating_images',
    progress: 33,
    steps,
    costMode: 'economy',
    visualStyle: 'cinematic_realism',
    targetMinutes: 1,
    languages: ['fr', 'en'],
    estimate: {
      costMode: 'economy',
      visualStyle: 'cinematic_realism',
      estimatedScenes: 10,
      aiImageCalls: 12,
      aiVideoClips: 0,
      ttsCalls: 20,
      qaCalls: 10,
      note: 'Test estimate',
    },
    retryCount: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  saveGenerationJob(job);
  const loaded = loadGenerationJob(TEST_JOB_ID);
  assert.ok(loaded, 'Job must reload from disk');
  assert.equal(loaded.steps.filter((s) => s.status === 'completed').length, 4, 'Steps 1-4 must remain completed');
  assert.equal(loaded.steps[4].status, 'failed', 'Step 5 must reflect failed state');

  let streamedUpdates = 0;
  let lastStreamStatus = '';
  const unsubscribe = subscribeToJobUpdates(TEST_JOB_ID, (u) => {
    streamedUpdates += 1;
    lastStreamStatus = u.status;
  });

  const resumedSteps = loaded.steps.map((s) =>
    s.status === 'completed' ? s : { ...s, status: 'pending' as const, error: undefined },
  );
  saveGenerationJob({ ...loaded, status: 'running', steps: resumedSteps });
  unsubscribe();
  assert.equal(streamedUpdates, 1, 'SSE pub/sub must immediately notify subscribers on saveGenerationJob');
  assert.equal(lastStreamStatus, 'running', 'SSE pub/sub must deliver updated status');

  const reloadedResumed = loadGenerationJob(TEST_JOB_ID);
  assert.ok(reloadedResumed, 'Resumed job must reload from disk');
  assert.equal(
    reloadedResumed.steps.slice(0, 4).every((s) => s.status === 'completed'),
    true,
    'Steps 1-4 must NOT be reset on resume',
  );
  assert.equal(reloadedResumed.steps[4].status, 'pending', 'Failed step 5 must become pending on resume');

  console.log('  PASS: Job saved to disk, SSE pub/sub notified live, and resumed without losing completed steps 1–4.');
}

async function testRealStoryEngine() {
  console.log('\n[TEST 4] Real Gemini Story Engine (Synopsis -> Visual Bible -> Storyboard -> Honest Pack)...');
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    console.log('  SKIP: GEMINI_API_KEY not configured in environment.');
    return;
  }

  const sampleSynopsis =
    "En 1927 à Lyon, Claire, une jeune horlogère portant un manteau bleu marine et une montre à gousset en laiton, découvre dans l'atelier poussiéreux de son grand-père une lettre cachée mentionnant un automate capable de jouer une mélodie oubliée. Alors qu'un orage éclate, elle remonte le mécanisme dans la pièce éclairée à la bougie et réveille un secret de famille gardé depuis quarante ans.";

  const analysis = await analyzeSynopsis(sampleSynopsis);
  assert.ok(analysis.genre.length > 0, 'Analysis must detect genre');
  assert.ok(analysis.chronologicalEvents.length >= 2, 'Analysis must extract chronological events');

  const bible = await createVisualBible(sampleSynopsis, analysis, 'cinematic_realism');
  assert.ok(bible.characters.length >= 1, 'Visual Bible must define at least 1 character');
  assert.ok(
    bible.characters[0].characterId.startsWith('character_'),
    `Expected character_001 ID, got ${bible.characters[0].characterId}`,
  );
  assert.ok(bible.locations.length >= 1, 'Visual Bible must define at least 1 location');
  assert.ok(
    bible.locations[0].locationId.startsWith('location_'),
    `Expected location_001 ID, got ${bible.locations[0].locationId}`,
  );

  const board = await buildStructuredStoryboard({
    synopsis: sampleSynopsis,
    analysis,
    bible,
    targetMinutes: 1,
    isSeries: false,
  });
  assert.ok(board.scenes.length >= 6, `Expected at least 6 scenes for 1-min story, got ${board.scenes.length}`);
  const firstScene = board.scenes[0];
  assert.ok(firstScene.narrationFr.length > 10, 'Scene 1 must have French narration');
  assert.ok(firstScene.narrationEn.length > 10, 'Scene 1 must have English narration');
  assert.ok(
    firstScene.imagePrompt.length > 120,
    `Scene 1 imagePrompt must be rich & untruncated (got ${firstScene.imagePrompt.length} chars)`,
  );

  const pack = await generatePublicationPack({
    titleFr: board.titleFr,
    titleEn: board.titleEn,
    synopsis: sampleSynopsis,
    analysis,
    totalChapters: 1,
  });
  assert.equal(pack.fr.trendDataSource, 'thematic_suggestions_only', 'Must honestly mark FR hashtags as thematic suggestions');
  assert.equal(pack.en.trendDataSource, 'thematic_suggestions_only', 'Must honestly mark EN hashtags as thematic suggestions');
  assert.ok(pack.fr.thematicHashtags.length >= 5, 'FR pack must include thematic hashtags');
  assert.ok(pack.en.thematicHashtags.length >= 5, 'EN pack must include thematic hashtags');

  console.log(
    `  PASS: Story Engine generated "${board.titleFr}" (${board.scenes.length} bilingual scenes, ${bible.characters.length} character(s) [${bible.characters[0].characterId}], ${bible.locations.length} location(s) [${bible.locations[0].locationId}], prompt length=${firstScene.imagePrompt.length} chars, honest thematic pack verified).`,
  );
}

async function testGroqTextRouterAndGuardrails() {
  console.log('\n[TEST 5] Groq priority text routing, Gemini fallback & text-only guardrails...');

  // 1. Strict text-only scope: images, video, multimodal QA, and audio MUST NEVER be routed to Groq
  assert.equal(isTaskEligibleForGroq('story_analysis'), true);
  assert.equal(isTaskEligibleForGroq('translation'), true);
  assert.equal(isTaskEligibleForGroq('tiktok_pack'), true);
  assert.equal(isTaskEligibleForGroq('image_generation'), false, 'Groq must NEVER handle image generation');
  assert.equal(isTaskEligibleForGroq('video_generation'), false, 'Groq must NEVER handle video generation');
  assert.equal(isTaskEligibleForGroq('visual_qa'), false, 'Groq must NEVER handle multimodal visual QA');
  assert.equal(isTaskEligibleForGroq('tts'), false, 'Groq must NEVER handle TTS');

  // 2. Secret scrubbing
  const scrubbed = sanitizeGroqError('Auth failed for key gsk_1234567890abcdef1234567890 with Bearer secret_token_xyz');
  assert.equal(scrubbed.includes('gsk_1234'), false, 'Must redact gsk_ keys');
  assert.equal(scrubbed.includes('secret_token_xyz'), false, 'Must redact Bearer tokens');

  // 3. Groq priority path succeeds without touching Gemini fallback
  let geminiCalled = false;
  const okRoute = await routeStructuredTextJson<{ caption: string }>({
    task: 'tiktok_pack',
    groqTier: 'fast',
    groqSystemPrompt: 'test',
    groqUserPrompt: 'test',
    validate: (c): c is { caption: string } => Boolean(c && typeof (c as { caption?: string }).caption === 'string'),
    groqExecutor: async () => ({
      data: { caption: 'Accroche générée par Groq' } as unknown as never,
      model: 'llama-3.1-8b-instant',
      latencyMs: 95,
    }),
    geminiFallback: async () => {
      geminiCalled = true;
      return { caption: 'Gemini fallback' };
    },
  });
  assert.equal(okRoute.provider, 'groq');
  assert.equal(okRoute.fallbackUsed, false);
  assert.equal(geminiCalled, false, 'Gemini fallback must not be called when Groq succeeds');

  // 4. Secours Gemini seulement quand une clé Gemini est configurée
  process.env.GEMINI_API_KEY = 'cle-test-fictive';
  const fallbackRoute = await routeStructuredTextJson<{ caption: string }>({
    task: 'tiktok_pack',
    groqTier: 'fast',
    groqSystemPrompt: 'test',
    groqUserPrompt: 'test',
    groqExecutor: async () => {
      throw new Error('Quota Groq atteint (HTTP 429)');
    },
    geminiFallback: async () => ({ caption: 'Secours Gemini OK' }),
  });
  assert.equal(fallbackRoute.provider, 'gemini');
  assert.equal(fallbackRoute.fallbackUsed, true);
  assert.equal(fallbackRoute.data.caption, 'Secours Gemini OK');
  delete process.env.GEMINI_API_KEY;

  // 5. Sans clé Gemini, le secours local prend le relais sans appeler Gemini
  let geminiCalledWithoutKey = false;
  const localRoute = await routeStructuredTextJson<{ caption: string }>({
    task: 'tiktok_pack',
    groqTier: 'fast',
    groqSystemPrompt: 'test',
    groqUserPrompt: 'test',
    groqExecutor: async () => {
      throw new Error('Quota Groq atteint (HTTP 429)');
    },
    geminiFallback: async () => {
      geminiCalledWithoutKey = true;
      return { caption: 'Ne doit jamais être appelé' };
    },
    localFallback: () => ({ caption: 'Secours local OK' }),
  });
  assert.equal(localRoute.provider, 'local');
  assert.equal(geminiCalledWithoutKey, false);

  console.log('  PASS: Groq priority routing, Gemini optional fallback, local fallback without key, text-only guardrails & secret redaction verified.');
}

async function testCloudflareRegistryAndUsageTracker() {
  console.log('\n[TEST 6] Cloudflare image registry & transparent UsageTracker (unit)...');

  assert.ok(imageProviders.cloudflare_flux, 'Cloudflare FLUX image provider must be registered');
  assert.ok(imageProviders.gemini_image, 'Gemini image fallback provider must be registered');
  const statuses = getProviderStatuses();
  assert.ok(
    statuses.some((s) => s.id === 'cloudflare_flux' && s.category === 'image'),
    'Provider status list must include cloudflare_flux',
  );

  const syntheticJobId = `test_usage_${Date.now()}`;
  const logged = recordProviderUsage({
    jobId: syntheticJobId,
    provider: 'cloudflare',
    category: 'image',
    model: '@cf/black-forest-labs/flux-1-schnell',
    latencyMs: 1120,
    success: true,
    estimatedNeurons: 12,
  });
  assert.equal(logged.success, true);

  const errLogged = recordProviderUsage({
    jobId: syntheticJobId,
    provider: 'cloudflare',
    category: 'image',
    model: '@cf/black-forest-labs/flux-1-schnell',
    latencyMs: 200,
    success: false,
    error: 'HTTP 401 Bearer secret_cf_token_999999',
  });
  assert.equal(errLogged.error?.includes('secret_cf_token_999999'), false, 'UsageTracker must redact Bearer tokens');

  const jobSummary = getJobUsageSummary(syntheticJobId);
  assert.equal(jobSummary.cloudflareImages, 1);
  assert.equal(jobSummary.estimatedCloudflareNeurons, 12);
  assert.equal(jobSummary.failedCalls, 1);

  console.log('  PASS: Cloudflare provider registration and UsageTracker aggregation + redaction verified.');
}

async function main() {
  try {
    await testSecurityHardening();
    await testRealFfmpegAndFfprobeExport();
    await testJobPersistenceAndResumeState();
    await testGroqTextRouterAndGuardrails();
    await testCloudflareRegistryAndUsageTracker();
    await testRealStoryEngine();
    console.log('\nALL REELSTICK V2 TESTS PASSED.');
  } finally {
    cleanupTestArtifacts();
  }
}

main().catch((err) => {
  console.error('\nREELSTICK V2 TEST FAILED:', err);
  process.exit(1);
});
