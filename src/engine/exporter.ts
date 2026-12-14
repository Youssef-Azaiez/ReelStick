import { ExportQuality, VideoProject } from '../types/video';
import { StudioAudioEngine } from './audioEngine';
import { CANVAS_H, CANVAS_W } from './environments';
import { buildTimeline, preloadProjectBackdrops, renderFrame } from './renderer';

export interface ExportOptions {
  project: VideoProject;
  audioEngine: StudioAudioEngine;
  showSubtitles: boolean;
  voiceVol: number;
  musicVol: number;
  sfxVol: number;
  quality?: ExportQuality;
  onProgress: (ratio: number) => void;
  signal: AbortSignal;
}

function slugifyTitle(title: string): string {
  return (
    (title || 'stickreel')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'stickreel'
  );
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function exportVideoFile(
  opts: ExportOptions,
): Promise<{ filename: string; mimeType: string }> {
  const {
    project,
    audioEngine,
    showSubtitles,
    voiceVol,
    musicVol,
    sfxVol,
    quality = 'fhd60',
    onProgress,
    signal,
  } = opts;

  const isFhd = quality === 'fhd60';
  const scaleFactor = isFhd ? 1.5 : 1.0; // 1080x1920 Full HD vs 720x1280 HD
  const targetFps = isFhd ? 60 : 30;
  const videoBitrate = isFhd ? 10_500_000 : 5_500_000;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(CANVAS_W * scaleFactor);
  canvas.height = Math.round(CANVAS_H * scaleFactor);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible pour l’export.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Preload all AI 2.5D SVGs / HD Photo-Toon backdrops before frame 0
  await preloadProjectBackdrops(project);

  const { totalDurationSec } = buildTimeline(project);

  // Pick best supported MediaRecorder container
  const candidates = [
    { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  const chosen =
    candidates.find(
      (c) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mime),
    ) || { mime: 'video/webm', ext: 'webm' };

  const videoStream = canvas.captureStream(targetFps);
  const audioStream = audioEngine.getRecordStream();
  const combinedStream = new MediaStream([
    ...videoStream.getVideoTracks(),
    ...audioStream.getAudioTracks(),
  ]);

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(combinedStream, {
    mimeType: chosen.mime,
    videoBitsPerSecond: videoBitrate,
    audioBitsPerSecond: 192_000,
  });

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: chosen.mime }));
    recorder.onerror = () => reject(new Error('Erreur MediaRecorder lors de l’encodage vidéo.'));
  });

  const drawScaledFrame = (tSec: number) => {
    ctx.setTransform(scaleFactor, 0, 0, scaleFactor, 0, 0);
    renderFrame(ctx, project, tSec, showSubtitles);
  };

  // Render first frame before starting recorder
  drawScaledFrame(0);

  // Schedule & decode all audio FIRST, then start MediaRecorder synchronized to AudioContext clock!
  await audioEngine.schedulePlayback(project, 0, {
    voiceVol,
    musicVol,
    sfxVol,
    muteSpeakers: false,
  });

  recorder.start(250);
  const fallbackWallStart = performance.now();

  await new Promise<void>((resolve, reject) => {
    const step = () => {
      if (signal.aborted) {
        audioEngine.stopAll();
        if (recorder.state !== 'inactive') recorder.stop();
        reject(new Error('Export annulé.'));
        return;
      }

      // Drive frame rendering directly from Web Audio's hardware clock for 100% lip/voice/subtitle sync!
      const audioClockSec = audioEngine.getPlaybackTimeSec();
      const elapsedSec =
        audioClockSec !== null ? audioClockSec : (performance.now() - fallbackWallStart) / 1000;

      drawScaledFrame(Math.min(elapsedSec, totalDurationSec));
      onProgress(Math.min(1, elapsedSec / totalDurationSec));

      if (elapsedSec >= totalDurationSec + 0.12) {
        resolve();
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });

  audioEngine.stopAll();
  if (recorder.state !== 'inactive') {
    recorder.stop();
  }

  const blob = await stopPromise;
  const slug = slugifyTitle(project.title);
  const resTag = isFhd ? '1080p60' : '720p30';
  const cleanTag = showSubtitles ? '' : '-clean';
  const filename = `${slug}-${project.language}-${resTag}${cleanTag}.${chosen.ext}`;

  triggerBlobDownload(blob, filename);
  return { filename, mimeType: chosen.mime };
}

function formatSrtTime(totalSec: number): string {
  const clamped = Math.max(0, totalSec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

/**
 * Generates a 100% synchronized SubRip (.SRT) subtitle file locked to detected WAV speech bounds,
 * ready to import straight into CapCut, Canva, Premiere Pro, or DaVinci Resolve.
 */
export function buildSrtContent(project: VideoProject): string {
  const { entries } = buildTimeline(project);
  const blocks: string[] = [];
  let cueIndex = 1;

  for (const entry of entries) {
    const words = entry.scene.narration.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    const spStart =
      typeof entry.scene.speechStartSec === 'number' ? entry.scene.speechStartSec : 0.04;
    const spEnd =
      typeof entry.scene.speechEndSec === 'number' && entry.scene.speechEndSec > spStart + 0.2
        ? entry.scene.speechEndSec
        : Math.max(spStart + 0.4, entry.durationSec - 0.06);

    const speechDur = Math.max(0.3, spEnd - spStart);
    // Split into punchy 4-5 word TikTok caption chunks
    const chunkSize = 5;
    const chunks: string[] = [];
    for (let i = 0; i < words.length; i += chunkSize) {
      chunks.push(words.slice(i, i + chunkSize).join(' '));
    }

    const totalChars = chunks.reduce((acc, c) => acc + Math.max(1, c.length), 0);
    let cursor = entry.startSec + spStart;

    for (const chunk of chunks) {
      const share = Math.max(1, chunk.length) / totalChars;
      const dur = Math.max(0.25, speechDur * share);
      const start = cursor;
      const end = Math.min(entry.endSec, cursor + dur);
      blocks.push(`${cueIndex}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${chunk}\n`);
      cueIndex += 1;
      cursor = end;
    }
  }

  return blocks.join('\n');
}

export function downloadSrtSubtitles(project: VideoProject): string {
  const srt = buildSrtContent(project);
  const filename = `${slugifyTitle(project.title)}-${project.language}.srt`;
  const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

function encodeAudioBufferToWav(buffer: AudioBuffer): Blob {
  const numChannels = 1;
  const sampleRate = buffer.sampleRate;
  const samples = buffer.getChannelData(0);
  const dataLength = samples.length * 2;
  const arrayBuffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Stitches all scene voiceover WAV clips into a single continuous timeline-locked 16-bit PCM .WAV
 * master track for instant import into Canva Video, CapCut, or Premiere Pro.
 */
export async function exportMasterVoiceWav(project: VideoProject): Promise<string> {
  const { entries, totalDurationSec } = buildTimeline(project);
  const voicedEntries = entries.filter((e) => {
    const loc = e.scene.localized?.[project.language];
    return Boolean(loc?.audioUrl || e.scene.audioUrl || loc?.audioBase64 || e.scene.audioBase64);
  });
  if (voicedEntries.length === 0) {
    throw new Error('Générez d’abord la voix off pour exporter la piste audio master (.WAV).');
  }

  const sampleRate = 24000;
  const totalSamples = Math.max(sampleRate, Math.ceil((totalDurationSec + 0.1) * sampleRate));
  const offline = new OfflineAudioContext(1, totalSamples, sampleRate);

  for (const entry of voicedEntries) {
    const loc = entry.scene.localized?.[project.language];
    const url = loc?.audioUrl || entry.scene.audioUrl;
    const b64 = loc?.audioBase64 || entry.scene.audioBase64;
    let rawBuf: ArrayBuffer | null = null;
    if (url) {
      const resp = await fetch(url);
      if (resp.ok) rawBuf = await resp.arrayBuffer();
    } else if (b64) {
      const rawBin = atob(b64);
      const bytes = new Uint8Array(rawBin.length);
      for (let i = 0; i < rawBin.length; i++) bytes[i] = rawBin.charCodeAt(i);
      rawBuf = bytes.buffer;
    }
    if (!rawBuf) continue;
    const decoded = await offline.decodeAudioData(rawBuf.slice(0));
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(entry.startSec);
  }

  const rendered = await offline.startRendering();
  const wavBlob = encodeAudioBufferToWav(rendered);
  const filename = `${slugifyTitle(project.title)}-${project.language}-voix-master.wav`;
  triggerBlobDownload(wavBlob, filename);
  return filename;
}
