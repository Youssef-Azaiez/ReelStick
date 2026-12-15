import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import {
  cleanupTempDir,
  getAssetFilePath,
  getMediaAsset,
  getTempWorkDir,
  saveMediaAsset,
} from '../providers/storage/diskStorage';
import { MediaAssetRecord } from '../types/media';
import { SfxType, TransitionStyle, VideoProject, VideoScene } from '../types/video';
import { recordProviderUsage } from '../server/usageTracker';
import { generateTikTokAssSubtitles, generateWordSyncedSrt } from './subtitleEngine';
// La timeline d'export est pilotée par la durée réelle de la voix de chaque scène.
import { EXPORT_QUALITY, planVoiceSyncedTimeline, validateExportProbe } from './voiceSync';

const execFileAsync = promisify(execFile);

export interface FfprobeReport {
  valid: boolean;
  codecVideo: string;
  codecAudio: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  audioDurationSec: number;
  sizeBytes: number;
  hasAudioStream: boolean;
}

export interface ServerMp4ExportRequest {
  project: VideoProject;
  language: 'fr' | 'en';
  chapterNumber?: number; // undefined => full video; 1..N => specific ~1-min chapter
  includeSubtitles?: boolean;
  includeMusic?: boolean;
  includeSfx?: boolean;
  musicVolume?: number;
  sfxVolume?: number;
  musicBuffer?: Buffer;
  resolution?: '1080p' | '720p';
}

export interface ServerMp4ExportResult {
  asset: MediaAssetRecord;
  probe: FfprobeReport;
  srtAsset: MediaAssetRecord;
  sceneCount: number;
  language: 'fr' | 'en';
  chapterNumber?: number;
}

/**
 * Runs an async worker across an array with bounded concurrency while preserving output order.
 */
async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));

  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });

  await Promise.all(runners);
  return results;
}

/**
 * Maps project transition styles to verified FFmpeg 4.4.2 xfade transitions.
 * Returns null for hard cuts ('cut') to use fast lossless concat.
 */
function resolveXfadeTransition(style?: TransitionStyle): string | null {
  switch (style) {
    case 'cut':
      return null;
    case 'whip_pan':
      return 'slideleft';
    case 'comic_wipe':
      return 'wipeleft';
    case 'flash':
      return 'fadewhite';
    case 'zoom_punch':
      return 'fadeblack';
    default:
      return 'fade';
  }
}

/**
 * Inspects a rendered MP4 using real `ffprobe` to verify video codec, audio codec,
 * resolution, FPS, video duration, and continuous audio stream duration before delivering the file.
 */
export async function probeVideoFile(filePath: string): Promise<FfprobeReport> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath],
    { maxBuffer: 4 * 1024 * 1024 },
  );

  const parsed = JSON.parse(stdout || '{}');
  const streams: Array<Record<string, unknown>> = Array.isArray(parsed.streams) ? parsed.streams : [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  const aStream = streams.find((s) => s.codec_type === 'audio');

  let fps = 0;
  const rFrameRate = String(vStream?.r_frame_rate || vStream?.avg_frame_rate || '0/1');
  const [num, den] = rFrameRate.split('/').map(Number);
  if (num > 0 && den > 0) fps = Number((num / den).toFixed(2));

  const durationSec = Number(
    parsed.format?.duration || vStream?.duration || aStream?.duration || 0,
  );
  const audioDurationSec = Number(aStream?.duration || parsed.format?.duration || 0);
  const sizeBytes = Number(parsed.format?.size || fs.statSync(filePath).size || 0);

  const codecVideo = String(vStream?.codec_name || '');
  const codecAudio = String(aStream?.codec_name || '');
  const width = Number(vStream?.width || 0);
  const height = Number(vStream?.height || 0);
  const audioCoversVideo = !aStream || durationSec <= 1.5 || audioDurationSec >= durationSec - 1.5;

  return {
    valid: Boolean(
      vStream &&
        codecVideo === 'h264' &&
        width > 0 &&
        height > 0 &&
        durationSec > 0.2 &&
        audioCoversVideo,
    ),
    codecVideo,
    codecAudio,
    width,
    height,
    fps,
    durationSec: Number(durationSec.toFixed(2)),
    audioDurationSec: Number(audioDurationSec.toFixed(2)),
    sizeBytes,
    hasAudioStream: Boolean(aStream),
  };
}

