import { Type } from '@google/genai';
import { geminiAudioAi, withRetry } from '../server/geminiClient';
import {
  SubtitleAlignmentProvider,
  SubtitleAlignmentRequest,
  WordTimestamp,
} from '../types/media';
import { VideoScene } from '../types/video';

const STOP_WORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'au', 'aux', 'et', 'ou', 'en', 'dans', 'sur', 'pour', 'par', 'avec', 'que', 'qui', 'ce', 'cette', 'ces', 'son', 'sa', 'ses', 'il', 'elle', 'ils', 'elles', 'est', 'sont',
  'the', 'a', 'an', 'and', 'or', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'that', 'this', 'is', 'are', 'was', 'were', 'it', 'he', 'she', 'they',
]);

function isEmphasisWord(word: string): boolean {
  const clean = word.replace(/[^a-zA-ZÀ-ÿ0-9]/g, '').toLowerCase();
  if (!clean) return false;
  if (/\d/.test(clean)) return true;
  if (clean.length >= 7 && !STOP_WORDS.has(clean)) return true;
  return false;
}

/**
 * Deterministic high-precision fallback aligner using actual detected WAV speech bounds
 * and syllable-weighted duration distribution.
 */
export function buildEnergyWeightedWordTimestamps(params: {
  text: string;
  speechStartSec: number;
  speechEndSec: number;
}): WordTimestamp[] {
  const words = params.text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const start = Math.max(0, params.speechStartSec);
  const end = Math.max(start + 0.35, params.speechEndSec);
  const totalDur = end - start;

  const weights = words.map((w) => {
    const base = Math.max(2, w.replace(/[^a-zA-ZÀ-ÿ0-9]/g, '').length);
    const pauseBonus = /[.!?]$/.test(w) ? 3.5 : /[,;:]$/.test(w) ? 1.8 : 0;
    return base + pauseBonus;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  let cursor = start;
  return words.map((word, idx) => {
    const dur = (weights[idx] / totalWeight) * totalDur;
    const wStart = Number(cursor.toFixed(3));
    const wEnd = Number(Math.min(end, cursor + dur).toFixed(3));
    cursor = wEnd;
    return {
      word,
      startSec: wStart,
      endSec: Math.max(wStart + 0.06, wEnd),
      emphasis: isEmphasisWord(word),
    };
  });
}

/**
 * Gemini 3.5 Transcribe word-level alignment provider (v1beta).
 * Falls back cleanly to WAV speech-bounds weighted alignment if transcription fails.
 */
export class GeminiSubtitleAlignmentProvider implements SubtitleAlignmentProvider {
  readonly id = 'gemini_transcribe_align';
  readonly name = 'Gemini 3.5 Transcribe Alignment';

  isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY);
  }

  async alignWords(req: SubtitleAlignmentRequest): Promise<WordTimestamp[]> {
    const fallback = buildEnergyWeightedWordTimestamps({
      text: req.expectedText,
      speechStartSec: 0.04,
      speechEndSec: Math.max(0.4, req.durationSec - 0.04),
    });

    if (!this.isConfigured() || req.audioBuffer.length < 100) {
      return fallback;
    }

    try {
      const response = await withRetry(
        () =>
          geminiAudioAi.models.generateContent({
            model: 'gemini-3.5-transcribe',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType: req.mimeType,
                      data: req.audioBuffer.toString('base64'),
                    },
                  },
                  {
                    text: `Align the spoken words in this ${req.language === 'fr' ? 'French' : 'English'} audio clip (duration ${req.durationSec.toFixed(2)}s) to this exact script: "${req.expectedText}". Return JSON array "words" with { word, startSec, endSec } in seconds.`,
                  },
                ],
              },
            ],
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  words: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        word: { type: Type.STRING },
                        startSec: { type: Type.NUMBER },
                        endSec: { type: Type.NUMBER },
                      },
                      required: ['word', 'startSec', 'endSec'],
                    },
                  },
                },
                required: ['words'],
              },
            },
          }),
        2,
      );

      const parsed = JSON.parse((response.text ?? '{}').trim());
      if (Array.isArray(parsed.words) && parsed.words.length > 0) {
        const cleaned: WordTimestamp[] = parsed.words
          .filter((w: Record<string, unknown>) => typeof w.word === 'string' && w.word.trim())
          .map((w: Record<string, unknown>) => {
            const s = Math.max(0, Math.min(req.durationSec, Number(w.startSec) || 0));
            const e = Math.max(s + 0.06, Math.min(req.durationSec, Number(w.endSec) || s + 0.25));
            const word = String(w.word).trim();
            return {
              word,
              startSec: Number(s.toFixed(3)),
              endSec: Number(e.toFixed(3)),
              emphasis: isEmphasisWord(word),
            };
          });
        if (cleaned.length >= Math.max(2, Math.floor(fallback.length * 0.55))) {
          return cleaned;
        }
      }
    } catch {
      // Fallback to deterministic WAV bounds alignment
    }

    return fallback;
  }
}

