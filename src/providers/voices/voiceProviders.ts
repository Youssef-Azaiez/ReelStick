import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { getCloudflareEnvPresence } from '../../server/cloudflareClient';
import { geminiAudioAi } from '../../server/geminiClient';
import { recordProviderUsage } from '../../server/usageTracker';
import {
  VoiceGenerationProvider,
  VoiceGenerationRequest,
  VoiceGenerationResult,
} from '../../types/media';
// Consigne de narration adaptée à la langue choisie, français ou anglais.
import { narrationStyleInstruction } from '../../engine/voiceSync';

const execFileAsync = promisify(execFile);
const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
export const CLOUDFLARE_TTS_MODEL = '@cf/deepgram/aura-2-en';

let geminiTtsCooldownUntil = 0;

export function isGeminiTtsInCooldown(): boolean {
  return Date.now() < geminiTtsCooldownUntil;
}

function parseGeminiRetryDelayMs(errMsg: string): number | null {
  const m1 = errMsg.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i);
  if (m1) return Math.ceil(Number(m1[1]) * 1000);
  const m2 = errMsg.match(/retry\s+in\s+(\d+(?:\.\d+)?)s/i);
  if (m2) return Math.ceil(Number(m2[1]) * 1000);
  return null;
}

function isGeminiHardDailyQuota(errMsg: string): boolean {
  return /PerDay|limit:\s*0|DAILY_QUOTA|billing\s+account/i.test(errMsg);
}

