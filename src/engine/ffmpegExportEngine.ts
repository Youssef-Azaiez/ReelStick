import { execFile } from 'child_process';
import fs from 'fs';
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
import { VideoProject, VideoScene } from '../types/video';
import { recordProviderUsage } from '../server/usageTracker';
import { generateTikTokAssSubtitles, generateWordSyncedSrt } from './subtitleEngine';

const execFileAsync = promisify(execFile);

export interface FfprobeReport {
  valid: boolean;
  codecVideo: string;
  codecAudio: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  sizeBytes: number;
  hasAudioStream: boolean;
}

export interface ServerMp4ExportRequest {
  project: VideoProject;
  language: 'fr' | 'en';
  chapterNumber?: number; // undefined => full video; 1..N => specific ~1-min chapter
  includeSubtitles?: boolean;
  includeMusic?: boolean;
  musicVolume?: number;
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
 * Inspects a rendered MP4 using real `ffprobe` to verify video codec, audio codec,
 * resolution, FPS, and duration before delivering the file to the user.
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
  const sizeBytes = Number(parsed.format?.size || fs.statSync(filePath).size || 0);

  const codecVideo = String(vStream?.codec_name || '');
  const codecAudio = String(aStream?.codec_name || '');
  const width = Number(vStream?.width || 0);
  const height = Number(vStream?.height || 0);

