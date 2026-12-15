import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  exportProjectToServerMp4,
  selectScenesForExport,
} from './src/engine/ffmpegExportEngine';
import {
  cancelGenerationJob,
  regenerateSingleSceneImage,
  regenerateSingleSceneVideo,
  resumeGenerationJob,
  startGenerationJob,
} from './src/engine/jobOrchestrator';
import { generateWordSyncedSrt } from './src/engine/subtitleEngine';
import {
  buildGenerationEstimate,
  getProviderStatuses,
  getVoiceProviderChain,
} from './src/engine/videoGenerationEngine';
import {
  deleteServerProject,
  getAssetFilePath,
  getMediaAsset,
  listGenerationJobs,
  listMediaAssets,
  listServerProjects,
  loadGenerationJob,
  loadServerProject,
  saveServerProject,
  subscribeToJobUpdates,
} from './src/providers/storage/diskStorage';
import {
  ConcurrencyGate,
  createRateLimiter,
  isSafeExternalMediaUrl,
} from './src/server/security';
import {
  getLastGroqDiagnostic,
  isGroqConfigured,
  runGroqMinimalDiagnostic,
} from './src/server/groqClient';
import {
  getCloudflareEnvPresence,
  getLastCloudflareDiagnostic,
  getLastCloudflarePreviewImage,
  runCloudflareWorkersAiDiagnostic,
} from './src/server/cloudflareClient';
import { routeStructuredTextJson } from './src/server/textProviderRouter';
// Mode sans Gemini : secours locaux et décors procéduraux instantanés.
import {
  buildLocalDualStoryboardRaw,
  buildLocalIdea,
  buildLocalPublicationPack,
  buildProceduralSceneSvg,
  extractVisualKeywords,
} from './src/engine/localMode';
import { normalizeCacheKey } from './src/engine/performance';
// Calibrage rétention partagé par les endpoints storyboard et idée.
import { planRetention, speechRateForProvider } from './src/engine/retention';
import { missingVoiceMessage } from './src/providers/voices/localVoiceProvider';
import { FREE_MUSIC_ALLOWLIST, loadMusicBufferForExport } from './src/server/musicLoader';
import { getGlobalUsageSummary } from './src/server/usageTracker';
import { GenerationStepKey } from './src/types/jobs';
import { CostMode, VisualStyle } from './src/types/story';
import { VideoProject } from './src/types/video';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const heavyApiLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });
const groqDiagLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 10 });
const cloudflareDiagLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 6 });
const exportConcurrencyGate = new ConcurrencyGate(2);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const retryable = /429|500|502|503|504|temporar|overloaded|unavailable/i.test(msg);
      if (!retryable || attempt === maxAttempts) break;
      await new Promise((r) => setTimeout(r, 700 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastErr;
}

function extractApiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403/i.test(msg)) {
    return {
      status: 403,
      message: 'Un fournisseur a refusé la requête (clé invalide ou accès refusé). Vérifie tes clés dans le fichier .env, ou utilise le mode local sans clé.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return {
      status: 429,
      message: 'Limite de requêtes du fournisseur atteinte. Réessaie dans quelques secondes, ou bascule en mode local.',
    };
  }
  return { status: 500, message: msg || 'Erreur serveur lors de la génération IA.' };
}

function sanitizeSvg(raw: string): string | null {
  const start = raw.indexOf('<svg');
  const end = raw.lastIndexOf('</svg>');
  if (start === -1 || end === -1 || end <= start) return null;
  let svg = raw.slice(start, end + 6);
  // Strip unsafe tags and inline event handlers
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
  if (!/xmlns=/.test(svg)) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox=/.test(svg)) {
    svg = svg.replace('<svg', '<svg viewBox="0 0 720 1280"');
  }
  return svg;
}

const VALID_VOICES = new Set(['Fenrir', 'Puck', 'Charon', 'Kore', 'Zephyr']);

const DUAL_STORYBOARD_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    titleFr: { type: Type.STRING, description: 'Punchy French video title (max 50 chars).' },
    titleEn: { type: Type.STRING, description: 'Punchy English video title (max 50 chars).' },
    captionFr: { type: Type.STRING, description: 'Viral French TikTok hook caption (1-2 engaging sentences + emoji).' },
    captionEn: { type: Type.STRING, description: 'Viral English TikTok hook caption (1-2 engaging sentences + emoji).' },
    hashtagsFr: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '8 to 10 trending French TikTok hashtags without # (mix of viral + topic tags).',
    },
    hashtagsEn: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '8 to 10 trending English TikTok hashtags without # (mix of viral + topic tags).',
    },
    musicStyle: {
      type: Type.STRING,
      description: 'One of: adventure, quirky_tension, pirate_march, dramatic_pulse',
    },
    cliffhangerFr: {
      type: Type.STRING,
      description: 'For series format: ABONNE-TOI POUR LA PARTIE 2. Empty string for full60.',
    },
    cliffhangerEn: {
      type: Type.STRING,
      description: 'For series format: FOLLOW FOR PART 2. Empty string for full60.',
    },
    scenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          beatLabelFr: { type: Type.STRING, description: 'Short 2-4 word French beat label.' },
          beatLabelEn: { type: Type.STRING, description: 'Short 2-4 word English beat label.' },
          narrationFr: {
            type: Type.STRING,
            description: 'Punchy French spoken line for this 3-4.5s shot (10 to 18 words). No stage directions.',
          },
          narrationEn: {
            type: Type.STRING,
            description: 'Punchy natural English spoken line matching narrationFr (10 to 18 words). No stage directions.',
          },
          visualPrompt: {
            type: Type.STRING,
            description:
              'Rich, concrete English visual scene description of the BACKGROUND ENVIRONMENT ONLY tailored 100% to this shot text (location, architecture, objects, lighting, colors — NO stickmen, NO people, NO text).',
          },
          visualKeywords: {
            type: Type.STRING,
            description: '2 to 4 simple English nouns for photo lookup matching this shot (e.g. "medieval stone castle", "submarine underwater", "ancient egypt pyramid").',
          },
          ambientParticles: {
            type: Type.STRING,
            description: 'One of: none, dust, embers, rain, bubbles, sparks, snow, sunbeams',
          },
          durationSec: {
            type: Type.NUMBER,
            description: 'Estimated speaking duration in seconds between 3.0 and 5.2.',
          },
          environment: {
            type: Type.STRING,
            description:
              'Closest fallback procedural env: canyon_railroad, prison_cell, prison_hall, pirate_deck, furnace_fort, cannon_interior, city_station, lab_workshop, desert_horizon, dark_dramatic',
          },
          envVariant: {
            type: Type.STRING,
            description: 'One of: default, pink_half, pink_full, hot_glow, summer_heat, cliffhanger',
          },
          camera: {
            type: Type.STRING,
            description: 'One of: zoom_in, zoom_out, pan_left, pan_right, whip_in, shake, dolly_push, static_punch',
          },
          effect: {
            type: Type.STRING,
            description:
              'One of: none, purple_steam, sweat_drop, red_aura_cracks, splinters, cannon_blast, paint_stroke, falling_plaque, speed_lines, thermometer_rise, confetti_gold, train_pass',
          },
          sfx: {
            type: Type.STRING,
            description:
              'One of: none, saw, paint, steam_whistle, clickety_clack, cannon_boom, splinters, stopwatch_tick, slam, plaque_drop, whoosh, sizzle, ding, dramatic_hit',
          },
          partBreakAfter: {
            type: Type.BOOLEAN,
            description:
              'Set true ONLY on the cliffhanger scene immediately before a new 1-minute episode begins (around 60s, 120s, 180s). False on all other scenes and on the very last scene.',
          },
          prop: {
            type: Type.OBJECT,
            properties: {
              type: {
                type: Type.STRING,
                description:
                  'One of: none, banner, newspaper, wall_note, falling_plaque, swatch, calendar_thermo, stopwatch, anthro_prop, sign_board',
              },
              primaryTextFr: { type: Type.STRING, description: 'Short French diegetic text (max 26 chars). Empty if none.' },
              primaryTextEn: { type: Type.STRING, description: 'Short English diegetic text (max 26 chars). Empty if none.' },
              secondaryTextFr: { type: Type.STRING, description: 'Optional French subtitle/hidden gag text.' },
              secondaryTextEn: { type: Type.STRING, description: 'Optional English subtitle/hidden gag text.' },
              accentColor: { type: Type.STRING, description: 'Optional hex color e.g. #FF5CA8 or #EAB308.' },
            },
            required: ['type', 'primaryTextFr', 'primaryTextEn'],
          },
          characters: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING, description: 'Role name e.g. Engineer, Boss, Knight' },
                costume: {
                  type: Type.STRING,
                  description:
                    'One of: engineer, tycoon, guard, scientist, inmate, pirate_red, pirate_blue, navy, civilian, worker, knight, astronaut, doctor, royal',
                },
                hat: {
                  type: Type.STRING,
                  description:
                    'One of: none, rail_cap, bowler, top_hat, police_cap, bandana_red, bandana_blue, tricorn, hard_hat, crown, knight_helm, astro_helmet',
                },
                pose: {
                  type: Type.STRING,
                  description:
                    'One of: idle_talk, sawing, painting, walking, flexing, shoveling, arm_wrestle, pointing, holding_newspaper, holding_stopwatch, panicking, smug_tea, drinking_mug, holding_torch, holding_sword, holding_flask, holding_money',
                },
                expression: {
                  type: Type.STRING,
                  description:
                    'One of: smug, angry, furious_purple, happy, shocked, worried, evil_grin, determined, sweating, deadpan',
                },
                x: { type: Type.NUMBER, description: 'Horizontal position 0.2 to 0.8' },
                y: { type: Type.NUMBER, description: 'Vertical ground position 0.64 to 0.84' },
                scale: { type: Type.NUMBER, description: 'Scale 0.75 to 1.35' },
                facing: { type: Type.STRING, description: 'left or right' },
              },
              required: ['label', 'costume', 'hat', 'pose', 'expression', 'x', 'y', 'scale', 'facing'],
            },
          },
        },
        required: [
          'beatLabelFr',
          'beatLabelEn',
          'narrationFr',
          'narrationEn',
          'visualPrompt',
          'visualKeywords',
          'ambientParticles',
          'durationSec',
          'environment',
          'camera',
          'effect',
          'sfx',
          'prop',
          'characters',
        ],
      },
    },
  },
  required: [
    'titleFr',
    'titleEn',
    'captionFr',
    'captionEn',
    'hashtagsFr',
    'hashtagsEn',
    'musicStyle',
    'cliffhangerFr',
    'cliffhangerEn',
    'scenes',
  ],
};