/**
 * Resolves the subset of scenes to export (full video OR a specific ~1-minute chapter).
 */
export function selectScenesForExport(
  project: VideoProject,
  chapterNumber?: number,
): VideoScene[] {
  if (!chapterNumber || chapterNumber < 1) {
    return project.scenes;
  }

  // First check explicit V2 chapterNumber tags
  const tagged = project.scenes.filter((s) => s.chapterNumber === chapterNumber);
  if (tagged.length > 0) return tagged;

  // Fallback: compute chapters from partBreakAfter / ~60s boundaries (100% compatible with V1.5 projects)
  const chapters: VideoScene[][] = [];
  let bucket: VideoScene[] = [];
  let accSec = 0;
  for (let i = 0; i < project.scenes.length; i++) {
    const sc = project.scenes[i];
    bucket.push(sc);
    accSec += sc.durationSec || 4;
    const isLast = i === project.scenes.length - 1;
    if (!isLast && (sc.partBreakAfter || accSec >= 58)) {
      chapters.push(bucket);
      bucket = [];
      accSec = 0;
    }
  }
  if (bucket.length > 0) chapters.push(bucket);
  return chapters[chapterNumber - 1] || [];
}

// Mouvement caméra adouci : la progression suit une courbe smoothstep pour
// démarrer et finir en douceur, sans à-coup visible sur les images fixes.
function getZoompanExpr(camera: string, frames: number, outW: number, outH: number): string {
  const safeFrames = Math.max(30, frames);
  const p = `(on/${safeFrames - 1})`;
  const e = `(${p}*${p}*(3-2*${p}))`;
  switch (camera) {
    case 'zoom_out':
      return `zoompan=z='1.14-0.14*${e}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${safeFrames}:s=${outW}x${outH}:fps=30`;
    case 'pan_left':
      return `zoompan=z='1.12':x='(iw-iw/zoom)*(1-${e})':y='ih/2-(ih/zoom/2)':d=${safeFrames}:s=${outW}x${outH}:fps=30`;
    case 'pan_right':
      return `zoompan=z='1.12':x='(iw-iw/zoom)*${e}':y='ih/2-(ih/zoom/2)':d=${safeFrames}:s=${outW}x${outH}:fps=30`;
    case 'dolly_push':
    case 'whip_in':
      return `zoompan=z='1.0+0.18*${e}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${safeFrames}:s=${outW}x${outH}:fps=30`;
    default:
      return `zoompan=z='1.0+0.12*${e}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${safeFrames}:s=${outW}x${outH}:fps=30`;
  }
}

/**
 * Generates a silent WAV file of exact duration so every scene has a clean 48kHz stereo audio track
 * even if a single scene is missing voiceover.
 */
async function createSilenceWav(outPath: string, durationSec: number): Promise<void> {
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi',
    '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
    '-t', durationSec.toFixed(6),
    '-c:a', 'pcm_s16le',
    outPath,
  ]);
}

/**
 * Synthesizes a procedural 48kHz stereo sound effect WAV via FFmpeg lavfi (zero external downloads).
 */