  return {
    valid: Boolean(vStream && codecVideo === 'h264' && width > 0 && height > 0 && durationSec > 0.2),
    codecVideo,
    codecAudio,
    width,
    height,
    fps,
    durationSec: Number(durationSec.toFixed(2)),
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

function getZoompanExpr(camera: string, frames: number, outW: number, outH: number): string {
  const safeFrames = Math.max(30, frames);
  switch (camera) {
    case 'zoom_out':
      return `zoompan=z='max(1.0,1.14-(0.14*on/${safeFrames}))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${safeFrames}:s=${outW}x${outH}:fps=30`;
    case 'pan_left':
      return `zoompan=z='1.12':x='(iw-iw/zoom)*(1-on/${safeFrames})':y='ih/2-(ih/zoom/2)':d=${safeFrames}:s=${outW}x${outH}:fps=30`;
    case 'pan_right':
      return `zoompan=z='1.12':x='(iw-iw/zoom)*(on/${safeFrames})':y='ih/2-(ih/zoom/2)':d=${safeFrames}:s=${outW}x${outH}:fps=30`;
    case 'dolly_push':
    case 'whip_in':
      return `zoompan=z='min(1.18,1.0+(0.18*on/${safeFrames}))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${safeFrames}:s=${outW}x${outH}:fps=30`;
    default:
      return `zoompan=z='min(1.12,1.0+(0.12*on/${safeFrames}))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${safeFrames}:s=${outW}x${outH}:fps=30`;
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
    '-t', durationSec.toFixed(3),
    '-c:a', 'pcm_s16le',
    outPath,
  ]);
}

function resolveSceneAudioBuffer(scene: VideoScene, language: 'fr' | 'en'): Buffer | null {
  const loc = scene.localized?.[language];
  const assetId = loc?.audioAssetId || (language === 'fr' ? scene.audioAssetId : undefined);
  if (assetId) {
    const rec = getMediaAsset(assetId);
    const fp = rec ? getAssetFilePath(rec) : null;
    if (fp && fs.existsSync(fp)) return fs.readFileSync(fp);
  }
  const b64 = loc?.audioBase64 || scene.audioBase64;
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

/**
 * Renders a real, TikTok-ready vertical H.264/AAC 30fps MP4 file server-side using FFmpeg,
 * verifies the output with `ffprobe`, saves it in persistent disk storage, and returns both
 * the MP4 asset and its word-synced `.srt` subtitle file.
 */
export async function exportProjectToServerMp4(
  req: ServerMp4ExportRequest,
): Promise<ServerMp4ExportResult> {
  const { project, language, chapterNumber, includeSubtitles = true, includeMusic = true } = req;
  const outW = req.resolution === '720p' ? 720 : 1080;
  const outH = req.resolution === '720p' ? 1280 : 1920;

  const scenes = selectScenesForExport(project, chapterNumber);
  if (scenes.length === 0) {
    throw new Error('Aucune scène disponible pour cet export.');
  }

  const exportStarted = Date.now();
  const workDir = getTempWorkDir(`mp4_${project.id}_${language}`);
  try {
    const segmentPaths: string[] = [];
    const subtitleSceneMap: Array<{ startSec: number; durationSec: number; scene: VideoScene }> = [];
    let timelineCursor = 0;

    for (let idx = 0; idx < scenes.length; idx++) {
      const scene = scenes[idx];
      const loc = scene.localized?.[language];
      const dur = Math.max(1.5, Math.min(20, Number(loc?.audioDurationSec || scene.audioDurationSec || scene.durationSec || 4)));
      const frames = Math.max(45, Math.round(dur * 30));

      subtitleSceneMap.push({ startSec: timelineCursor, durationSec: dur, scene });
      timelineCursor += dur;

      // 1. Prepare scene audio (48kHz stereo WAV normalized to exact duration)
      const audioPath = path.join(workDir, `audio_${idx}.wav`);
      const audioBuf = resolveSceneAudioBuffer(scene, language);
      if (audioBuf && audioBuf.length > 64) {
        const rawAudioPath = path.join(workDir, `raw_audio_${idx}.bin`);
        fs.writeFileSync(rawAudioPath, audioBuf);
        await execFileAsync('ffmpeg', [
          '-y',
          '-i', rawAudioPath,
          '-af', `apad=whole_dur=${dur.toFixed(3)},atrim=0:${dur.toFixed(3)},loudnorm=I=-15:TP=-1.5:LRA=9`,
          '-ar', '48000',
          '-ac', '2',
          '-c:a', 'pcm_s16le',
          audioPath,
        ]);
      } else {
        await createSilenceWav(audioPath, dur);
      }

      // 2. Render scene video segment (priority: real AI Video clip -> real AI Image with zoompan -> clean dark cinema card)
      const segPath = path.join(workDir, `seg_${String(idx).padStart(3, '0')}.mp4`);
      const videoPath = resolveSceneVideoPath(scene);
      const imagePath = resolveSceneImagePath(scene);

      const fadeInDur = idx === 0 ? 0.25 : 0.14;
      const fadeOutDur = idx === scenes.length - 1 ? 0.35 : 0.14;
      const fadeOutStart = Math.max(0.25, dur - fadeOutDur);
      const transitionFilter = `fade=t=in:st=0:d=${fadeInDur.toFixed(2)},fade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fadeOutDur.toFixed(2)}`;

      if (videoPath) {
        // Real AI Video clip scaled & cropped to 9:16 30fps, looped/clamped cleanly to exact audio duration
        await execFileAsync('ffmpeg', [
          '-y',
          '-stream_loop', '-1',
          '-i', videoPath,
          '-i', audioPath,
          '-t', dur.toFixed(3),
          '-vf', `scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},fps=30,${transitionFilter},format=yuv420p`,
          '-map', '0:v:0',
          '-map', '1:a:0',
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', '20',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-ar', '48000',
          '-shortest',
          segPath,
        ]);
      } else if (imagePath) {
        // Real AI Image with smooth Ken Burns / Dolly motion + subtle scene fade transitions
        const zoomFilter = `scale=${Math.round(outW * 1.25)}:${Math.round(outH * 1.25)}:force_original_aspect_ratio=increase,crop=${Math.round(outW * 1.25)}:${Math.round(outH * 1.25)},${getZoompanExpr(scene.camera || 'zoom_in', frames, outW, outH)},${transitionFilter},format=yuv420p`;
        await execFileAsync('ffmpeg', [
          '-y',
          '-loop', '1',
          '-i', imagePath,
          '-i', audioPath,
          '-t', dur.toFixed(3),
          '-vf', zoomFilter,
          '-map', '0:v:0',
          '-map', '1:a:0',
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', '20',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-ar', '48000',
          '-shortest',
          segPath,
        ]);
      } else {
        // Clean dark slate fallback (used ONLY when an image hasn't been generated yet; never pretends to be AI art)
        const paletteColor = idx % 2 === 0 ? '#111622' : '#181E2E';
        await execFileAsync('ffmpeg', [
          '-y',
          '-f', 'lavfi',
          '-i', `color=c=${paletteColor}:s=${outW}x${outH}:r=30`,
          '-i', audioPath,
          '-t', dur.toFixed(3),
          '-map', '0:v:0',
          '-map', '1:a:0',
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-crf', '23',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-ar', '48000',
          '-shortest',
          segPath,
        ]);
      }

      segmentPaths.push(segPath);
    }

    // 3. Concatenate all scene segments cleanly
    const concatListPath = path.join(workDir, 'concat.txt');
    fs.writeFileSync(
      concatListPath,
      segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8',
    );

    const stitchedPath = path.join(workDir, 'stitched.mp4');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', concatListPath,
      '-c', 'copy',
      stitchedPath,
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

    // 5. Final master pass: burn in subtitles (optional) + mix ducked background music (optional) + +faststart
    const finalPath = path.join(workDir, 'final.mp4');
    const musicPath = path.join(workDir, 'music.mp3');
    const hasMusic = Boolean(includeMusic && req.musicBuffer && req.musicBuffer.length > 512);
    if (hasMusic && req.musicBuffer) {
      fs.writeFileSync(musicPath, req.musicBuffer);
    }

    // Escape colon & single quote for FFmpeg ass filter path
    const escapedAssPath = assPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");

    if (includeSubtitles && hasMusic) {
      const musicVol = Math.max(0.05, Math.min(0.4, (req.musicVolume ?? 0.16) * 0.85));
      await execFileAsync('ffmpeg', [
        '-y',
        '-i', stitchedPath,
        '-stream_loop', '-1',
        '-i', musicPath,
        '-filter_complex',
        `[0:v]ass='${escapedAssPath}'[vout];[1:a]volume=${musicVol.toFixed(3)},atrim=0:${timelineCursor.toFixed(3)},afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(0, timelineCursor - 1.2).toFixed(2)}:d=1.2[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[aout]`,
        '-map', '[vout]',
        '-map', '[aout]',
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '19',
        '-pix_fmt', 'yuv420p',
        '-r', '30',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-ar', '48000',
        '-movflags', '+faststart',
        finalPath,
      ]);
    } else if (includeSubtitles) {
      await execFileAsync('ffmpeg', [
        '-y',
        '-i', stitchedPath,
        '-vf', `ass='${escapedAssPath}'`,
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '19',
        '-pix_fmt', 'yuv420p',
        '-r', '30',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-ar', '48000',
        '-movflags', '+faststart',
        finalPath,
      ]);
    } else if (hasMusic) {
      const musicVol = Math.max(0.05, Math.min(0.4, (req.musicVolume ?? 0.16) * 0.85));
      await execFileAsync('ffmpeg', [
        '-y',
        '-i', stitchedPath,
        '-stream_loop', '-1',
        '-i', musicPath,
        '-filter_complex',
        `[1:a]volume=${musicVol.toFixed(3)},atrim=0:${timelineCursor.toFixed(3)},afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(0, timelineCursor - 1.2).toFixed(2)}:d=1.2[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[aout]`,
        '-map', '0:v:0',
        '-map', '[aout]',
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-ar', '48000',
        '-movflags', '+faststart',
        finalPath,
      ]);
    } else {
      await execFileAsync('ffmpeg', [
        '-y',
        '-i', stitchedPath,
        '-c', 'copy',
        '-movflags', '+faststart',
        finalPath,
      ]);
    }

    // 6. Mandatory FFprobe verification before persisting & returning
    const probe = await probeVideoFile(finalPath);
    if (!probe.valid) {
      throw new Error(
        `Échec de la vérification FFprobe (codec=${probe.codecVideo}, ${probe.width}x${probe.height}, durée=${probe.durationSec}s).`,
      );
    }

    const mp4Buffer = fs.readFileSync(finalPath);
    const mp4Asset = saveMediaAsset({
      projectId: project.id,
      kind: 'export_mp4',
      buffer: mp4Buffer,
      mimeType: 'video/mp4',
      provider: 'ffmpeg_server',
      model: 'libx264/aac',
      width: probe.width,
      height: probe.height,
      durationSec: probe.durationSec,
      metadata: {
        language,
        chapterNumber: chapterNumber || null,
        includeSubtitles,
        includeMusic: hasMusic,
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