// Convertit tout audio fournisseur en WAV mesurable pour la synchro voix/image.
export async function convertAudioToWavBuffer(inputBuffer: Buffer): Promise<Buffer> {
  // Already valid RIFF WAV
  if (inputBuffer.length >= 44 && inputBuffer.subarray(0, 4).toString('ascii') === 'RIFF') {
    return inputBuffer;
  }
  const tmpId = `cf_tts_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const inPath = path.join(os.tmpdir(), `${tmpId}.bin`);
  const outPath = path.join(os.tmpdir(), `${tmpId}.wav`);
  try {
    fs.writeFileSync(inPath, inputBuffer);
    await execFileAsync('ffmpeg', [
      '-y',
      '-i', inPath,
      '-ar', '24000',
      '-ac', '1',
      '-c:a', 'pcm_s16le',
      outPath,
    ]);
    return fs.readFileSync(outPath);
  } finally {
    try {
      if (fs.existsSync(inPath)) fs.unlinkSync(inPath);
    } catch {}
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {}
  }
}

const VALID_GEMINI_VOICES = new Set(['Fenrir', 'Puck', 'Charon', 'Kore', 'Zephyr']);

/**
 * Server-side 16-bit PCM WAV duration & speech bounds analyzer (no browser AudioContext required).
 */
export function analyzeWavBufferServer(wavBuffer: Buffer): {
  durationSec: number;
  speechStartSec: number;
  speechEndSec: number;
  speechEnvelope: number[];
} {
  try {
    if (wavBuffer.length < 44 || wavBuffer.subarray(0, 4).toString('ascii') !== 'RIFF') {
      return { durationSec: 4.0, speechStartSec: 0.05, speechEndSec: 3.9, speechEnvelope: [] };
    }
    const channels = wavBuffer.readUInt16LE(22) || 1;
    const sampleRate = wavBuffer.readUInt32LE(24) || 24000;
    const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;

    // Locate 'data' chunk
    let offset = 12;
    let dataOffset = 44;
    let dataSize = wavBuffer.length - 44;
    while (offset + 8 <= wavBuffer.length) {
      const chunkId = wavBuffer.subarray(offset, offset + 4).toString('ascii');
      const chunkSize = wavBuffer.readUInt32LE(offset + 4);
      if (chunkId === 'data') {
        dataOffset = offset + 8;
        dataSize = Math.min(chunkSize, wavBuffer.length - dataOffset);
        break;
      }
      offset += 8 + chunkSize + (chunkSize % 2);
    }

    const bytesPerSample = Math.max(1, bitsPerSample / 8);
    const totalFrames = Math.max(1, Math.floor(dataSize / (bytesPerSample * channels)));
    const durationSec = Number((totalFrames / sampleRate).toFixed(3));

    // Compute 20Hz loudness envelope
    const binsPerSec = 20;
    const totalBins = Math.max(1, Math.ceil(durationSec * binsPerSec));
    const samplesPerBin = Math.max(1, Math.floor(sampleRate / binsPerSec));
    const rawRms: number[] = [];
    let peakRms = 0.0001;

    for (let b = 0; b < totalBins; b++) {
      const startFrame = b * samplesPerBin;
      const endFrame = Math.min(totalFrames, startFrame + samplesPerBin);
      let sumSq = 0;
      let count = 0;
      const stride = Math.max(1, Math.floor((endFrame - startFrame) / 80));
      for (let f = startFrame; f < endFrame; f += stride) {
        const pos = dataOffset + f * bytesPerSample * channels;
        if (pos + 2 > wavBuffer.length) break;
        const val = wavBuffer.readInt16LE(pos) / 32768;
        sumSq += val * val;
        count += 1;
      }
      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
      rawRms.push(rms);
      if (rms > peakRms) peakRms = rms;
    }

    const speechEnvelope = rawRms.map((v) => Number(Math.min(1, v / peakRms).toFixed(2)));
    const threshold = 0.07;
    let firstIdx = 0;
    let lastIdx = speechEnvelope.length - 1;
    for (let i = 0; i < speechEnvelope.length; i++) {
      if (speechEnvelope[i] >= threshold) {
        firstIdx = i;
        break;
      }
    }
    for (let i = speechEnvelope.length - 1; i >= 0; i--) {
      if (speechEnvelope[i] >= threshold) {
        lastIdx = i;
        break;
      }
    }

    const speechStartSec = Number(Math.max(0, firstIdx / binsPerSec).toFixed(2));
    const speechEndSec = Number(
      Math.min(durationSec, Math.max(speechStartSec + 0.3, (lastIdx + 1) / binsPerSec)).toFixed(2),
    );

    return { durationSec, speechStartSec, speechEndSec, speechEnvelope };
  } catch {
    return { durationSec: 4.0, speechStartSec: 0.05, speechEndSec: 3.9, speechEnvelope: [] };
  }
}

function wrapPcm24kMonoToWav(pcmBuffer: Buffer, sampleRate = 24000): Buffer {
  if (pcmBuffer.length >= 44 && pcmBuffer.subarray(0, 4).toString('ascii') === 'RIFF') {
    return pcmBuffer;
  }
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBuffer]);
}

let gemini38TtsCooldownUntil = 0;

export class GeminiVoiceProvider implements VoiceGenerationProvider {
  readonly id = 'gemini_tts';
  readonly name = 'Google Gemini TTS (3.8 / 2.5)';

  isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY);
  }

  private async callTtsModel(
    model: 'gemini-3.8-flash-lite-tts' | 'gemini-2.5-flash-preview-tts',
    req: VoiceGenerationRequest,
    voice: string,
  ): Promise<VoiceGenerationResult> {
    // Le style de narration suit la langue de la vidéo générée.
    const stylePrompt = narrationStyleInstruction(req.language);

    const started = Date.now();
    const maxAttempts = 3;
    let lastErr: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const cleanText = req.text.trim().slice(0, 750);
        const contents =
          model === 'gemini-3.8-flash-lite-tts'
            ? [
                {
                  role: 'user',
                  parts: [
                    {
                      text: cleanText,
                      speechMetadata: { style: stylePrompt },
                    },
                  ],
                },
              ]
            : [
                {
                  role: 'user',
                  parts: [
                    {
                      text:
                        req.language === 'fr'
                          ? `Lis ce texte en français d'une voix de narrateur cinématographique fluide et expressive : ${cleanText}`
                          : `Read this aloud in an engaging cinematic storyteller voice: ${cleanText}`,
                    },
                  ],
                },
              ];

        const response = await geminiAudioAi.models.generateContent({
          model,
          contents,
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: voice,
                },
              },
            },
          },
        });

        const inlinePart = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        const base64Audio = inlinePart?.data;
        if (!base64Audio) {
          throw new Error(`Aucune donnée audio renvoyée par ${model}.`);
        }

        const rawBuf = Buffer.from(base64Audio, 'base64');
        const wavBuf = wrapPcm24kMonoToWav(rawBuf, 24000);

        recordProviderUsage({
          jobId: req.jobId,
          provider: 'gemini',
          category: 'voice',
          model,
          latencyMs: Date.now() - started,
          success: true,
        });

        return {
          buffer: wavBuf,
          mimeType: 'audio/wav',
          provider: this.id,
          model,
        };
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const is429 = /429|RESOURCE_EXHAUSTED|quota/i.test(msg);
        const isTransient = /500|502|503|504|temporar|overloaded|unavailable|timeout/i.test(msg);

        if (is429) {
          if (isGeminiHardDailyQuota(msg)) {
            if (model === 'gemini-3.8-flash-lite-tts') {
              gemini38TtsCooldownUntil = Date.now() + 5 * 60 * 1000;
            }
            break;
          }
          if (attempt < maxAttempts) {
            const parsedDelay = parseGeminiRetryDelayMs(msg);
            const waitMs = Math.min(45_000, Math.max(10_000, (parsedDelay ?? 18_000) + 1_500));
            console.warn(
              `[GeminiTTS:${model}] Limite RPM atteinte (tentative ${attempt}/${maxAttempts}), attente ${Math.round(waitMs / 1000)}s...`,
            );
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          break;
        }

        if (isTransient && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 1_500 * attempt));
          continue;
        }
        break;
      }
    }

    const finalMsg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    recordProviderUsage({
      jobId: req.jobId,
      provider: 'gemini',
      category: 'voice',
      model,
      latencyMs: Date.now() - started,
      success: false,
      error: finalMsg,
    });
    throw lastErr instanceof Error ? lastErr : new Error(finalMsg);
  }

  async synthesize(req: VoiceGenerationRequest): Promise<VoiceGenerationResult> {
    if (!this.isConfigured()) {
      throw new Error('GEMINI_API_KEY manquante sur le serveur.');
    }
    const voice = VALID_GEMINI_VOICES.has(req.voice) ? req.voice : 'Fenrir';
    const models: ('gemini-3.8-flash-lite-tts' | 'gemini-2.5-flash-preview-tts')[] =
      Date.now() < gemini38TtsCooldownUntil
        ? ['gemini-2.5-flash-preview-tts', 'gemini-3.8-flash-lite-tts']
        : ['gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'];

    let lastErr: unknown;
    for (const model of models) {
      try {
        return await this.callTtsModel(model, req, voice);
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[GeminiTTS] ${model} indisponible, essai modèle suivant : ${msg.slice(0, 120)}`);
      }
    }

    const finalMsg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    if (/429|RESOURCE_EXHAUSTED|quota/i.test(finalMsg)) {
      geminiTtsCooldownUntil = Date.now() + 2 * 60 * 1000;
    }
    throw lastErr instanceof Error ? lastErr : new Error(finalMsg);
  }
}

/**
 * Real Cloudflare Workers AI Deepgram Aura-2 English Voice Provider (`@cf/deepgram/aura-2-en`).
 * Used automatically as an English (`en`) fallback if Gemini TTS hits its daily quota.
 * Converts output to 24kHz 16-bit PCM WAV via FFmpeg for exact waveform & subtitle alignment.
 */
export class CloudflareVoiceProvider implements VoiceGenerationProvider {
  readonly id = 'cloudflare_aura_en';
  readonly name = 'Cloudflare Workers AI · Deepgram Aura-2 (EN)';

  isConfigured(): boolean {
    const env = getCloudflareEnvPresence();
    if (!env.configured) return false;
    const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    return /^[a-f0-9]{32}$/i.test(accountId);
  }

  async synthesize(req: VoiceGenerationRequest): Promise<VoiceGenerationResult> {
    if (req.language !== 'en') {
      throw new Error(
        'Cloudflare Deepgram Aura-2 supporte uniquement l’anglais (EN) ; pour le français, utilise ElevenLabs, une voix locale (Piper/espeak) ou Gemini.',
      );
    }
    const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
    if (!accountId || !apiToken || !/^[a-f0-9]{32}$/i.test(accountId)) {
      throw new Error('Cloudflare Workers AI non configuré pour la synthèse vocale.');
    }

    const model = CLOUDFLARE_TTS_MODEL;
    const speaker =
      req.voice === 'Kore' || req.voice === 'Zephyr'
        ? 'luna'
        : req.voice === 'Puck'
          ? 'apollo'
          : 'orion';
    const url = `${CF_API_BASE}/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
    const started = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 35_000);

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: req.text.trim().slice(0, 750),
          speaker,
        }),
        signal: ctrl.signal,
      });

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();

      if (!resp.ok) {
        const rawErr = await resp.text().catch(() => `HTTP ${resp.status}`);
        const scrubbed = rawErr
          .split(apiToken).join('[CF_TOKEN_REDACTED]')
          .split(accountId).join('[CF_ACCOUNT_REDACTED]')
          .slice(0, 260);
        throw new Error(`Cloudflare Deepgram Aura-2 (${resp.status}) : ${scrubbed}`);
      }

      let rawAudio: Buffer;
      if (contentType.includes('application/json')) {
        const json = (await resp.json()) as {
          result?: { audio?: string };
          audio?: string;
        };
        const b64 = json?.result?.audio || json?.audio;
        if (!b64 || typeof b64 !== 'string') {
          throw new Error('Réponse JSON Cloudflare Aura-2 sans champ audio.');
        }
        rawAudio = Buffer.from(b64, 'base64');
      } else {
        rawAudio = Buffer.from(await resp.arrayBuffer());
      }

      if (rawAudio.length < 128) {
        throw new Error('Données audio vides renvoyées par Cloudflare Aura-2.');
      }

      const wavBuffer = await convertAudioToWavBuffer(rawAudio);

      recordProviderUsage({
        jobId: req.jobId,
        provider: 'cloudflare',
        category: 'voice',
        model,
        latencyMs: Date.now() - started,
        success: true,
        estimatedNeurons: 5,
      });

      return {
        buffer: wavBuffer,
        mimeType: 'audio/wav',
        provider: this.id,
        model,
      };
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err))
        .split(apiToken).join('[CF_TOKEN_REDACTED]')
        .split(accountId).join('[CF_ACCOUNT_REDACTED]');
      recordProviderUsage({
        jobId: req.jobId,
        provider: 'cloudflare',
        category: 'voice',
        model,
        latencyMs: Date.now() - started,
        success: false,
        error: msg,
      });
      throw new Error(msg);
    } finally {
      clearTimeout(timer);
    }
  }
}