async function createSceneSfxWav(sfx: SfxType | string, outPath: string): Promise<boolean> {
  if (!sfx || sfx === 'none') return false;

  let lavfiInput = '';
  let postFilter = 'aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo';

  switch (sfx) {
    case 'dramatic_hit':
    case 'cannon_boom':
    case 'slam':
      lavfiInput = "aevalsrc=exprs='0.85*sin(2*PI*(92*exp(-5*t)+34)*t)*exp(-4.2*t)':s=48000:d=0.65:c=stereo";
      postFilter = 'lowpass=f=360,afade=t=out:st=0.35:d=0.30,aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo';
      break;
    case 'ding':
    case 'plaque_drop':
      lavfiInput = "aevalsrc=exprs='(0.6*sin(2*PI*1046.5*t)+0.3*sin(2*PI*1568*t))*exp(-5.5*t)':s=48000:d=0.45:c=stereo";
      postFilter = 'afade=t=out:st=0.25:d=0.20,aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo';
      break;
    case 'stopwatch_tick':
    case 'clickety_clack':
      lavfiInput = "aevalsrc=exprs='0.65*sin(2*PI*1800*t)*exp(-45*t)+0.55*sin(2*PI*1400*(t-0.18))*exp(-45*max(0,t-0.18))*gte(t,0.18)':s=48000:d=0.36:c=stereo";
      break;
    case 'sizzle':
    case 'saw':
    case 'paint':
    case 'splinters':
      lavfiInput = 'anoisesrc=d=0.42:c=white:r=48000';
      postFilter = 'bandpass=f=1800:w=1200,afade=t=in:st=0:d=0.05,afade=t=out:st=0.12:d=0.30,volume=0.38,aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo';
      break;
    case 'whoosh':
    default:
      lavfiInput = 'anoisesrc=d=0.38:c=pink:r=48000';
      postFilter = 'highpass=f=320,lowpass=f=2400,afade=t=in:st=0:d=0.14,afade=t=out:st=0.14:d=0.24,volume=0.55,aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo';
      break;
  }

  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi',
    '-i', lavfiInput,
    '-af', postFilter,
    '-ar', '48000',
    '-ac', '2',
    '-c:a', 'pcm_s16le',
    outPath,
  ]);
  return true;
}

function resolveSceneAudioBuffer(
  scene: VideoScene,
  language: 'fr' | 'en',
  projectLanguage?: 'fr' | 'en',
): Buffer | null {
  const loc = scene.localized?.[language];
  const assetId =
    loc?.audioAssetId ||
    (language === projectLanguage || !projectLanguage ? scene.audioAssetId : undefined) ||
    scene.audioAssetId;
  if (assetId) {
    const rec = getMediaAsset(assetId);
    const fp = rec ? getAssetFilePath(rec) : null;
    if (fp && fs.existsSync(fp)) return fs.readFileSync(fp);
  }
  const b64 =
    loc?.audioBase64 ||
    (language === projectLanguage || !projectLanguage ? scene.audioBase64 : undefined) ||
    scene.audioBase64;
  if (b64) {
    const cleaned = b64.includes(',') ? b64.split(',')[1] : b64;
    return Buffer.from(cleaned, 'base64');
  }
  return null;
}

function resolveSceneImagePath(scene: VideoScene): string | null {
  if (scene.imageAssetId) {
    const rec = getMediaAsset(scene.imageAssetId);
    const fp = rec ? getAssetFilePath(rec) : null;
    if (fp && fs.existsSync(fp)) return fp;
  }
  return null;
}

function resolveSceneVideoPath(scene: VideoScene): string | null {
  if (scene.videoAssetId) {
    const rec = getMediaAsset(scene.videoAssetId);
    const fp = rec ? getAssetFilePath(rec) : null;
    if (fp && fs.existsSync(fp)) return fp;
  }
  return null;
}

interface SceneRenderPlan {
  idx: number;
  scene: VideoScene;
  startSec: number;
  frames: number;
  dur: number;
  segFrames: number;
  segDur: number;
}

/**
 * Renders a real, TikTok-ready vertical H.264/AAC 30fps MP4 file server-side using FFmpeg:
 * - Parallel per-scene encoding across CPU cores (~2x faster)
 * - Procedural server-side SFX mixed cleanly onto each scene's 48kHz stereo PCM voice track
 * - Zero-drift cinema xfade transitions aligned to the exact audio timeline
 * - Single continuous AAC encode across the entire timeline with zero mid-video dropouts
 */