const app = express();
app.use(express.json({ limit: '12mb' }));

// 1. Generate a viral story text from a theme or blank prompt
app.post('/api/generate-idea', async (req, res) => {
  try {
    const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim().slice(0, 300) : '';
    const language = req.body?.language === 'en' ? 'en' : 'fr';
    const format = req.body?.format === 'full60' ? 'full60' : 'series';
    // La durée demandée par l'écran Créer pilote l'idée, format rétention compris.
    const targetMinutes = Math.max(
      0.5,
      Math.min(4, Number(req.body?.targetMinutes) || 68 / 60),
    );
    const langLabel = language === 'fr' ? 'FRENCH' : 'ENGLISH';
    const ideaPlan = planRetention({
      targetSec: targetMinutes * 60,
      rateFr: speechRateForProvider(getVoiceProviderChain('fr')[0]?.id, 'fr'),
      rateEn: speechRateForProvider(getVoiceProviderChain('en')[0]?.id, 'en'),
    });
    const targetWords = language === 'fr' ? ideaPlan.wordsFr : ideaPlan.wordsEn;
    const formatRule =
      format === 'series'
        ? `Write a full, rich ${targetMinutes}-minute viral multi-part story (~${targetWords} words total), naturally structured into ${targetMinutes} distinct ~1-minute episodes (Part 1, Part 2${targetMinutes >= 3 ? ', Part 3' : ''}${targetMinutes >= 4 ? ', Part 4' : ''}). End every minute mark on an intense cliffhanger before the final minute delivers the mind-blowing true reveal and payoff.`
        : `Write a complete retention story of about ${Math.round(targetMinutes * 60)} seconds (~${targetWords} words): 6-9 word strange hook first, an open question, a revelation every 7-10 seconds, escalation, payoff, and a final line looping back to the exact hook words.`;

    const prompt = `Invent an unforgettable, true-feeling historical, scientific, engineering, survival, or psychology micro-story in the exact viral TikTok storytelling style of @alexi.yt1.
Language: ${langLabel}.
Format: ${formatRule}
${topic ? `Requested subject / angle: "${topic}"` : 'Choose a surprising, ultra-visual historical engineering, science experiment, naval/pirate, medieval, space, or psychological mystery.'}

Rules:
- Open IMMEDIATELY with a paradoxical or bizarre concrete action (NO "Today we're talking about", NO intro).
- Include 2-3 crisp concrete numbers (measurements, years, durations, weights).
- Include at least 1 sarcastic or funny visual contrast moment.
- Return pure JSON with "title" and "story".`;

    const routed = await routeStructuredTextJson<Record<string, unknown>>({
      task: 'narrative_idea',
      groqTier: 'quality',
      groqMaxTokens: 1600,
      groqTemperature: 0.7,
      groqSystemPrompt:
        'You are a viral short-form narrative writer. Return ONLY a single valid JSON object with keys "title" (string) and "story" (string).',
      groqUserPrompt: prompt,
      validate: (c): c is Record<string, unknown> =>
        Boolean(c && typeof c === 'object' && typeof (c as Record<string, unknown>).story === 'string' && ((c as Record<string, unknown>).story as string).trim().length > 40),
      geminiFallback: async () => {
        const response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  story: { type: Type.STRING },
                },
                required: ['title', 'story'],
              },
            },
          }),
        );
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      },
      // Sans aucune clé, une idée locale structurée est proposée.
      localFallback: () => buildLocalIdea(topic, language) as unknown as Record<string, unknown>,
    });

    const parsed = routed.data;
    return res.json({
      title: String(parsed.title || 'Histoire virale'),
      story: String(parsed.story || ''),
      provider: routed.provider,
      model: routed.model,
    });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// 2. Convert any story text into a DUAL-LANGUAGE (FR + EN) 2.5D stickman TikTok storyboard with custom thematic visual prompts & trending hashtags