export class ElevenLabsVoiceProvider implements VoiceGenerationProvider {
  readonly id = 'elevenlabs_tts';
  readonly name = 'ElevenLabs TTS';

  // Configuré seulement si Djo a mis sa clé côté serveur, jamais affichée.
  isConfigured(): boolean {
    return Boolean(process.env.ELEVENLABS_API_KEY?.trim());
  }

  // Synthétise une narration d'histoire : voix par langue configurable,
  // stabilité moyenne et expressivité présente sans caricature.
  async synthesize(req: VoiceGenerationRequest): Promise<VoiceGenerationResult> {
    const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('ELEVENLABS_API_KEY non configurée sur le serveur.');
    }
    // Voix par langue d'abord, voix commune ensuite, défaut multilingue enfin.
    const voiceId =
      (req.language === 'fr'
        ? process.env.ELEVENLABS_VOICE_ID_FR
        : process.env.ELEVENLABS_VOICE_ID_EN) ||
      process.env.ELEVENLABS_VOICE_ID ||
      '21m00Tcm4TlvDq8ikWAM';
    const modelId = process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2';
    // Attente bornée : un fournisseur lent laisse vite la place au secours.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const resp = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
        {
          method: 'POST',
          headers: {
            'xi-api-key': apiKey,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({
            text: req.text.trim().slice(0, 750),
            model_id: modelId,
            // Réglages de narration d'histoires : débit vivant, voix stable,
            // expressivité présente mais jamais caricaturale.
            voice_settings: {
              stability: 0.45,
              similarity_boost: 0.75,
              style: 0.35,
              use_speaker_boost: true,
            },
          }),
          signal: ctrl.signal,
        },
      );
      if (!resp.ok) {
        // Statut seul dans l'erreur : aucune clé, aucun détail sensible.
        throw new Error(`Erreur ElevenLabs (${resp.status}).`);
      }
      // Conversion en WAV : la durée réelle pilote la scène et les sous-titres.
      const wav = await convertAudioToWavBuffer(Buffer.from(await resp.arrayBuffer()));
      return {
        buffer: wav,
        mimeType: 'audio/wav',
        provider: this.id,
        model: modelId,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