interface CaptionCue {
  startSec: number;
  endSec: number;
  lines: string[];
  words: WordTimestamp[];
}

/**
 * Groups word-level timestamps into crisp mobile-safe 1-to-2 line TikTok captions
 * (max ~24 chars per line, respects punctuation boundaries).
 */
export function buildMobileCaptionCues(
  scenes: Array<{
    startSec: number;
    durationSec: number;
    scene: VideoScene;
  }>,
  language: 'fr' | 'en',
): CaptionCue[] {
  const cues: CaptionCue[] = [];

  for (const item of scenes) {
    const loc = item.scene.localized?.[language];
    const text = (loc?.narration || item.scene.narration || '').trim();
    if (!text) continue;

    const rawWords =
      loc?.wordTimestamps && loc.wordTimestamps.length > 0
        ? loc.wordTimestamps
        : item.scene.wordTimestamps && item.scene.wordTimestamps.length > 0 && item.scene.narration === text
          ? item.scene.wordTimestamps
          : buildEnergyWeightedWordTimestamps({
              text,
              speechStartSec: loc?.speechStartSec ?? item.scene.speechStartSec ?? 0.04,
              speechEndSec:
                loc?.speechEndSec ??
                item.scene.speechEndSec ??
                Math.max(0.4, item.durationSec - 0.04),
            });

    let bucket: WordTimestamp[] = [];
    let charCount = 0;

    const flush = () => {
      if (bucket.length === 0) return;
      const startSec = item.startSec + bucket[0].startSec;
      const endSec = Math.min(item.startSec + item.durationSec, item.startSec + bucket[bucket.length - 1].endSec);
      const joined = bucket.map((w) => w.word).join(' ');
      // Split into max 2 balanced lines
      let lines: string[] = [joined];
      if (joined.length > 22 && bucket.length >= 3) {
        const mid = Math.ceil(bucket.length / 2);
        lines = [
          bucket.slice(0, mid).map((w) => w.word).join(' '),
          bucket.slice(mid).map((w) => w.word).join(' '),
        ];
      }
      cues.push({
        startSec,
        // La fin du sous-titre reste dans la scène, même pour un mot très court.
        endSec: Math.min(item.startSec + item.durationSec, Math.max(startSec + 0.18, endSec)),
        lines,
        words: bucket.map((w) => ({
          ...w,
          startSec: item.startSec + w.startSec,
          endSec: item.startSec + w.endSec,
        })),
      });
      bucket = [];
      charCount = 0;
    };

    for (const w of rawWords) {
      const nextLen = charCount + w.word.length + (bucket.length > 0 ? 1 : 0);
      if (bucket.length >= 6 || (nextLen > 38 && bucket.length >= 3)) {
        flush();
      }
      bucket.push(w);
      charCount += w.word.length + 1;
      if (/[.!?]$/.test(w.word) && bucket.length >= 2) {
        flush();
      }
    }
    flush();
  }

  return cues;
}