app.post('/api/generate-storyboard', async (req, res) => {
  try {
    const story = typeof req.body?.story === 'string' ? req.body.story.trim() : '';
    const primaryLanguage = req.body?.language === 'en' ? 'en' : 'fr';
    const format = req.body?.format === 'full60' ? 'full60' : 'series';
    const targetMinutes =
      format === 'full60'
        ? 1
        : Math.max(2, Math.min(4, Number(req.body?.targetMinutes) || 2));

    if (!story || story.length < 10) {
      return res.status(400).json({ error: 'Veuillez saisir un texte ou générer une histoire (minimum 10 caractères).' });
    }
    const totalTargetSec = Math.round(targetMinutes * 60);
    const retentionPlan = planRetention({
      targetSec: totalTargetSec,
      rateFr: speechRateForProvider(getVoiceProviderChain('fr')[0]?.id, 'fr'),
      rateEn: speechRateForProvider(getVoiceProviderChain('en')[0]?.id, 'en'),
    });
    const sceneTarget = `exactly about ${retentionPlan.sceneCount} fast-cut scenes for ~${totalTargetSec} seconds total, about ${retentionPlan.wordsFr} French words and ${retentionPlan.wordsEn} English words in total, calibrated to the voice engine so the final MP4 lands in the announced range`;

    const endingRule =
      format === 'series'
        ? `CRITICAL MULTI-PART SERIES FORMAT (${targetMinutes} MINUTES = ${targetMinutes} PARTS OF ~1 MINUTE EACH):
- Structure into ${targetMinutes} distinct ~60-second acts (~14 scenes per minute).
- Mark "partBreakAfter": true ONLY on the ${targetMinutes - 1} cliffhanger cut scene(s) around 60s${targetMinutes >= 3 ? ', 120s' : ''}${targetMinutes >= 4 ? ', 180s' : ''}. Set "partBreakAfter": false on the very last scene.
- Set cliffhangerFr to "ABONNE-TOI POUR LA PARTIE 2" and cliffhangerEn to "FOLLOW FOR PART 2".`
        : `CRITICAL RETENTION FORMAT (~${totalTargetSec} seconds total): scene 1 opens with a 6-9 word hook ("hookTextFr"/"hookTextEn"), scene 2 asks an open question, a revelation lands every 7-10 seconds, then escalation, false calm, climax, payoff, and the final scene repeats the exact hook words to loop. Tag each scene "retentionRole". Set partBreakAfter: false on every scene and cliffhangerFr/cliffhangerEn to "".`;

    const systemInstruction = `You are the lead director and scriptwriter for viral 9:16 2.5D Stickman TikTok micro-documentaries (exact style of @alexi.yt1).
Your job is to produce BOTH a native FRENCH version AND a native ENGLISH version simultaneously for the exact same visual storyboard!

RULES:
1. BILINGUAL PARITY: Every single scene MUST have punchy, natural, idiomatic French ("narrationFr", "beatLabelFr", "prop.primaryTextFr") AND punchy, natural, idiomatic English ("narrationEn", "beatLabelEn", "prop.primaryTextEn") calibrated to the word budget in the target length rule.
2. TRENDING TIKTOK PACK: Generate scroll-stopping viral TikTok captions ("captionFr", "captionEn") and 8–10 genuinely trending TikTok hashtags ("hashtagsFr", "hashtagsEn") tailored to the story's niche + viral discovery tags (e.g. pourtoi, storytime, stickman, incroyable, culturegenerale in FR; fyp, viral, storytime, stickman, didyouknow, historyfacts in EN).
3. ULTRA-THEMATIC VISUALS PER SCENE: For EVERY scene, write a vivid, specific "visualPrompt" describing the exact environment/objects mentioned in that scene's text (e.g. if the text talks about a submarine, medieval drawbridge, Egyptian tomb, Roman arena, gold vault, rocket launchpad, or lab microscope — describe THAT exact place in rich 3D cel-shaded cartoon detail, NO characters, NO text!) AND clean 2–4 word English "visualKeywords" for free photo lookup, plus fitting "ambientParticles" (dust, embers, rain, bubbles, sparks, snow, sunbeams, none).
4. MATCHING COSTUMES & PROPS: Match character costumes/hats/poses closely to the story (e.g. knight + knight_helm + holding_sword, astronaut + astro_helmet, royal + crown, doctor + holding_flask, pirate, engineer, scientist, tycoon + holding_money).
5. ZERO DEAD AIR & COMIC EXAGGERATION: Hook at 0s, concrete numbers, comic effects (purple_steam, sweat_drop, red_aura_cracks, splinters, falling_plaque, speed_lines), and at least ${targetMinutes * 3} scenes with diegetic props.
6. ${endingRule}
7. Target length: ${sceneTarget}.`;

    // Groq d'abord, Gemini seulement si clé présente, sinon storyboard local.
    const routedStoryboard = await routeStructuredTextJson<Record<string, unknown>>({
      task: 'storyboard',
      groqTier: 'quality',
      groqMaxTokens: 3800,
      groqTemperature: 0.35,
      groqSystemPrompt:
        systemInstruction +
        ' Return ONLY a single valid JSON object with keys: titleFr, titleEn, captionFr, captionEn, hashtagsFr, hashtagsEn, musicStyle, cliffhangerFr, cliffhangerEn, scenes (array of {beatLabelFr, beatLabelEn, narrationFr, narrationEn, visualPrompt, visualKeywords, ambientParticles, durationSec, environment, envVariant, camera, effect, sfx, partBreakAfter, prop:{type,primaryTextFr,primaryTextEn}, characters:[{label,costume,hat,pose,expression,x,y,scale,facing}]}).',
      groqUserPrompt: `Transform this story into a complete DUAL-LANGUAGE (FR + EN) animated stickman TikTok storyboard:\n\n${story.slice(0, 4500)}`,
      validate: (c): c is Record<string, unknown> =>
        Boolean(
          c &&
            typeof c === 'object' &&
            Array.isArray((c as Record<string, unknown>).scenes) &&
            ((c as Record<string, unknown>).scenes as unknown[]).length >= 3,
        ),
      geminiFallback: async () => {
        const response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: `Transform this story into a complete DUAL-LANGUAGE (FR + EN) animated stickman TikTok storyboard with custom thematic visuals:\n\n${story.slice(0, 4500)}`,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: DUAL_STORYBOARD_SCHEMA,
            },
          }),
        );
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      },
      localFallback: () =>
        buildLocalDualStoryboardRaw({ story, targetMinutes, format }),
    });

    const parsed = routedStoryboard.data as Record<string, any>;
    const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
    if (rawScenes.length === 0) {
      return res.status(502).json({ error: 'Le modèle a renvoyé un storyboard vide. Réessayez.' });
    }

    const validEnvs = new Set([
      'canyon_railroad', 'prison_cell', 'prison_hall', 'pirate_deck', 'furnace_fort',
      'cannon_interior', 'city_station', 'lab_workshop', 'desert_horizon', 'dark_dramatic',
    ]);
    const validParticles = new Set(['none', 'dust', 'embers', 'rain', 'bubbles', 'sparks', 'snow', 'sunbeams']);
    const validCameras = new Set(['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'whip_in', 'shake', 'dolly_push', 'static_punch']);
    const validEffects = new Set([
      'none', 'purple_steam', 'sweat_drop', 'red_aura_cracks', 'splinters', 'cannon_blast',
      'paint_stroke', 'falling_plaque', 'speed_lines', 'thermometer_rise', 'confetti_gold', 'train_pass',
    ]);
    const validSfx = new Set([
      'none', 'saw', 'paint', 'steam_whistle', 'clickety_clack', 'cannon_boom', 'splinters',
      'stopwatch_tick', 'slam', 'plaque_drop', 'whoosh', 'sizzle', 'ding', 'dramatic_hit',
    ]);
    const validProps = new Set([
      'none', 'banner', 'newspaper', 'wall_note', 'falling_plaque', 'swatch',
      'calendar_thermo', 'stopwatch', 'anthro_prop', 'sign_board',
    ]);
    const validCostumes = new Set([
      'engineer', 'tycoon', 'guard', 'scientist', 'inmate', 'pirate_red', 'pirate_blue',
      'navy', 'civilian', 'worker', 'knight', 'astronaut', 'doctor', 'royal',
    ]);
    const validHats = new Set([
      'none', 'rail_cap', 'bowler', 'top_hat', 'police_cap', 'bandana_red', 'bandana_blue',
      'tricorn', 'hard_hat', 'crown', 'knight_helm', 'astro_helmet',
    ]);
    const validPoses = new Set([
      'idle_talk', 'sawing', 'painting', 'walking', 'flexing', 'shoveling', 'arm_wrestle',
      'pointing', 'holding_newspaper', 'holding_stopwatch', 'panicking', 'smug_tea', 'drinking_mug',
      'holding_torch', 'holding_sword', 'holding_flask', 'holding_money',
    ]);
    const validExpressions = new Set([
      'smug', 'angry', 'furious_purple', 'happy', 'shocked', 'worried', 'evil_grin',
      'determined', 'sweating', 'deadpan',
    ]);

    const scenes = rawScenes.map((s: Record<string, any>, idx: number) => {
      const narrationFr = String(s.narrationFr || '').trim();
      const narrationEn = String(s.narrationEn || '').trim();
      const activeNarration = primaryLanguage === 'en' ? narrationEn || narrationFr : narrationFr || narrationEn;
      const wordCount = activeNarration.split(/\s+/).filter(Boolean).length;
      const fallbackDur = Math.max(2.6, Math.min(5.5, Number((wordCount / 2.75).toFixed(2))));
      const dur = typeof s.durationSec === 'number' && s.durationSec >= 2.2 && s.durationSec <= 6.5
        ? Number(s.durationSec.toFixed(2))
        : fallbackDur;

      const chars = Array.isArray(s.characters)
        ? s.characters.slice(0, 3).map((c: Record<string, any>, ci: number) => ({
            id: `c_${idx}_${ci}`,
            label: String(c.label || `Perso ${ci + 1}`),
            costume: validCostumes.has(c.costume) ? c.costume : 'civilian',
            hat: validHats.has(c.hat) ? c.hat : 'none',
            pose: validPoses.has(c.pose) ? c.pose : 'idle_talk',
            expression: validExpressions.has(c.expression) ? c.expression : 'determined',
            x: typeof c.x === 'number' ? Math.max(0.18, Math.min(0.82, c.x)) : 0.5,
            y: typeof c.y === 'number' ? Math.max(0.62, Math.min(0.86, c.y)) : 0.78,
            scale: typeof c.scale === 'number' ? Math.max(0.7, Math.min(1.4, c.scale)) : 1.0,
            facing: c.facing === 'left' ? 'left' : 'right',
          }))
        : [];

      const propObj = s.prop && typeof s.prop === 'object' ? s.prop : {};
      const propPrimaryFr = String(propObj.primaryTextFr || '').slice(0, 42);
      const propPrimaryEn = String(propObj.primaryTextEn || '').slice(0, 42);
      const propSecondaryFr = propObj.secondaryTextFr ? String(propObj.secondaryTextFr).slice(0, 42) : undefined;
      const propSecondaryEn = propObj.secondaryTextEn ? String(propObj.secondaryTextEn).slice(0, 42) : undefined;

      const beatLabelFr = String(s.beatLabelFr || `Plan ${idx + 1}`);
      const beatLabelEn = String(s.beatLabelEn || `Shot ${idx + 1}`);

      return {
        id: `scene_${idx + 1}_${Date.now()}`,
        beatLabel: primaryLanguage === 'en' ? beatLabelEn : beatLabelFr,
        narration: activeNarration,
        durationSec: dur,
        environment: validEnvs.has(s.environment) ? s.environment : 'dark_dramatic',
        envVariant: ['default', 'pink_half', 'pink_full', 'hot_glow', 'summer_heat', 'cliffhanger'].includes(s.envVariant)
          ? s.envVariant
          : 'default',
        camera: validCameras.has(s.camera) ? s.camera : 'zoom_in',
        effect: validEffects.has(s.effect) ? s.effect : 'none',
        sfx: validSfx.has(s.sfx) ? s.sfx : 'whoosh',
        visualPrompt: String(s.visualPrompt || '').slice(0, 320),
        visualKeywords: String(s.visualKeywords || '').slice(0, 80),
        ambientParticles: validParticles.has(s.ambientParticles) ? s.ambientParticles : 'dust',
        partBreakAfter: Boolean(s.partBreakAfter) && idx < rawScenes.length - 1,
        prop: {
          type: validProps.has(propObj.type) ? propObj.type : 'none',
          primaryText: primaryLanguage === 'en' ? propPrimaryEn : propPrimaryFr,
          secondaryText: primaryLanguage === 'en' ? propSecondaryEn : propSecondaryFr,
          accentColor: typeof propObj.accentColor === 'string' ? propObj.accentColor : undefined,
        },
        characters: chars,
        localized: {
          fr: {
            beatLabel: beatLabelFr,
            narration: narrationFr,
            propPrimaryText: propPrimaryFr,
            propSecondaryText: propSecondaryFr,
          },
          en: {
            beatLabel: beatLabelEn,
            narration: narrationEn,
            propPrimaryText: propPrimaryEn,
            propSecondaryText: propSecondaryEn,
          },
        },
      };
    });

    const musicStyle = ['adventure', 'quirky_tension', 'pirate_march', 'dramatic_pulse'].includes(parsed.musicStyle)
      ? parsed.musicStyle
      : 'adventure';

    const cleanTags = (arr: unknown, fallback: string[]) =>
      Array.isArray(arr) && arr.length > 0
        ? arr.slice(0, 12).map((h: unknown) => String(h).replace(/^#+/, '').replace(/\s+/g, ''))
        : fallback;

    const localizedMeta = {
      fr: {
        title: String(parsed.titleFr || 'Vidéo StickReel'),
        caption: String(parsed.captionFr || ''),
        hashtags: cleanTags(parsed.hashtagsFr, ['pourtoi', 'storytime', 'stickman', 'animation', 'histoire', 'incroyable', 'viral', 'culturegenerale']),
        cliffhangerText: format === 'series' ? String(parsed.cliffhangerFr || 'ABONNE-TOI POUR LA PARTIE 2') : '',
      },
      en: {
        title: String(parsed.titleEn || 'StickReel Video'),
        caption: String(parsed.captionEn || ''),
        hashtags: cleanTags(parsed.hashtagsEn, ['fyp', 'viral', 'storytime', 'stickman', 'stickmananimation', 'didyouknow', 'historyfacts', 'part2']),
        cliffhangerText: format === 'series' ? String(parsed.cliffhangerEn || 'FOLLOW FOR PART 2') : '',
      },
    };

    const activeMeta = localizedMeta[primaryLanguage];

    return res.json({
      title: activeMeta.title,
      caption: activeMeta.caption,
      hashtags: activeMeta.hashtags,
      musicStyle,
      targetMinutes,
      cliffhangerText: activeMeta.cliffhangerText,
      localizedMeta,
      scenes,
    });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// 3. Free AI 2.5D Cel-Shaded Thematic Vector Scene Generator (powered by free-tier gemini-4-hydrogen)
const svgArtCache = new Map<string, string>();

app.post('/api/generate-scene-art', async (req, res) => {
  try {
    const visualPrompt = typeof req.body?.visualPrompt === 'string' ? req.body.visualPrompt.trim().slice(0, 320) : '';
    const narration = typeof req.body?.narration === 'string' ? req.body.narration.trim().slice(0, 220) : '';

    if (!visualPrompt && !narration) {
      return res.status(400).json({ error: 'Description visuelle requise.' });
    }

    // Cache par prompt normalisé : accents et casse ne doublent pas les décors.
    const promptKey = normalizeCacheKey(`${visualPrompt} ${narration}`);
    const cached = svgArtCache.get(promptKey);
    if (cached) {
      return res.json({ svgDataUrl: cached, cached: true });
    }

    // Sans Gemini, décor procédural local immédiat, zéro attente réseau.
    let svg: string | null = null;
    if (!process.env.GEMINI_API_KEY?.trim()) {
      svg = buildProceduralSceneSvg({
        prompt: visualPrompt || narration,
        narration,
        includeStickman: false,
      });
    } else {
      const svgPrompt = `Create a cinema-grade, ultra-rich 2.5D stylized cartoon BACKGROUND illustration as pure valid SVG (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 1280" width="720" height="1280">).

SCENE TO ILLUSTRATE:
${visualPrompt || narration}

PRO STUDIO ART DIRECTION (Kurzgesagt × Pixar 3D Toon × @alexi.yt1 aesthetic):
- Full-bleed vertical 720x1280 composition with unmistakable 4-layer cinematic depth:
  1. SKY & VOLUMETRIC ATMOSPHERE: Rich multi-stop <linearGradient> sky + glowing <radialGradient> sun/moon/lamp + soft diagonal translucent light beams (opacity="0.12" to "0.22").
  2. FAR BACKGROUND (atmospheric perspective): Softer lower-contrast distant mountains, skyline, walls, or horizon silhouettes without heavy strokes.
  3. MIDGROUND HERO ARCHITECTURE & PROPS: 25 to 45 crisp layered shapes depicting the EXACT thematic landmarks, vehicles, machinery, rooms, or objects described in the scene — use dual-tone cel-shading (base shape + lit highlight face + shadow polygon) and clean dark cartoon outlines (stroke="#15151C" stroke-width="3.5" stroke-linejoin="round").
  4. FOREGROUND & GROUND STAGE: Clean perspective ground/floor plane in y=830..1280 with cast shadows and subtle foreground silhouette framing at left/right edges so animated 2D stickman characters stand naturally on stage.
- STRICTLY NO TEXT, NO LETTERS, NO NUMBERS, NO STICKMEN, NO HUMANS in the SVG (background environment & thematic objects only!).
- Output ONLY raw <svg>...</svg> markup, zero markdown fences, zero commentary.`;
      try {
        const response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: svgPrompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
        );
        svg = sanitizeSvg(response.text ?? '');
      } catch {
        svg = null;
      }
      // Gemini en échec : décor local plutôt qu'erreur bloquante.
      if (!svg) {
        svg = buildProceduralSceneSvg({
          prompt: visualPrompt || narration,
          narration,
          includeStickman: false,
        });
      }
    }

    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    if (svgArtCache.size > 120) {
      const firstKey = svgArtCache.keys().next().value;
      if (firstKey) svgArtCache.delete(firstKey);
    }
    svgArtCache.set(promptKey, dataUrl);
    return res.json({ svgDataUrl: dataUrl, provider: process.env.GEMINI_API_KEY ? 'gemini_or_local' : 'procedural_local' });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// 4. Free High-Resolution Openverse + Wikimedia Commons Thematic Photo-Toon Backdrop Proxy (100% Free, Zero CORS taint!)
const photoCache = new Map<string, { buf: Buffer; mime: string }>();

app.get('/api/scene-photo', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (!q) return res.status(400).json({ error: 'Paramètre q manquant.' });

    const cacheKey = q.toLowerCase();
    const cached = photoCache.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', cached.mime);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.send(cached.buf);
    }

    const candidates: string[] = [];

    // Primary free HD API: Openverse Creative Commons Image Search (prefer full-res HD images >= 900px)
    try {
      const ovResp = await fetch(
        `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=8&license_type=commercial`,
        { headers: { 'User-Agent': 'StickReelStudio/1.0' } },
      );
      if (ovResp.ok) {
        const ovData = (await ovResp.json()) as {
          results?: Array<{ thumbnail?: string; url?: string; width?: number; height?: number }>;
        };
        const results = ovData.results || [];
        // Prefer crisp high-resolution originals first, then clean thumbnails
        const hdFirst = [...results].sort((a, b) => (b.width || 0) - (a.width || 0));
        for (const r of hdFirst) {
          if (r.url && /\.(jpe?g|png|webp)(\?|$)/i.test(r.url) && (r.width || 0) >= 800 && (r.width || 0) <= 4500) {
            candidates.push(r.url);
          }
          if (r.thumbnail) candidates.push(r.thumbnail);
        }
      }
    } catch {
      // Fall through to Wikimedia Commons HD
    }

    // Secondary free HD API: Wikimedia Commons 1440px High-Res Thumbnails
    if (candidates.length === 0) {
      try {
        const wmResp = await fetch(
          `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(q)}&gsrlimit=6&prop=imageinfo&iiprop=url|size&iiurlwidth=1440&format=json`,
          { headers: { 'User-Agent': 'StickReelStudio/1.0' } },
        );
        if (wmResp.ok) {
          const wmData = (await wmResp.json()) as {
            query?: { pages?: Record<string, { imageinfo?: Array<{ thumburl?: string; url?: string }> }> };
          };
          const pages = Object.values(wmData.query?.pages || {});
          for (const p of pages) {
            const info = p.imageinfo?.[0];
            const u = info?.thumburl || info?.url;
            if (u && /\.(jpe?g|png|webp)(\?|$)/i.test(u)) {
              candidates.push(u);
            }
          }
        }
      } catch {
        // Handled below
      }
    }

    if (candidates.length === 0) {
      return res.status(404).json({ error: 'Aucune image libre de droits trouvée pour ce thème.' });
    }

    // Try up to 3 candidate URLs strictly validated against the SSRF allowlist
    let buf: Buffer | null = null;
    let mime = 'image/jpeg';
    for (const url of candidates.slice(0, 5)) {
      if (!isSafeExternalMediaUrl(url)) continue;
      try {
        const imgResp = await fetch(url, { headers: { 'User-Agent': 'StickReelStudio/1.0' } });
        if (!imgResp.ok) continue;
        const ct = imgResp.headers.get('content-type') || '';
        if (!ct.startsWith('image/')) continue;
        const arr = Buffer.from(await imgResp.arrayBuffer());
        if (arr.length < 4096 || arr.length > 15 * 1024 * 1024) continue;
        buf = arr;
        mime = ct;
        break;
      } catch {
        continue;
      }
    }

    if (!buf) {
      return res.status(502).json({ error: 'Impossible de télécharger une image HD pour ce thème.' });
    }

    if (photoCache.size > 80) {
      const firstKey = photoCache.keys().next().value;
      if (firstKey) photoCache.delete(firstKey);
    }
    photoCache.set(cacheKey, { buf, mime });

    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(buf);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur proxy photo thématique.';
    return res.status(502).json({ error: msg });
  }
});

// 5. Translate an existing project into the second language (FR <-> EN) + trending hashtags
app.post('/api/translate-project', async (req, res) => {
  try {
    const targetLanguage = req.body?.targetLanguage === 'en' ? 'en' : 'fr';
    const title = String(req.body?.title || '').slice(0, 120);
    const format = req.body?.format === 'full60' ? 'full60' : 'series';
    const scenesInput = Array.isArray(req.body?.scenes) ? req.body.scenes : [];

    if (scenesInput.length === 0) {
      return res.status(400).json({ error: 'Aucun plan à traduire.' });
    }

    const targetLabel = targetLanguage === 'en' ? 'ENGLISH' : 'FRENCH';
    const compactInput = scenesInput.map((s: Record<string, any>) => ({
      id: String(s.id),
      beatLabel: String(s.beatLabel || ''),
      narration: String(s.narration || ''),
      propPrimaryText: String(s.prop?.primaryText || ''),
      propSecondaryText: String(s.prop?.secondaryText || ''),
    }));

    const translatePrompt = `Adapt this viral TikTok narrative video into natural, punchy ${targetLabel} (keep identical scene IDs, energetic TikTok tone, plus a viral ${targetLabel} caption and 8-10 thematic ${targetLabel} TikTok hashtags without #).
Title: "${title}"
Format: ${format}
Scenes JSON:
${JSON.stringify(compactInput)}`;

    const routed = await routeStructuredTextJson<Record<string, unknown>>({
      task: 'translation',
      groqTier: 'fast',
      groqMaxTokens: 3200,
      groqTemperature: 0.35,
      groqSystemPrompt:
        'You are an idiomatic FR/EN film script translator. Return ONLY a single valid JSON object with keys: title (string), caption (string), hashtags (string[]), cliffhangerText (string), scenes (array of {id, beatLabel, narration, propPrimaryText, propSecondaryText, visualPrompt, visualKeywords}). Preserve exact scene IDs.',
      groqUserPrompt: translatePrompt,
      validate: (c): c is Record<string, unknown> =>
        Boolean(c && typeof c === 'object' && Array.isArray((c as Record<string, unknown>).scenes) && ((c as Record<string, unknown>).scenes as unknown[]).length === compactInput.length),
      geminiFallback: async () => {
        const response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: translatePrompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  caption: { type: Type.STRING },
                  hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
                  cliffhangerText: { type: Type.STRING },
                  scenes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING },
                        beatLabel: { type: Type.STRING },
                        narration: { type: Type.STRING },
                        propPrimaryText: { type: Type.STRING },
                        propSecondaryText: { type: Type.STRING },
                        visualPrompt: { type: Type.STRING },
                        visualKeywords: { type: Type.STRING },
                      },
                      required: ['id', 'beatLabel', 'narration', 'propPrimaryText'],
                    },
                  },
                },
                required: ['title', 'caption', 'hashtags', 'cliffhangerText', 'scenes'],
              },
            },
          }),
        );
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      },
      // Sans clé texte, on conserve les scènes et on le signale clairement :
      // aucune fausse traduction n'est présentée comme réelle.
      localFallback: () => {
        const pack = buildLocalPublicationPack({
          titleFr: title,
          titleEn: title,
          synopsis: compactInput.map((scene: { narration: string }) => scene.narration).join(' '),
        });
        const local = pack[targetLanguage];
        return {
          title,
          caption: String(local.description || ''),
          hashtags: local.thematicHashtags,
          cliffhangerText:
            targetLanguage === 'en' ? 'FOLLOW FOR PART 2' : 'ABONNE-TOI POUR LA PARTIE 2',
          scenes: compactInput.map((scene: Record<string, string>) => ({
            ...scene,
            visualPrompt: '',
            visualKeywords: extractVisualKeywords(scene.narration).join(' '),
          })),
          translationNotice:
            'Mode local sans clé : textes conservés tels quels. Ajoute GROQ_API_KEY dans .env pour une vraie traduction FR/EN.',
        } as Record<string, unknown>;
      },
    });

    const parsed = routed.data;
    return res.json({
      title: String(parsed.title || title),
      caption: String(parsed.caption || ''),
      hashtags: Array.isArray(parsed.hashtags)
        ? parsed.hashtags.map((h: unknown) => String(h).replace(/^#+/, '').replace(/\s+/g, ''))
        : [],
      cliffhangerText:
        format === 'series'
          ? String(parsed.cliffhangerText || (targetLanguage === 'en' ? 'FOLLOW FOR PART 2' : 'ABONNE-TOI POUR LA PARTIE 2'))
          : '',
      scenes: Array.isArray(parsed.scenes) ? parsed.scenes : [],
      translationNotice: typeof parsed.translationNotice === 'string' ? parsed.translationNotice : undefined,
      provider: routed.provider,
      model: routed.model,
    });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// 6. Generate fresh viral TikTok caption & trending hashtags for FR & EN
app.post('/api/generate-trends', async (req, res) => {
  try {
    const title = String(req.body?.title || '').slice(0, 120);
    const story = String(req.body?.story || '').slice(0, 1200);
    const language = req.body?.language === 'en' ? 'en' : 'fr';
    const partLabel = String(req.body?.partLabel || '').slice(0, 40);


    const langLabel = language === 'en' ? 'ENGLISH' : 'FRENCH';
    const trendsPrompt = `Generate a high-retention viral TikTok post description and 10 thematic discovery TikTok hashtags (without #) in ${langLabel} for this narrative video.
Title: ${title}
Part: ${partLabel || 'Full'}
Story summary: ${story}

Make the caption short, curiosity-provoking, and debate-triggering for TikTok comments. Mix broad discovery hashtags with hyper-relevant topic hashtags.`;

    const routed = await routeStructuredTextJson<Record<string, unknown>>({
      task: 'tiktok_pack',
      groqTier: 'fast',
      groqMaxTokens: 600,
      groqTemperature: 0.6,
      groqSystemPrompt:
        'You are a TikTok copywriter. Return ONLY a single valid JSON object with keys: caption (string) and hashtags (array of 8-10 strings without #).',
      groqUserPrompt: trendsPrompt,
      validate: (c): c is Record<string, unknown> =>
        Boolean(c && typeof c === 'object' && typeof (c as Record<string, unknown>).caption === 'string' && Array.isArray((c as Record<string, unknown>).hashtags)),
      geminiFallback: async () => {
        const response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: trendsPrompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  caption: { type: Type.STRING },
                  hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['caption', 'hashtags'],
              },
            },
          }),
        );
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      },
      // Sans clé, description et hashtags thématiques construits localement.
      localFallback: () => {
        const pack = buildLocalPublicationPack({
          titleFr: title,
          titleEn: title,
          synopsis: story || title,
        });
        const local = pack[language];
        return {
          caption: String(local.description || ''),
          hashtags: local.thematicHashtags,
        } as Record<string, unknown>;
      },
    });

    const parsed = routed.data;
    const thematicHashtags = Array.isArray(parsed.hashtags)
      ? parsed.hashtags.slice(0, 12).map((h: unknown) => String(h).replace(/^#+/, '').replace(/\s+/g, ''))
      : [];
    return res.json({
      caption: String(parsed.caption || ''),
      hashtags: thematicHashtags,
      thematicHashtags,
      verifiedTrendingHashtags: [],
      trendDataSource: 'thematic_suggestions_only',
      provider: routed.provider,
      model: routed.model,
      trendNotice:
        language === 'en'
          ? 'AI thematic hashtag suggestions (no live TikTok Creative Center API connected — verify live trends before posting).'
          : 'Suggestions thématiques IA (aucune API TikTok Creative Center temps réel connectée — vérifiez les tendances en direct avant publication).',
    });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// 6b. Generate 3 high-retention 0-3s viral opening hooks (FR + EN) for Scene 1 A/B testing
app.post('/api/generate-hooks', async (req, res) => {
  try {
    const title = String(req.body?.title || '').slice(0, 120);
    const story = String(req.body?.story || '').slice(0, 1800);
    const currentHook = String(req.body?.currentHook || '').slice(0, 220);

    if (!story && !currentHook) {
      return res.status(400).json({ error: 'Histoire requise pour générer des accroches.' });
    }

    const validCameras = new Set(['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'whip_in', 'shake', 'dolly_push', 'static_punch']);
    const validEffects = new Set([
      'none', 'purple_steam', 'sweat_drop', 'red_aura_cracks', 'splinters', 'cannon_blast',
      'paint_stroke', 'falling_plaque', 'speed_lines', 'thermometer_rise', 'confetti_gold', 'train_pass',
    ]);

    const hooksPrompt = `Create 3 distinct, scroll-stopping 0-to-3-second TikTok opening hooks for this story in BOTH natural French and natural English.
Title: ${title}
Current opening line: ${currentHook}
Story context: ${story}

Make the 3 hooks use 3 different viral angles:
1. "Paradoxe choc" (absurd contradiction in the first 5 words)
2. "Chiffre fou" (concrete surprising number/date/measurement)
3. "Mystère immédiat" (open loop curiosity gap)

Each spoken line MUST be 9 to 15 words (3 seconds spoken max), zero filler ("Today we'll see..." is banned), punchy and visual.`;

    const routed = await routeStructuredTextJson<Record<string, unknown>>({
      task: 'viral_hooks',
      groqTier: 'fast',
      groqMaxTokens: 1100,
      groqTemperature: 0.65,
      groqSystemPrompt:
        'You are a viral TikTok hook writer. Return ONLY a single valid JSON object with key "hooks" containing an array of 3 objects, each with: angle, narrationFr, narrationEn, beatLabelFr, beatLabelEn, camera (one of zoom_in|zoom_out|pan_left|pan_right|whip_in|shake|dolly_push|static_punch), effect (one of none|speed_lines|red_aura_cracks|confetti_gold|sweat_drop), reason (short French sentence).',
      groqUserPrompt: hooksPrompt,
      validate: (c): c is Record<string, unknown> =>
        Boolean(c && typeof c === 'object' && Array.isArray((c as Record<string, unknown>).hooks) && ((c as Record<string, unknown>).hooks as unknown[]).length >= 2),
      geminiFallback: async () => {
        const response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: hooksPrompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  hooks: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        angle: { type: Type.STRING },
                        narrationFr: { type: Type.STRING },
                        narrationEn: { type: Type.STRING },
                        beatLabelFr: { type: Type.STRING },
                        beatLabelEn: { type: Type.STRING },
                        camera: { type: Type.STRING },
                        effect: { type: Type.STRING },
                        reason: { type: Type.STRING, description: 'Short 1-sentence French explanation of why this hook stops scrolling.' },
                      },
                      required: ['angle', 'narrationFr', 'narrationEn', 'beatLabelFr', 'beatLabelEn', 'camera', 'effect', 'reason'],
                    },
                  },
                },
                required: ['hooks'],
              },
            },
          }),
        );
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      },
      // Sans clé, trois accroches gabarits FR/EN prêtes à tester.
      localFallback: () =>
        ({
          hooks: [
            {
              angle: 'Paradoxe choc',
              narrationFr: 'Personne ne croyait à ce plan complètement fou.',
              narrationEn: 'Nobody believed in this completely crazy plan.',
              beatLabelFr: 'Accroche choc',
              beatLabelEn: 'Opening Hook',
              camera: 'whip_in',
              effect: 'speed_lines',
              reason: 'Contradiction immédiate qui bloque le scroll.',
            },
            {
              angle: 'Chiffre fou',
              narrationFr: 'En trois secondes, tout a basculé pour toujours.',
              narrationEn: 'In three seconds, everything changed forever.',
              beatLabelFr: 'Chiffre fou',
              beatLabelEn: 'Crazy Number',
              camera: 'zoom_in',
              effect: 'red_aura_cracks',
              reason: 'Chiffre concret et tension immédiate.',
            },
            {
              angle: 'Mystère immédiat',
              narrationFr: 'Ce qu’il découvre ensuite dépasse tout.',
              narrationEn: 'What he discovers next beats everything.',
              beatLabelFr: 'Mystère',
              beatLabelEn: 'Mystery',
              camera: 'dolly_push',
              effect: 'sweat_drop',
              reason: 'Boucle ouverte qui force à rester.',
            },
          ],
        }) as Record<string, unknown>,
    });

    const parsed = routed.data;
    const rawHooks = Array.isArray(parsed.hooks) ? parsed.hooks : [];
    const hooks = rawHooks.slice(0, 3).map((h: Record<string, any>, idx: number) => ({
      id: `hook_${idx + 1}_${Date.now()}`,
      angle: String(h.angle || `Accroche ${idx + 1}`).slice(0, 40),
      narrationFr: String(h.narrationFr || '').trim(),
      narrationEn: String(h.narrationEn || '').trim(),
      beatLabelFr: String(h.beatLabelFr || 'Accroche choc').slice(0, 32),
      beatLabelEn: String(h.beatLabelEn || 'Opening Hook').slice(0, 32),
      camera: validCameras.has(h.camera) ? h.camera : 'whip_in',
      effect: validEffects.has(h.effect) ? h.effect : 'speed_lines',
      reason: String(h.reason || '').slice(0, 140),
    }));

    return res.json({ hooks, provider: routed.provider, model: routed.model });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// 7. Generate expressive TikTok storyteller Voiceover (Gemini 3.8 TTS -> automatic fallback Cloudflare MeloTTS)