export async function exportProjectToServerMp4(
  req: ServerMp4ExportRequest,
): Promise<ServerMp4ExportResult> {
  const {
    project,
    language,
    chapterNumber,
    includeSubtitles = true,
    includeMusic = true,
    includeSfx = true,
  } = req;
  const outW = req.resolution === '720p' ? 720 : 1080;
  const outH = req.resolution === '720p' ? 1280 : 1920;
  const sfxVol = Math.max(0.05, Math.min(0.65, req.sfxVolume ?? 0.30));

  const scenes = selectScenesForExport(project, chapterNumber);
  if (scenes.length === 0) {
    throw new Error('Aucune scène disponible pour cet export.');
  }

  const exportStarted = Date.now();
  const workDir = getTempWorkDir(`mp4_${project.id}_${language}`);
  try {
    // Timeline pilotée par la voix : chaque scène dure sa narration réelle
    // dans la langue exportée, plus une courte respiration constante.
    const xfadeTransition = resolveXfadeTransition(project.transitionStyle);
    const xfadeDur = 7 / 30;
    const timingInputs = scenes.map((scene) => {
      const loc = scene.localized?.[language];
      return {
        audioDurationSec: Number(loc?.audioDurationSec || 0) || undefined,
        fallbackDurationSec: Number(scene.durationSec || 4),
      };
    });
    const minSceneDur = Math.min(
      ...planVoiceSyncedTimeline(timingInputs, false).plans.map((plan) => plan.durationSec),
    );
    const useXfade = Boolean(
      xfadeTransition && scenes.length >= 2 && scenes.length <= 25 && minSceneDur >= 1.2,
    );
    const { plans: timingPlans, totalDurationSec: timelineCursor } = planVoiceSyncedTimeline(
      timingInputs,
      useXfade,
    );
    const scenePlans: SceneRenderPlan[] = timingPlans.map((plan, idx) => ({
      idx,
      scene: scenes[idx],
      frames: plan.frames,
      dur: plan.durationSec,
      startSec: plan.startSec,
      segFrames: plan.segmentFrames,
      segDur: plan.segmentFrames / 30,
    }));

    const subtitleSceneMap = scenePlans.map((p) => ({
      startSec: p.startSec,
      durationSec: p.dur,
      scene: p.scene,
    }));

    // Export une seule passe quand toutes les scènes sont des images :
    // pas d'encodage intermédiaire par scène, un seul encodage final.
    const fastSinglePass =
      useXfade &&
      scenes.every((scene) => resolveSceneImagePath(scene) && !resolveSceneVideoPath(scene));
    // Cache des effets sonores procéduraux, générés une fois par type.
    const sfxCache = new Map<string, Promise<boolean>>();
    const getSfxWav = (sfx: string): Promise<boolean> => {
      const existing = sfxCache.get(sfx);
      if (existing) return existing;
      const promise = createSceneSfxWav(sfx, path.join(workDir, `sfx_${sfx}.wav`));
      sfxCache.set(sfx, promise);
      return promise;
    };

    // Audio par scène en parallèle ; segments vidéo seulement si nécessaire.
    const concurrency = Math.min(4, Math.max(2, os.cpus()?.length || 2));
    const renderedSegments = await runWithConcurrency(
      scenePlans,
      concurrency,
      async (plan) => {
        const { idx, scene, dur, segFrames, segDur } = plan;

        // 1. Piste voix 48 kHz exacte par scène, normalisation rapide avant apad/atrim.
        const voiceOnlyPath = path.join(workDir, `voice_${String(idx).padStart(3, '0')}.wav`);
        const audioPath = path.join(workDir, `audio_${String(idx).padStart(3, '0')}.wav`);
        const audioBuf = resolveSceneAudioBuffer(scene, language, project.language);

        if (audioBuf && audioBuf.length > 64) {
          const rawAudioPath = path.join(workDir, `raw_audio_${idx}.bin`);
          fs.writeFileSync(rawAudioPath, audioBuf);
          try {
            await execFileAsync('ffmpeg', [
              '-y',
              '-i', rawAudioPath,
              '-af',
              `aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo,dynaudnorm=f=150:g=15:m=12,alimiter=limit=0.95,apad=whole_dur=${dur.toFixed(6)},atrim=0:${dur.toFixed(6)},asetpts=PTS-STARTPTS`,
              '-ar', '48000',
              '-ac', '2',
              '-c:a', 'pcm_s16le',
              voiceOnlyPath,
            ]);
          } catch {
            // Secours sans normalisation si un clip très court échoue.
            await execFileAsync('ffmpeg', [
              '-y',
              '-i', rawAudioPath,
              '-af',
              `aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo,apad=whole_dur=${dur.toFixed(6)},atrim=0:${dur.toFixed(6)},asetpts=PTS-STARTPTS`,
              '-ar', '48000',
              '-ac', '2',
              '-c:a', 'pcm_s16le',
              voiceOnlyPath,
            ]);
          }
        } else {
          await createSilenceWav(voiceOnlyPath, dur);
        }

        // 1b. Optional procedural server-side SFX mixed cleanly onto this scene's PCM track
        let mixedWithSfx = false;
        if (includeSfx && scene.sfx && scene.sfx !== 'none') {
          const sfxWavPath = path.join(workDir, `sfx_${scene.sfx}.wav`);
          try {
            const generated = await getSfxWav(scene.sfx);
            if (generated && fs.existsSync(sfxWavPath)) {
              const delayMs =
                scene.sfx === 'plaque_drop'
                  ? Math.max(80, Math.min(Math.round(dur * 340), Math.round((dur - 0.5) * 1000)))
                  : 45;
              await execFileAsync('ffmpeg', [
                '-y',
                '-i', voiceOnlyPath,
                '-i', sfxWavPath,
                '-filter_complex',
                `[0:a]aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo[v];[1:a]aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=${sfxVol.toFixed(3)},apad=whole_dur=${dur.toFixed(6)},atrim=0:${dur.toFixed(6)},asetpts=PTS-STARTPTS[fx];[v][fx]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95,atrim=0:${dur.toFixed(6)},asetpts=PTS-STARTPTS[out]`,
                '-map', '[out]',
                '-ar', '48000',
                '-ac', '2',
                '-c:a', 'pcm_s16le',
                audioPath,
              ]);
              mixedWithSfx = true;
            }
          } catch {
            // Never let a procedural SFX issue block export; keep clean voice WAV
          }
        }
        if (!mixedWithSfx) {
          fs.renameSync(voiceOnlyPath, audioPath);
        }

        // 2. Segment vidéo intermédiaire, sauf export une seule passe.
        const segPath = path.join(workDir, `seg_${String(idx).padStart(3, '0')}.mp4`);
        if (fastSinglePass) {
          return { segPath: '', audioPath };
        }
        const videoPath = resolveSceneVideoPath(scene);
        const imagePath = resolveSceneImagePath(scene);

        const edgeFilters: string[] = [];
        if (useXfade) {
          if (idx === 0) edgeFilters.push('fade=t=in:st=0:d=0.22');
          if (idx === scenes.length - 1) {
            edgeFilters.push(`fade=t=out:st=${Math.max(0.25, segDur - 0.30).toFixed(2)}:d=0.30`);
          }
        } else {
          const fadeInDur = idx === 0 ? 0.25 : 0.14;
          const fadeOutDur = idx === scenes.length - 1 ? 0.35 : 0.14;
          const fadeOutStart = Math.max(0.25, segDur - fadeOutDur);
          edgeFilters.push(`fade=t=in:st=0:d=${fadeInDur.toFixed(2)}`);
          edgeFilters.push(`fade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fadeOutDur.toFixed(2)}`);
        }
        const transitionFilter = edgeFilters.length > 0 ? `${edgeFilters.join(',')},` : '';

        if (videoPath) {
          await execFileAsync('ffmpeg', [
            '-y',
            '-stream_loop', '-1',
            '-i', videoPath,
            '-t', segDur.toFixed(6),
            '-vf', `scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},fps=30,${transitionFilter}format=yuv420p`,
            '-an',
            '-c:v', 'libx264',
            '-preset', EXPORT_QUALITY.segmentPreset,
            '-crf', String(EXPORT_QUALITY.segmentCrf),
            '-pix_fmt', 'yuv420p',
            '-r', '30',
            '-video_track_timescale', '15360',
            segPath,
          ]);
        } else if (imagePath) {
          const zoomFilter = `scale=${Math.round(outW * 1.25)}:${Math.round(outH * 1.25)}:force_original_aspect_ratio=increase,crop=${Math.round(outW * 1.25)}:${Math.round(outH * 1.25)},${getZoompanExpr(scene.camera || 'zoom_in', segFrames, outW, outH)},${transitionFilter}format=yuv420p`;
          await execFileAsync('ffmpeg', [
            '-y',
            '-loop', '1',
            '-i', imagePath,
            '-t', segDur.toFixed(6),
            '-vf', zoomFilter,
            '-an',
            '-c:v', 'libx264',
            '-preset', EXPORT_QUALITY.segmentPreset,
            '-crf', String(EXPORT_QUALITY.segmentCrf),
            '-pix_fmt', 'yuv420p',
            '-r', '30',
            '-video_track_timescale', '15360',
            segPath,
          ]);
        } else {
          const paletteColor = idx % 2 === 0 ? '#111622' : '#181E2E';
          await execFileAsync('ffmpeg', [
            '-y',
            '-f', 'lavfi',
            '-i', `color=c=${paletteColor}:s=${outW}x${outH}:r=30`,
            '-t', segDur.toFixed(6),
            '-vf', `${transitionFilter}format=yuv420p`,
            '-an',
            '-c:v', 'libx264',
            '-preset', EXPORT_QUALITY.segmentPreset,
            '-crf', String(EXPORT_QUALITY.segmentCrf),
            '-pix_fmt', 'yuv420p',
            '-r', '30',
            '-video_track_timescale', '15360',
            segPath,
          ]);
        }

        return { segPath, audioPath };
      },
    );

    const videoSegmentPaths = renderedSegments.map((s) => s.segPath);
    const audioSegmentPaths = renderedSegments.map((s) => s.audioPath);

    // 3. Concatenate all uncompressed 48kHz stereo PCM WAVs into ONE continuous gapless master voice+SFX track
    const audioConcatListPath = path.join(workDir, 'audio_concat.txt');
    fs.writeFileSync(
      audioConcatListPath,
      audioSegmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8',
    );
    const masterVoicePath = path.join(workDir, 'master_voice.wav');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', audioConcatListPath,
      '-ar', '48000',
      '-ac', '2',
      '-c:a', 'pcm_s16le',
      masterVoicePath,
    ]);

    // 4. Generate word-synced SRT & ASS subtitles
    const srtContent = generateWordSyncedSrt(subtitleSceneMap, language);
    const srtAsset = saveMediaAsset({
      projectId: project.id,
      kind: 'subtitle',
      buffer: Buffer.from(srtContent, 'utf8'),
      mimeType: 'text/plain; charset=utf-8',
      durationSec: Number(timelineCursor.toFixed(2)),
      metadata: {
        language,
        chapterNumber: chapterNumber || null,
        format: 'srt',
      },
    });

    const assPath = path.join(workDir, 'subtitles.ass');
    if (includeSubtitles) {
      const assContent = generateTikTokAssSubtitles(
        subtitleSceneMap,
        language,
        project.subtitleStyle || 'karaoke_gold',
      );
      fs.writeFileSync(assPath, assContent, 'utf8');
    }

    // 5. Final master pass: single continuous AAC encode (+ optional xfade, subtitles & music) + +faststart
    const finalPath = path.join(workDir, 'final.mp4');
    const musicPath = path.join(workDir, 'music.mp3');
    const hasMusic = Boolean(includeMusic && req.musicBuffer && req.musicBuffer.length > 512);
    if (hasMusic && req.musicBuffer) {
      fs.writeFileSync(musicPath, req.musicBuffer);
    }

    const escapedAssPath = assPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    const musicVol = Math.max(0.05, Math.min(0.4, (req.musicVolume ?? 0.16) * EXPORT_QUALITY.musicVolumeFactor));

    if (useXfade && xfadeTransition) {
      // Une seule passe : images ou segments, xfade, sous-titres, voix, musique.
      const ffmpegArgs: string[] = ['-y'];
      if (fastSinglePass) {
        for (const plan of scenePlans) {
          ffmpegArgs.push('-loop', '1', '-framerate', '30', '-i', resolveSceneImagePath(plan.scene) as string);
        }
      } else {
        for (const segPath of videoSegmentPaths) {
          ffmpegArgs.push('-i', segPath);
        }
      }
      const voiceInputIdx = scenePlans.length;
      ffmpegArgs.push('-i', masterVoicePath);
      const musicInputIdx = hasMusic ? voiceInputIdx + 1 : -1;
      if (hasMusic) {
        ffmpegArgs.push('-stream_loop', '-1', '-i', musicPath);
      }

      const filterParts: string[] = [];
      for (let i = 0; i < scenePlans.length; i++) {
        if (fastSinglePass) {
          // Zoom/pan adouci et fondu de bord, directement dans la passe unique.
          const plan = scenePlans[i];
          const edge =
            i === 0
              ? 'fade=t=in:st=0:d=0.22,'
              : i === scenePlans.length - 1
                ? `fade=t=out:st=${Math.max(0.25, plan.segDur - 0.3).toFixed(2)}:d=0.30,`
                : '';
          filterParts.push(
            `[${i}:v]scale=${Math.round(outW * 1.1)}:${Math.round(outH * 1.1)}:force_original_aspect_ratio=increase,crop=${Math.round(outW * 1.1)}:${Math.round(outH * 1.1)},${getZoompanExpr(plan.scene.camera || 'zoom_in', plan.segFrames, outW, outH)},trim=end_frame=${plan.segFrames},setpts=PTS-STARTPTS,${edge}fps=30,settb=1/15360,format=yuv420p[vs${i}]`,
          );
        } else {
          filterParts.push(`[${i}:v]fps=30,settb=1/15360,format=yuv420p[vs${i}]`);
        }
      }

      let prevLabel = 'vs0';
      for (let i = 1; i < scenePlans.length; i++) {
        const nextLabel = i === scenePlans.length - 1 ? 'vx_final' : `vx${i}`;
        // La transition visuelle se termine pile au début de la voix suivante.
        const offsetSec = (scenePlans[i].startSec - xfadeDur).toFixed(6);
        filterParts.push(
          `[${prevLabel}][vs${i}]xfade=transition=${xfadeTransition}:duration=${xfadeDur.toFixed(6)}:offset=${offsetSec}[${nextLabel}]`,
        );
        prevLabel = nextLabel;
      }

      const finalVideoLabel = includeSubtitles ? 'vout' : prevLabel;
      if (includeSubtitles) {
        filterParts.push(`[${prevLabel}]ass='${escapedAssPath}'[vout]`);
      }

      let audioMap = `${voiceInputIdx}:a:0`;
      if (hasMusic && musicInputIdx >= 0) {
        filterParts.push(
          `[${voiceInputIdx}:a]aresample=48000,aformat=channel_layouts=stereo[voice]`,
        );
        filterParts.push(
          `[${musicInputIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${musicVol.toFixed(3)},atrim=0:${timelineCursor.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(0, timelineCursor - 1.2).toFixed(2)}:d=1.2[bg]`,
        );
        filterParts.push(
          `[voice][bg]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[aout]`,
        );
        audioMap = '[aout]';
      }

      ffmpegArgs.push(
        '-filter_complex', filterParts.join(';'),
        '-map', `[${finalVideoLabel}]`,
        '-map', audioMap,
        '-t', timelineCursor.toFixed(6),
        '-c:v', 'libx264',
        '-preset', EXPORT_QUALITY.masterPreset,
        '-crf', String(EXPORT_QUALITY.masterCrf),
        '-pix_fmt', 'yuv420p',
        '-r', '30',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-ar', '48000',
        '-ac', '2',
        '-movflags', '+faststart',
        finalPath,
      );

      await execFileAsync('ffmpeg', ffmpegArgs, { maxBuffer: 8 * 1024 * 1024 });
    } else {
      // Lossless video concat path (hard cut, 1-scene chapter, or >25 scenes)
      const videoConcatListPath = path.join(workDir, 'video_concat.txt');
      fs.writeFileSync(
        videoConcatListPath,
        videoSegmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'),
        'utf8',
      );
      const stitchedVideoPath = path.join(workDir, 'stitched_video.mp4');
      await execFileAsync('ffmpeg', [
        '-y',
        '-f', 'concat',
        '-safe', '0',
        '-i', videoConcatListPath,
        '-c:v', 'copy',
        '-an',
        stitchedVideoPath,
      ]);

      if (includeSubtitles && hasMusic) {
        await execFileAsync('ffmpeg', [
          '-y',
          '-i', stitchedVideoPath,
          '-i', masterVoicePath,
          '-stream_loop', '-1',
          '-i', musicPath,
          '-filter_complex',
          `[0:v]ass='${escapedAssPath}'[vout];[1:a]aresample=48000,aformat=channel_layouts=stereo[voice];[2:a]aresample=48000,aformat=channel_layouts=stereo,volume=${musicVol.toFixed(3)},atrim=0:${timelineCursor.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(0, timelineCursor - 1.2).toFixed(2)}:d=1.2[bg];[voice][bg]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[aout]`,
          '-map', '[vout]',
          '-map', '[aout]',
          '-t', timelineCursor.toFixed(6),
          '-c:v', 'libx264',
          '-preset', EXPORT_QUALITY.masterPreset,
          '-crf', String(EXPORT_QUALITY.masterCrf),
          '-pix_fmt', 'yuv420p',
          '-r', '30',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-ar', '48000',
          '-ac', '2',
          '-movflags', '+faststart',
          finalPath,
        ]);
      } else if (includeSubtitles) {
        await execFileAsync('ffmpeg', [
          '-y',
          '-i', stitchedVideoPath,
          '-i', masterVoicePath,
          '-vf', `ass='${escapedAssPath}'`,
          '-map', '0:v:0',
          '-map', '1:a:0',
          '-t', timelineCursor.toFixed(6),
          '-c:v', 'libx264',
          '-preset', EXPORT_QUALITY.masterPreset,
          '-crf', String(EXPORT_QUALITY.masterCrf),
          '-pix_fmt', 'yuv420p',
          '-r', '30',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-ar', '48000',
          '-ac', '2',
          '-movflags', '+faststart',
          finalPath,
        ]);
      } else if (hasMusic) {
        await execFileAsync('ffmpeg', [
          '-y',
          '-i', stitchedVideoPath,
          '-i', masterVoicePath,
          '-stream_loop', '-1',
          '-i', musicPath,
          '-filter_complex',
          `[1:a]aresample=48000,aformat=channel_layouts=stereo[voice];[2:a]aresample=48000,aformat=channel_layouts=stereo,volume=${musicVol.toFixed(3)},atrim=0:${timelineCursor.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(0, timelineCursor - 1.2).toFixed(2)}:d=1.2[bg];[voice][bg]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[aout]`,
          '-map', '0:v:0',
          '-map', '[aout]',
          '-t', timelineCursor.toFixed(6),
          '-c:v', 'copy',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-ar', '48000',
          '-ac', '2',
          '-movflags', '+faststart',
          finalPath,
        ]);
      } else {
        await execFileAsync('ffmpeg', [
          '-y',
          '-i', stitchedVideoPath,
          '-i', masterVoicePath,
          '-map', '0:v:0',
          '-map', '1:a:0',
          '-t', timelineCursor.toFixed(6),
          '-c:v', 'copy',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-ar', '48000',
          '-ac', '2',
          '-movflags', '+faststart',
          finalPath,
        ]);
      }
    }

    // Contrôle qualité strict avant livraison : format vertical exact, cadence
    // stable et durée conforme à la timeline pilotée par la voix, sans dérive.
    const probe = await probeVideoFile(finalPath);
    const qualityCheck = validateExportProbe(probe, {
      width: outW,
      height: outH,
      durationSec: timelineCursor,
    });
    if (!probe.valid || !qualityCheck.valid) {
      throw new Error(
        `Échec du contrôle qualité de l'export : ${qualityCheck.problems.join(' ; ') || 'fichier invalide'}.`,
      );
    }

    const mp4Buffer = fs.readFileSync(finalPath);
    const mp4Asset = saveMediaAsset({
      projectId: project.id,
      kind: 'export_mp4',
      buffer: mp4Buffer,
      mimeType: 'video/mp4',
      provider: 'ffmpeg_server',
      model: useXfade ? `libx264/aac+xfade(${xfadeTransition})` : 'libx264/aac',
      width: probe.width,
      height: probe.height,
      durationSec: probe.durationSec,
      metadata: {
        language,
        chapterNumber: chapterNumber || null,
        includeSubtitles,
        includeMusic: hasMusic,
        includeSfx,
        xfadeTransition: useXfade ? xfadeTransition : null,
        fps: probe.fps,
        codecVideo: probe.codecVideo,
        codecAudio: probe.codecAudio,
      },
    });

    recordProviderUsage({
      provider: 'ffmpeg',
      category: 'export',
      model: `libx264/aac-${outW}x${outH}`,
      latencyMs: Date.now() - exportStarted,
      success: true,
    });

    return {
      asset: mp4Asset,
      probe,
      srtAsset,
      sceneCount: scenes.length,
      language,
      chapterNumber,
    };
  } finally {
    cleanupTempDir(workDir);
  }
}
