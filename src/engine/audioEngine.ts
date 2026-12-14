import { resolveTrackIdForProject } from '../data/musicLibrary';
import { SfxType, VideoProject } from '../types/video';
import { buildTimeline } from './renderer';

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bin = atob(base64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

export interface WavAnalysisResult {
  durationSec: number;
  speechStartSec: number;
  speechEndSec: number;
  /** 20Hz normalized loudness envelope (0..1) for real-time stickman lip-sync */
  speechEnvelope: number[];
}

/**
 * Decodes a Gemini TTS WAV clip and extracts exact duration, speech start/end bounds
 * (stripping leading/trailing silence for 100% locked subtitle sync), and a 20Hz loudness envelope.
 */
export async function analyzeWavAudio(base64: string): Promise<WavAnalysisResult> {
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(base64ToArrayBuffer(base64).slice(0));
    const durationSec = Number(Math.max(0.8, buf.duration).toFixed(3));
    const data = buf.getChannelData(0);
    const sampleRate = buf.sampleRate;

    // 1. Scan for first and last sample above speech noise floor (0.016)
    const threshold = 0.016;
    let firstIdx = 0;
    let lastIdx = data.length - 1;

    for (let i = 0; i < data.length; i++) {
      if (Math.abs(data[i]) >= threshold) {
        firstIdx = i;
        break;
      }
    }
    for (let i = data.length - 1; i >= firstIdx; i--) {
      if (Math.abs(data[i]) >= threshold) {
        lastIdx = i;
        break;
      }
    }

    const rawStart = firstIdx / sampleRate;
    const rawEnd = lastIdx / sampleRate;
    const speechStartSec = Number(Math.max(0, rawStart - 0.025).toFixed(3));
    const speechEndSec = Number(
      Math.min(durationSec, Math.max(speechStartSec + 0.35, rawEnd + 0.04)).toFixed(3),
    );

    // 2. Compute 20Hz normalized RMS amplitude envelope (50ms bins) for lip-sync
    const binSamples = Math.max(1, Math.floor(sampleRate / 20));
    const numBins = Math.max(1, Math.ceil(data.length / binSamples));
    const rawRms: number[] = new Array(numBins);
    let maxRms = 0.001;

    for (let b = 0; b < numBins; b++) {
      const start = b * binSamples;
      const end = Math.min(data.length, start + binSamples);
      let sumSq = 0;
      for (let i = start; i < end; i++) {
        sumSq += data[i] * data[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, end - start));
      rawRms[b] = rms;
      if (rms > maxRms) maxRms = rms;
    }

    const speechEnvelope = rawRms.map((v) => {
      const norm = v / maxRms;
      return norm < 0.08 ? 0 : Number(Math.min(1, Math.pow(norm, 0.72)).toFixed(2));
    });

    return {
      durationSec,
      speechStartSec,
      speechEndSec,
      speechEnvelope,
    };
  } finally {
    await ctx.close();
  }
}

export async function measureWavDurationSec(base64: string): Promise<number> {
  const res = await analyzeWavAudio(base64);
  return res.durationSec;
}