app.post('/api/tts', async (req, res) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const voice = VALID_VOICES.has(req.body?.voice) ? req.body.voice : 'Fenrir';
    const language = req.body?.language === 'en' ? 'en' : 'fr';

    if (!text) {
      return res.status(400).json({ error: 'Texte de narration vide.' });
    }

    const chain = getVoiceProviderChain(language);
    if (chain.length === 0) {
      return res.status(400).json({ error: missingVoiceMessage(language) });
    }

    let lastErr: unknown;
    for (const provider of chain) {
      try {
        const out = await provider.synthesize({
          text: text.slice(0, 600),
          language,
          voice,
        });
        return res.json({
          audioBase64: out.buffer.toString('base64'),
          mimeType: out.mimeType,
          provider: out.provider,
          model: out.model,
        });
      } catch (err) {
        lastErr = err;
      }
    }

    const { status, message } = extractApiError(lastErr);
    return res.status(status).json({ error: message });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// 8. Royalty-Free Music Bank proxy (uses shared timeout-safe allowlisted musicLoader)
app.get('/api/music/:trackId', async (req, res) => {
  try {
    const trackId = String(req.params.trackId || '').trim();
    if (!FREE_MUSIC_ALLOWLIST[trackId]) {
      return res.status(404).json({ error: 'Piste musicale introuvable dans la banque gratuite.' });
    }
    const audioBuffer = await loadMusicBufferForExport(trackId);
    if (!audioBuffer) {
      return res.status(502).json({ error: 'Impossible de charger la piste audio gratuite.' });
    }
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', String(audioBuffer.length));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(audioBuffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur chargement musique gratuite.';
    return res.status(502).json({ error: msg });
  }
});

// ============================================================================
// REELSTICK V2 — PROVIDERS, JOBS, PERSISTENT PROJECTS, MEDIA & FFMPEG MP4 API
// ============================================================================

const VALID_VISUAL_STYLES = new Set<VisualStyle>([
  'cinematic_realism',
  '3d_animation',
  'illustrated',
  'stickman_2_5d',
]);
const VALID_COST_MODES = new Set<CostMode>(['economy', 'smart', 'cinematic']);

// V2.1 Provider status, transparent usage summary, Groq & Cloudflare diagnostics
app.get('/api/providers/status', (_req, res) => {
  return res.json({ providers: getProviderStatuses() });
});

app.get('/api/usage/summary', (_req, res) => {
  return res.json({ usage: getGlobalUsageSummary() });
});

app.get('/api/providers/groq/diagnostic', (_req, res) => {
  return res.json({
    configured: isGroqConfigured(),
    diagnostic: getLastGroqDiagnostic(),
  });
});

app.post('/api/providers/groq/test', groqDiagLimiter, async (_req, res) => {
  try {
    const diagnostic = await runGroqMinimalDiagnostic();
    return res.status(diagnostic.ok ? 200 : diagnostic.configured ? 502 : 200).json({ diagnostic });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur diagnostic Groq.';
    return res.status(500).json({ error: msg });
  }
});

app.get('/api/providers/cloudflare/diagnostic', (_req, res) => {
  return res.json({
    env: getCloudflareEnvPresence(),
    diagnostic: getLastCloudflareDiagnostic(),
  });
});

app.post('/api/providers/cloudflare/test', cloudflareDiagLimiter, async (_req, res) => {
  try {
    const diagnostic = await runCloudflareWorkersAiDiagnostic();
    return res
      .status(diagnostic.ok ? 200 : diagnostic.accountIdPresent && diagnostic.apiTokenPresent ? 502 : 200)
      .json({ diagnostic });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur diagnostic Cloudflare Workers AI.';
    return res.status(500).json({ error: msg });
  }
});

app.get('/api/providers/cloudflare/test-preview', (_req, res) => {
  const img = getLastCloudflarePreviewImage();
  if (!img) {
    return res.status(404).json({ error: 'Aucune image de test Cloudflare en mémoire.' });
  }
  res.setHeader('Content-Type', img.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  return res.send(img.buffer);
});

app.post('/api/estimate', (req, res) => {
  const targetMinutes = Math.max(0.5, Math.min(20, Number(req.body?.targetMinutes) || 1));
  const visualStyle: VisualStyle = VALID_VISUAL_STYLES.has(req.body?.visualStyle)
    ? req.body.visualStyle
    : 'cinematic_realism';
  const costMode: CostMode = VALID_COST_MODES.has(req.body?.costMode)
    ? req.body.costMode
    : 'smart';
  const languages: ('fr' | 'en')[] = Array.isArray(req.body?.languages)
    ? req.body.languages.filter((l: unknown) => l === 'fr' || l === 'en')
    : ['fr', 'en'];

  return res.json({
    estimate: buildGenerationEstimate({
      targetMinutes,
      visualStyle,
      costMode,
      languages: languages.length > 0 ? languages : ['fr', 'en'],
    }),
  });
});

// V2.2 Async 12-Step GenerationJob Orchestrator endpoints
app.post('/api/jobs', heavyApiLimiter, (req, res) => {
  try {
    const synopsis = typeof req.body?.synopsis === 'string' ? req.body.synopsis.trim() : '';
    if (synopsis.length < 15) {
      return res.status(400).json({ error: 'Veuillez saisir un synopsis d’au moins 15 caractères.' });
    }
    const targetMinutes = Math.max(0.5, Math.min(20, Number(req.body?.targetMinutes) || 1));
    const visualStyle: VisualStyle = VALID_VISUAL_STYLES.has(req.body?.visualStyle)
      ? req.body.visualStyle
      : 'cinematic_realism';
    const costMode: CostMode = VALID_COST_MODES.has(req.body?.costMode)
      ? req.body.costMode
      : 'smart';
    const languages: ('fr' | 'en')[] = Array.isArray(req.body?.languages)
      ? req.body.languages.filter((l: unknown) => l === 'fr' || l === 'en')
      : ['fr', 'en'];
    const primaryLanguage = req.body?.primaryLanguage === 'en' ? 'en' : 'fr';
    const format = req.body?.format === 'series' && targetMinutes > 1.25 ? 'series' : 'full60';
    const voice = VALID_VOICES.has(req.body?.voice) ? req.body.voice : 'Fenrir';
    const musicTrackId = typeof req.body?.musicTrackId === 'string' ? req.body.musicTrackId : 'hidden_agenda';
    const includeSubtitles = req.body?.includeSubtitles !== false;
    const requestedLanguages = languages.length > 0 ? languages : ['fr' as const];

    // Contrôle voix immédiat, avant tout travail : si aucune voix n'est
    // disponible pour une langue demandée, on le dit tout de suite,
    // en français clair, au lieu d'échouer après plusieurs minutes.
    for (const lang of requestedLanguages) {
      if (getVoiceProviderChain(lang).length === 0) {
        return res.status(400).json({ error: missingVoiceMessage(lang) });
      }
    }

    const { job, project } = startGenerationJob({
      synopsis,
      targetMinutes,
      visualStyle,
      costMode,
      languages: requestedLanguages,
      primaryLanguage,
      format,
      voice,
      musicTrackId,
      includeSubtitles,
    });

    return res.status(202).json({ job, project });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

app.get('/api/jobs', (_req, res) => {
  return res.json({ jobs: listGenerationJobs().slice(0, 30) });
});

app.get('/api/jobs/:jobId', (req, res) => {
  const job = loadGenerationJob(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Job introuvable.' });
  const project = loadServerProject(job.projectId);
  return res.json({ job, project });
});

app.get('/api/jobs/:jobId/stream', (req, res) => {
  const initialJob = loadGenerationJob(req.params.jobId);
  if (!initialJob) return res.status(404).json({ error: 'Job introuvable.' });

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let closed = false;
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };

  const pushSnapshot = (job: typeof initialJob) => {
    if (closed || res.writableEnded) return;
    const project = loadServerProject(job.projectId);
    res.write(`event: update\ndata: ${JSON.stringify({ job, project })}\n\n`);
    if (job.status !== 'running' && job.status !== 'queued') {
      cleanup();
      res.end();
    }
  };

  pushSnapshot(initialJob);
  if (closed) return;

  unsubscribe = subscribeToJobUpdates(initialJob.jobId, (updatedJob) => {
    pushSnapshot(updatedJob);
  });

  heartbeat = setInterval(() => {
    if (closed || res.writableEnded) {
      cleanup();
      return;
    }
    res.write(': ping\n\n');
  }, 15_000);

  req.on('close', cleanup);
});

app.post('/api/jobs/:jobId/cancel', (req, res) => {
  const job = cancelGenerationJob(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Job introuvable.' });
  return res.json({ job });
});

app.post('/api/jobs/:jobId/resume', (req, res) => {
  const job = resumeGenerationJob(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Job introuvable.' });
  return res.json({ job });
});

app.post('/api/jobs/:jobId/retry-step', (req, res) => {
  const stepKey = typeof req.body?.stepKey === 'string' ? (req.body.stepKey as GenerationStepKey) : undefined;
  const job = resumeGenerationJob(req.params.jobId, stepKey);
  if (!job) return res.status(404).json({ error: 'Job introuvable.' });
  return res.json({ job });
});

// V2.3 Server-Persisted Projects CRUD
app.get('/api/projects', (_req, res) => {
  const projects = listServerProjects();
  return res.json({ projects });
});

app.get('/api/projects/:projectId', (req, res) => {
  const project = loadServerProject(req.params.projectId);
  if (!project) return res.status(404).json({ error: 'Projet introuvable.' });
  return res.json({ project });
});

app.put('/api/projects/:projectId', (req, res) => {
  const body = req.body as Partial<VideoProject>;
  if (!body || !Array.isArray(body.scenes)) {
    return res.status(400).json({ error: 'Structure de projet invalide.' });
  }
  const saved = saveServerProject({
    ...(body as VideoProject),
    id: req.params.projectId,
  });
  return res.json({ project: saved });
});

app.post('/api/projects/:projectId/duplicate', (req, res) => {
  const orig = loadServerProject(req.params.projectId);
  if (!orig) return res.status(404).json({ error: 'Projet introuvable.' });
  const now = Date.now();
  const copy: VideoProject = {
    ...JSON.parse(JSON.stringify(orig)),
    id: `proj_${now}_${crypto.randomBytes(3).toString('hex')}`,
    title: `${orig.title} (Copie)`,
    createdAt: now,
    updatedAt: now,
  };
  const saved = saveServerProject(copy);
  return res.status(201).json({ project: saved });
});

app.delete('/api/projects/:projectId', (req, res) => {
  const ok = deleteServerProject(req.params.projectId);
  return res.json({ deleted: ok });
});

// V2.4 Reusable Assets & Controlled Media Streaming (no direct filesystem exposure)
app.get('/api/assets', (req, res) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  return res.json({ assets: listMediaAssets(projectId) });
});

app.get('/api/media/:assetId', (req, res) => {
  const record = getMediaAsset(req.params.assetId);
  if (!record) return res.status(404).json({ error: 'Ressource média introuvable.' });
  const absPath = getAssetFilePath(record);
  if (!absPath || !fs.existsSync(absPath)) {
    return res.status(404).json({ error: 'Fichier média introuvable sur le disque.' });
  }
  const stat = fs.statSync(absPath);
  const range = req.headers.range;

  res.setHeader('Content-Type', record.mimeType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=604800');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', `attachment; filename="${record.filename}"`);
  }

  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
      if (start < stat.size && start <= end) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Content-Length', String(end - start + 1));
        return fs.createReadStream(absPath, { start, end }).pipe(res);
      }
    }
  }

  res.setHeader('Content-Length', String(stat.size));
  return fs.createReadStream(absPath).pipe(res);
});

// V2.5 Single-Scene Real Image & Video Regeneration (preserves all other scenes!)
app.post('/api/projects/:projectId/scenes/:sceneId/regenerate-image', heavyApiLimiter, async (req, res) => {
  try {
    const customPrompt = typeof req.body?.customPrompt === 'string' ? req.body.customPrompt : undefined;
    const result = await regenerateSingleSceneImage({
      projectId: req.params.projectId,
      sceneId: req.params.sceneId,
      customPrompt,
    });
    return res.json(result);
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

app.post('/api/projects/:projectId/scenes/:sceneId/regenerate-video', heavyApiLimiter, async (req, res) => {
  try {
    const customAnimationPrompt =
      typeof req.body?.customAnimationPrompt === 'string' ? req.body.customAnimationPrompt : undefined;
    const scene = await regenerateSingleSceneVideo({
      projectId: req.params.projectId,
      sceneId: req.params.sceneId,
      customAnimationPrompt,
    });
    return res.json({ scene });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// V2.6 Real Server-Side FFmpeg 1080x1920 H.264/AAC MP4 Export + FFprobe Verification
app.post('/api/projects/:projectId/export-mp4', heavyApiLimiter, async (req, res) => {
  try {
    let project = loadServerProject(req.params.projectId);
    if (!project && req.body?.project && Array.isArray(req.body.project.scenes)) {
      project = saveServerProject({ ...(req.body.project as VideoProject), id: req.params.projectId });
    }
    if (!project) {
      return res.status(404).json({ error: 'Projet introuvable pour l’export MP4.' });
    }

    const language = req.body?.language === 'en' ? 'en' : 'fr';
    const chapterNumber =
      typeof req.body?.chapterNumber === 'number' && req.body.chapterNumber >= 1
        ? Math.floor(req.body.chapterNumber)
        : undefined;
    const includeSubtitles = req.body?.includeSubtitles !== false;
    const includeMusic = req.body?.includeMusic !== false;
    const includeSfx = req.body?.includeSfx !== false;
    const resolution = req.body?.resolution === '720p' ? '720p' : '1080p';
    const musicVolume = typeof req.body?.musicVolume === 'number' ? req.body.musicVolume : 0.16;
    const sfxVolume = typeof req.body?.sfxVolume === 'number' ? req.body.sfxVolume : 0.30;

    const musicBuffer = includeMusic
      ? await loadMusicBufferForExport(project.musicTrackId)
      : undefined;

    const result = await exportConcurrencyGate.run(() =>
      exportProjectToServerMp4({
        project: project!,
        language,
        chapterNumber,
        includeSubtitles,
        includeMusic,
        includeSfx,
        musicVolume,
        sfxVolume,
        musicBuffer,
        resolution,
      }),
    );

    return res.json({
      downloadUrl: `${result.asset.url}?download=1`,
      streamUrl: result.asset.url,
      srtDownloadUrl: `${result.srtAsset.url}?download=1`,
      asset: result.asset,
      probe: result.probe,
      sceneCount: result.sceneCount,
      language: result.language,
      chapterNumber: result.chapterNumber || null,
    });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// V2.7 Word-Synced SRT Download
app.post('/api/projects/:projectId/export-srt', (req, res) => {
  const project =
    loadServerProject(req.params.projectId) ||
    (req.body?.project && Array.isArray(req.body.project.scenes) ? (req.body.project as VideoProject) : null);
  if (!project) return res.status(404).json({ error: 'Projet introuvable.' });

  const language = req.body?.language === 'en' ? 'en' : 'fr';
  const chapterNumber =
    typeof req.body?.chapterNumber === 'number' && req.body.chapterNumber >= 1
      ? Math.floor(req.body.chapterNumber)
      : undefined;

  const scenes = selectScenesForExport(project, chapterNumber);
  let cursor = 0;
  const entries = scenes.map((scene) => {
    const loc = scene.localized?.[language];
    const dur = Math.max(1.2, loc?.audioDurationSec || scene.audioDurationSec || scene.durationSec || 4);
    const item = { startSec: cursor, durationSec: dur, scene };
    cursor += dur;
    return item;
  });

  const srt = generateWordSyncedSrt(entries, language);
  return res.json({ srt, language, chapterNumber: chapterNumber || null });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StickReel Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