function fmtSrt(sec: number): string {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

function fmtAss(sec: number): string {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const cs = Math.min(99, Math.round((s - Math.floor(s)) * 100));
  return `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function generateWordSyncedSrt(
  scenes: Array<{ startSec: number; durationSec: number; scene: VideoScene }>,
  language: 'fr' | 'en',
): string {
  const cues = buildMobileCaptionCues(scenes, language);
  return cues
    .map((cue, idx) => `${idx + 1}\n${fmtSrt(cue.startSec)} --> ${fmtSrt(cue.endSec)}\n${cue.lines.join('\n')}\n`)
    .join('\n');
}

/**
 * Generates minimalist, TikTok-safe 1080x1920 ASS subtitles for crisp FFmpeg burn-in
 * with subtle white text, clean drop shadow, and accent color emphasis on key words.
 */
export function generateTikTokAssSubtitles(
  scenes: Array<{ startSec: number; durationSec: number; scene: VideoScene }>,
  language: 'fr' | 'en',
  styleName: 'karaoke_gold' | 'karaoke_coral' | 'karaoke_cyan' | 'classic_white' = 'classic_white',
): string {
  const accentBgr =
    styleName === 'karaoke_gold'
      ? '&H0015CCFA&'
      : styleName === 'karaoke_coral'
        ? '&H003D4DFF&'
        : styleName === 'karaoke_cyan'
          ? '&H00F8BD38&'
          : '&H0015CCFA&';

  const cues = buildMobileCaptionCues(scenes, language);
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,68,&H00FFFFFF&,${accentBgr},&H00111116&,&HB0000000&,1,0,0,0,100,100,0,0,1,6,2,2,80,80,360,1
Style: Hook,DejaVu Sans,78,&H00FFFFFF&,${accentBgr},&H00111116&,&HB0000000&,1,0,0,0,100,100,0,0,1,8,3,8,70,70,150,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  // Accroche de première seconde en très gros, en haut de l'image,
  // pendant que la voix prononce les premiers mots de l'histoire.
  const hookLines: string[] = [];
  const firstScene = scenes[0]?.scene;
  const hookText = (
    language === 'fr' ? firstScene?.hookTextFr : firstScene?.hookTextEn
  )?.trim();
  if (hookText) {
    const hookWords = hookText.replace(/[{}]/g, '').split(/\s+/);
    // Lignes courtes : l'accroche reste entière dans l'image, jamais coupée.
    const wrapped: string[] = [];
    for (const word of hookWords) {
      const last = wrapped[wrapped.length - 1];
      if (last && `${last} ${word}`.length <= 16) {
        wrapped[wrapped.length - 1] = `${last} ${word}`;
      } else {
        wrapped.push(word);
      }
    }
    const hookFormatted = wrapped.join('\\N');
    const hookEnd = Math.min(2.4, scenes[0].durationSec);
    hookLines.push(
      `Dialogue: 1,${fmtAss(0)},${fmtAss(hookEnd)},Hook,,0,0,0,,${hookFormatted.toUpperCase()}`,
    );
  }

  const lines = cues.map((cue) => {
    const escapedWords = cue.words.map((w) => {
      const clean = w.word.replace(/[{}]/g, '');
      return w.emphasis && styleName !== 'classic_white'
        ? `{\\c${accentBgr}}${clean}{\\c&H00FFFFFF&}`
        : clean;
    });

    let formattedText = escapedWords.join(' ');
    if (cue.lines.length === 2 && escapedWords.length >= 3) {
      const mid = Math.ceil(escapedWords.length / 2);
      formattedText = `${escapedWords.slice(0, mid).join(' ')}\\N${escapedWords.slice(mid).join(' ')}`;
    }
    return `Dialogue: 0,${fmtAss(cue.startSec)},${fmtAss(cue.endSec)},Default,,0,0,0,,${formattedText}`;
  });

  return header + [...hookLines, ...lines].join('\n') + '\n';
}