export class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private activeNodes: AudioNode[] = [];
  private previewSource: AudioBufferSourceNode | null = null;
  private voiceBufferCache = new Map<string, AudioBuffer>();
  private musicBufferCache = new Map<string, AudioBuffer>();
  private customMusicBuffer: AudioBuffer | null = null;

  // Hardware audio clock reference for 100% drift-free video/subtitle sync
  private playbackStartCtxTime = 0;
  private playbackStartOffsetSec = 0;
  private isClockRunning = false;

  public ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;

      this.voiceGain = this.ctx.createGain();
      this.voiceGain.gain.value = 1.0;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.22;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.42;

      this.voiceGain.connect(this.masterGain);
      this.musicGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);

      this.masterGain.connect(this.ctx.destination);
      this.recordDest = this.ctx.createMediaStreamDestination();
      this.masterGain.connect(this.recordDest);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public getRecordStream(): MediaStream {
    this.ensureContext();
    return this.recordDest!.stream;
  }

  /**
   * Returns the exact current playback position in seconds locked to Web Audio's hardware clock.
   */
  public getPlaybackTimeSec(): number | null {
    if (!this.ctx || !this.isClockRunning) return null;
    const elapsed = this.ctx.currentTime - this.playbackStartCtxTime;
    return Math.max(0, this.playbackStartOffsetSec + Math.max(0, elapsed));
  }

  public setVolumes(voice: number, music: number, sfx: number) {
    if (this.voiceGain) this.voiceGain.gain.value = voice;
    if (this.musicGain) this.musicGain.gain.value = music;
    if (this.sfxGain) this.sfxGain.gain.value = sfx;
  }

  public stopPreview() {
    if (this.previewSource) {
      try {
        this.previewSource.stop();
        this.previewSource.disconnect();
      } catch {
        // Ignore already stopped
      }
      this.previewSource = null;
    }
  }

  public stopAll() {
    this.isClockRunning = false;
    this.stopPreview();
    for (const node of this.activeNodes) {
      try {
        if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
          (node as AudioScheduledSourceNode).stop();
        }
        node.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.activeNodes = [];
  }

  public async loadCustomMusicFile(file: File): Promise<number> {
    const ctx = this.ensureContext();
    const arr = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arr.slice(0));
    this.customMusicBuffer = decoded;
    return decoded.duration;
  }

  public async loadFreeTrackBuffer(trackId: string): Promise<AudioBuffer | null> {
    if (!trackId || trackId === 'none') return null;
    if (trackId === 'custom') return this.customMusicBuffer;

    const cached = this.musicBufferCache.get(trackId);
    if (cached) return cached;

    const ctx = this.ensureContext();
    const resp = await fetch(`/api/music/${encodeURIComponent(trackId)}`);
    if (!resp.ok) {
      throw new Error(`Impossible de charger la piste musicale (${resp.status}).`);
    }
    const arrBuf = await resp.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
    this.musicBufferCache.set(trackId, decoded);
    return decoded;
  }

  public async previewTrack(trackId: string, volume = 0.45): Promise<void> {
    this.stopAll();
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') await ctx.resume();

    const buf = await this.loadFreeTrackBuffer(trackId);
    if (!buf) return;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const g = ctx.createGain();
    g.gain.value = volume;
    src.connect(g);
    g.connect(ctx.destination);
    src.start(0);
    this.previewSource = src;
  }

  private async decodeSceneAudio(base64: string): Promise<AudioBuffer> {
    const key = `b64:${base64.length}:${base64.slice(0, 48)}`;
    const cached = this.voiceBufferCache.get(key);
    if (cached) return cached;

    const ctx = this.ensureContext();
    const decoded = await ctx.decodeAudioData(base64ToArrayBuffer(base64).slice(0));
    this.voiceBufferCache.set(key, decoded);
    return decoded;
  }

  private async decodeSceneAudioUrl(url: string): Promise<AudioBuffer> {
    const key = `url:${url}`;
    const cached = this.voiceBufferCache.get(key);
    if (cached) return cached;

    const ctx = this.ensureContext();
    let lastErr: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`Audio fetch failed (${resp.status})`);
        const arrBuf = await resp.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
        this.voiceBufferCache.set(key, decoded);
        return decoded;
      } catch (err) {
        lastErr = err;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 250));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Impossible de décoder la piste audio.');
  }

  public async schedulePlayback(
    project: VideoProject,
    startOffsetSec: number,
    options: { voiceVol: number; musicVol: number; sfxVol: number; muteSpeakers?: boolean },
  ): Promise<{ audioStartCtxTime: number }> {
    this.stopAll();
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.setVolumes(options.voiceVol, options.musicVol, options.sfxVol);
    if (this.masterGain) {
      this.masterGain.disconnect();
      if (!options.muteSpeakers) {
        this.masterGain.connect(ctx.destination);
      }
      if (this.recordDest) {
        this.masterGain.connect(this.recordDest);
      }
    }

    const { entries, totalDurationSec } = buildTimeline(project);
    const resolvedTrackId = resolveTrackIdForProject(project.musicTrackId, project.musicStyle);

    // 1. Pre-decode voiceover clips (in controlled batches of 3 so browser fetch pool never aborts) AND fetch/decode background music BEFORE starting the clock!
    const decodedClips = new Map<string, AudioBuffer>();
    let musicBuffer: AudioBuffer | null = null;

    const pendingVoiceEntries = entries.filter((entry) => entry.endSec > startOffsetSec);

    const decodeVoicesTask = async () => {
      for (let i = 0; i < pendingVoiceEntries.length; i += 3) {
        const batch = pendingVoiceEntries.slice(i, i + 3);
        await Promise.all(
          batch.map(async (entry) => {
            const loc = entry.scene.localized?.[project.language];
            const url = loc?.audioUrl || entry.scene.audioUrl;
            const b64 = loc?.audioBase64 || entry.scene.audioBase64;
            try {
              if (url) {
                const buf = await this.decodeSceneAudioUrl(url);
                decodedClips.set(entry.scene.id, buf);
              } else if (b64) {
                const buf = await this.decodeSceneAudio(b64);
                decodedClips.set(entry.scene.id, buf);
              }
            } catch {
              // Skip invalid clip cleanly without aborting remaining scenes
            }
          }),
        );
      }
    };

    await Promise.all([
      decodeVoicesTask(),
      (async () => {
        if (resolvedTrackId !== 'none' && options.musicVol > 0) {
          try {
            musicBuffer = await this.loadFreeTrackBuffer(resolvedTrackId);
          } catch {
            musicBuffer = null;
          }
        }
      })(),
    ]);

    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    // Anchor hardware clock AFTER all decoding/network fetches finish -> 100% locked sync!
    const now = ctx.currentTime + 0.05;
    this.playbackStartCtxTime = now;
    this.playbackStartOffsetSec = startOffsetSec;
    this.isClockRunning = true;

    // 2. Schedule voiceover & timed SFX for every scene on the exact hardware timeline
    for (const entry of entries) {
      if (entry.endSec <= startOffsetSec) continue;

      const clip = decodedClips.get(entry.scene.id);
      if (clip && this.voiceGain) {
        const src = ctx.createBufferSource();
        src.buffer = clip;
        src.connect(this.voiceGain);

        if (entry.startSec >= startOffsetSec) {
          const when = now + (entry.startSec - startOffsetSec);
          src.start(when);
        } else {
          const clipOffset = startOffsetSec - entry.startSec;
          if (clipOffset < clip.duration - 0.02) {
            src.start(now, clipOffset);
          }
        }
        this.activeNodes.push(src);
      }

      if (entry.scene.sfx !== 'none' && entry.startSec >= startOffsetSec - 0.05) {
        const delay = Math.max(0, entry.startSec - startOffsetSec);
        const sfxTime =
          entry.scene.sfx === 'plaque_drop'
            ? now + delay + entry.durationSec * 0.34
            : now + delay + 0.05;
        this.scheduleSfx(ctx, entry.scene.sfx, sfxTime);
      }
    }

    // 3. Schedule royalty-free MP3 background track looped cleanly with smooth fade-out + Auto-Ducking
    const remaining = Math.max(0, totalDurationSec - startOffsetSec);
    if (musicBuffer && this.musicGain && remaining > 0.2) {
      const buf: AudioBuffer = musicBuffer;
      const musicSrc = ctx.createBufferSource();
      musicSrc.buffer = buf;
      musicSrc.loop = true;

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.001, now);
      envGain.gain.linearRampToValueAtTime(1.0, now + 0.18);
      if (remaining > 0.6) {
        envGain.gain.setValueAtTime(1.0, now + remaining - 0.45);
        envGain.gain.linearRampToValueAtTime(0.001, now + remaining);
      }

      const duckGain = ctx.createGain();
      duckGain.gain.setValueAtTime(1.0, now);

      // Auto-ducking with strictly monotonic timestamps (prevents Web Audio automation stalls!)
      if (project.autoDucking !== false && options.voiceVol > 0.05) {
        const rawIntervals: Array<[number, number]> = [];
        for (const entry of entries) {
          if (entry.endSec <= startOffsetSec) continue;
          const clip = decodedClips.get(entry.scene.id);
          if (!clip) continue;
          const spStart = entry.scene.speechStartSec ?? 0.04;
          const spEnd = Math.min(clip.duration, entry.scene.speechEndSec ?? Math.max(0.2, clip.duration - 0.04));
          const absStart = Math.max(now, now + (entry.startSec + spStart - startOffsetSec));
          const absEnd = now + (entry.startSec + spEnd - startOffsetSec);
          if (absEnd > absStart + 0.08) {
            rawIntervals.push([absStart, absEnd]);
          }
        }

        // Merge intervals separated by < 0.45s so music glides smoothly instead of pumping
        rawIntervals.sort((a, b) => a[0] - b[0]);
        const merged: Array<[number, number]> = [];
        for (const iv of rawIntervals) {
          const prev = merged[merged.length - 1];
          if (prev && iv[0] <= prev[1] + 0.45) {
            prev[1] = Math.max(prev[1], iv[1]);
          } else {
            merged.push([iv[0], iv[1]]);
          }
        }

        let lastScheduledTime = now;
        for (const [s, e] of merged) {
          const rampDownStart = Math.max(lastScheduledTime + 0.005, s - 0.08);
          const rampDownEnd = rampDownStart + 0.08;
          const holdEnd = Math.max(rampDownEnd + 0.04, e);
          const rampUpEnd = holdEnd + 0.2;
          duckGain.gain.setValueAtTime(1.0, rampDownStart);
          duckGain.gain.linearRampToValueAtTime(0.36, rampDownEnd);
          duckGain.gain.setValueAtTime(0.36, holdEnd);
          duckGain.gain.linearRampToValueAtTime(1.0, rampUpEnd);
          lastScheduledTime = rampUpEnd;
        }
      }

      musicSrc.connect(duckGain);
      duckGain.connect(envGain);
      envGain.connect(this.musicGain);

      const trackOffset = buf.duration > 0 ? startOffsetSec % buf.duration : 0;
      musicSrc.start(now, trackOffset);
      musicSrc.stop(now + remaining + 0.05);
      this.activeNodes.push(musicSrc, duckGain, envGain);
    }

    return { audioStartCtxTime: now };
  }

  private scheduleSfx(ctx: AudioContext, sfx: SfxType, t: number) {
    if (!this.sfxGain || sfx === 'none') return;

    const makeNoise = (
      dur: number,
      filterHz: number,
      gainPeak: number,
      type: BiquadFilterType = 'bandpass',
    ) => {
      const bufSize = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const flt = ctx.createBiquadFilter();
      flt.type = type;
      flt.frequency.setValueAtTime(filterHz, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gainPeak, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(flt);
      flt.connect(g);
      g.connect(this.sfxGain!);
      src.start(t);
      src.stop(t + dur + 0.02);
      this.activeNodes.push(src, flt, g);
    };

    switch (sfx) {
      case 'cannon_boom':
      case 'slam':
      case 'dramatic_hit': {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(sfx === 'slam' ? 140 : 110, t);
        osc.frequency.exponentialRampToValueAtTime(28, t + 0.45);
        g.gain.setValueAtTime(0.85, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.52);
        this.activeNodes.push(osc, g);
        makeNoise(0.35, 320, 0.5, 'lowpass');
        break;
      }
      case 'steam_whistle': {
        [587.3, 740].forEach((freq) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, t);
          osc.frequency.linearRampToValueAtTime(freq * 1.06, t + 0.4);
          g.gain.setValueAtTime(0.001, t);
          g.gain.linearRampToValueAtTime(0.18, t + 0.05);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
          osc.connect(g);
          g.connect(this.sfxGain!);
          osc.start(t);
          osc.stop(t + 0.55);
          this.activeNodes.push(osc, g);
        });
        makeNoise(0.45, 2200, 0.25, 'highpass');
        break;
      }
      case 'saw':
      case 'paint':
      case 'sizzle': {
        makeNoise(0.48, sfx === 'sizzle' ? 3800 : 1200, 0.3, 'bandpass');
        break;
      }
      case 'splinters': {
        for (let i = 0; i < 4; i++) {
          const dt = t + i * 0.08;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'square';
          osc.frequency.setValueAtTime(420 + i * 110, dt);
          osc.frequency.exponentialRampToValueAtTime(90, dt + 0.07);
          g.gain.setValueAtTime(0.25, dt);
          g.gain.exponentialRampToValueAtTime(0.001, dt + 0.08);
          osc.connect(g);
          g.connect(this.sfxGain);
          osc.start(dt);
          osc.stop(dt + 0.09);
          this.activeNodes.push(osc, g);
        }
        makeNoise(0.3, 1800, 0.42, 'bandpass');
        break;
      }
      case 'clickety_clack':
      case 'stopwatch_tick': {
        const count = sfx === 'stopwatch_tick' ? 5 : 4;
        for (let i = 0; i < count; i++) {
          const dt = t + i * (sfx === 'stopwatch_tick' ? 0.35 : 0.22);
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(i % 2 === 0 ? 1100 : 820, dt);
          g.gain.setValueAtTime(0.3, dt);
          g.gain.exponentialRampToValueAtTime(0.001, dt + 0.05);
          osc.connect(g);
          g.connect(this.sfxGain);
          osc.start(dt);
          osc.stop(dt + 0.06);
          this.activeNodes.push(osc, g);
        }
        break;
      }
      case 'plaque_drop':
      case 'ding': {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(sfx === 'ding' ? 1046 : 310, t);
        if (sfx === 'plaque_drop') osc.frequency.exponentialRampToValueAtTime(120, t + 0.22);
        g.gain.setValueAtTime(0.45, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.38);
        this.activeNodes.push(osc, g);
        break;
      }
      case 'whoosh':
      default: {
        makeNoise(0.24, 900, 0.26, 'bandpass');
        break;
      }
    }
  }
}
