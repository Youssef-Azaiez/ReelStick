import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client required for speechMetadata and speechConfig on Gemini 3.8 TTS
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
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
      message: 'Clé API Gemini invalide ou non configurée. Vérifiez Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return {
      status: 429,
      message: 'Limite de requêtes Gemini atteinte. Réessayez dans quelques secondes.',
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
    const targetMinutes =
      format === 'full60'
        ? 1
        : Math.max(2, Math.min(4, Number(req.body?.targetMinutes) || 2));

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY manquante sur le serveur.' });
    }

    const langLabel = language === 'fr' ? 'FRENCH' : 'ENGLISH';
    const targetWords = targetMinutes * 155;
    const formatRule =
      format === 'series'
        ? `Write a full, rich ${targetMinutes}-minute viral multi-part story (~${targetWords} words total), naturally structured into ${targetMinutes} distinct ~1-minute episodes (Part 1, Part 2${targetMinutes >= 3 ? ', Part 3' : ''}${targetMinutes >= 4 ? ', Part 4' : ''}). End every minute mark on an intense cliffhanger before the final minute delivers the mind-blowing true reveal and payoff.`
        : 'Write a complete 60-second viral story (~155 words) with an absurd opening hook, concrete numbers, escalating conflict, a funny contrast, and a mind-blowing factual twist/ending.';

    const prompt = `Invent an unforgettable, true-feeling historical, scientific, engineering, survival, or psychology micro-story in the exact viral TikTok storytelling style of @alexi.yt1.
Language: ${langLabel}.
Format: ${formatRule}
${topic ? `Requested subject / angle: "${topic}"` : 'Choose a surprising, ultra-visual historical engineering, science experiment, naval/pirate, medieval, space, or psychological mystery.'}

Rules:
- Open IMMEDIATELY with a paradoxical or bizarre concrete action (NO "Today we're talking about", NO intro).
- Include 2-3 crisp concrete numbers (measurements, years, durations, weights).
- Include at least 1 sarcastic or funny visual contrast moment.
- Return pure JSON with "title" and "story".`;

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

    const parsed = JSON.parse((response.text ?? '{}').trim());
    return res.json({
      title: String(parsed.title || 'Histoire virale'),
      story: String(parsed.story || ''),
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
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY manquante sur le serveur.' });
    }

    const totalTargetSec = targetMinutes * 60;
    const minScenes = targetMinutes === 1 ? 13 : targetMinutes * 13;
    const maxScenes = targetMinutes === 1 ? 16 : targetMinutes * 15;
    const sceneTarget = `${minScenes} to ${maxScenes} fast-cut scenes (~${totalTargetSec} to ${totalTargetSec + 12} seconds total — ~14 scenes per minute, each 3.8–4.5s long)`;

    const endingRule =
      format === 'series'
        ? `CRITICAL MULTI-PART SERIES FORMAT (${targetMinutes} MINUTES = ${targetMinutes} PARTS OF ~1 MINUTE EACH):
- Structure into ${targetMinutes} distinct ~60-second acts (~14 scenes per minute).
- Mark "partBreakAfter": true ONLY on the ${targetMinutes - 1} cliffhanger cut scene(s) around 60s${targetMinutes >= 3 ? ', 120s' : ''}${targetMinutes >= 4 ? ', 180s' : ''}. Set "partBreakAfter": false on the very last scene.
- Set cliffhangerFr to "ABONNE-TOI POUR LA PARTIE 2" and cliffhangerEn to "FOLLOW FOR PART 2".`
        : `CRITICAL COMPLETE 1-MINUTE FORMAT (~60 seconds total): Deliver the full arc in 13 to 16 punchy scenes (~58–64 seconds). Set partBreakAfter: false on every scene and cliffhangerFr/cliffhangerEn to "".`;

    const systemInstruction = `You are the lead director and scriptwriter for viral 9:16 2.5D Stickman TikTok micro-documentaries (exact style of @alexi.yt1).
Your job is to produce BOTH a native FRENCH version AND a native ENGLISH version simultaneously for the exact same visual storyboard!

RULES:
1. BILINGUAL PARITY: Every single scene MUST have punchy, natural, idiomatic French ("narrationFr", "beatLabelFr", "prop.primaryTextFr") AND punchy, natural, idiomatic English ("narrationEn", "beatLabelEn", "prop.primaryTextEn") of matching length (~10–17 words each).
2. TRENDING TIKTOK PACK: Generate scroll-stopping viral TikTok captions ("captionFr", "captionEn") and 8–10 genuinely trending TikTok hashtags ("hashtagsFr", "hashtagsEn") tailored to the story's niche + viral discovery tags (e.g. pourtoi, storytime, stickman, incroyable, culturegenerale in FR; fyp, viral, storytime, stickman, didyouknow, historyfacts in EN).
3. ULTRA-THEMATIC VISUALS PER SCENE: For EVERY scene, write a vivid, specific "visualPrompt" describing the exact environment/objects mentioned in that scene's text (e.g. if the text talks about a submarine, medieval drawbridge, Egyptian tomb, Roman arena, gold vault, rocket launchpad, or lab microscope — describe THAT exact place in rich 3D cel-shaded cartoon detail, NO characters, NO text!) AND clean 2–4 word English "visualKeywords" for free photo lookup, plus fitting "ambientParticles" (dust, embers, rain, bubbles, sparks, snow, sunbeams, none).
4. MATCHING COSTUMES & PROPS: Match character costumes/hats/poses closely to the story (e.g. knight + knight_helm + holding_sword, astronaut + astro_helmet, royal + crown, doctor + holding_flask, pirate, engineer, scientist, tycoon + holding_money).
5. ZERO DEAD AIR & COMIC EXAGGERATION: Hook at 0s, concrete numbers, comic effects (purple_steam, sweat_drop, red_aura_cracks, splinters, falling_plaque, speed_lines), and at least ${targetMinutes * 3} scenes with diegetic props.
6. ${endingRule}
7. Target length: ${sceneTarget}.`;

    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Transform this story into a complete DUAL-LANGUAGE (FR + EN) animated stickman TikTok storyboard with custom thematic visuals:\n\n"""\n${story.slice(0, 4500)}\n"""`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: DUAL_STORYBOARD_SCHEMA,
        },
      }),
    );

    const parsed = JSON.parse((response.text ?? '{}').trim());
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
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY manquante sur le serveur.' });
    }

    const promptKey = `${visualPrompt}|${narration}`.toLowerCase();
    const cached = svgArtCache.get(promptKey);
    if (cached) {
      return res.json({ svgDataUrl: cached, cached: true });
    }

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

    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: svgPrompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
    );

    const sanitized = sanitizeSvg(response.text ?? '');
    if (!sanitized) {
      return res.status(502).json({ error: 'SVG invalide renvoyé par le générateur.' });
    }

    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(sanitized, 'utf8').toString('base64')}`;
    if (svgArtCache.size > 120) {
      const firstKey = svgArtCache.keys().next().value;
      if (firstKey) svgArtCache.delete(firstKey);
    }
    svgArtCache.set(promptKey, dataUrl);
    return res.json({ svgDataUrl: dataUrl });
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

    // Try up to 3 candidate URLs so a broken upstream host never degrades quality
    let buf: Buffer | null = null;
    let mime = 'image/jpeg';
    for (const url of candidates.slice(0, 3)) {
      try {
        const imgResp = await fetch(url, { headers: { 'User-Agent': 'StickReelStudio/1.0' } });
        if (!imgResp.ok) continue;
        const ct = imgResp.headers.get('content-type') || '';
        if (!ct.startsWith('image/')) continue;
        const arr = Buffer.from(await imgResp.arrayBuffer());
        if (arr.length < 4096) continue;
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
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY manquante sur le serveur.' });
    }

    const targetLabel = targetLanguage === 'en' ? 'ENGLISH' : 'FRENCH';
    const compactInput = scenesInput.map((s: Record<string, any>) => ({
      id: String(s.id),
      beatLabel: String(s.beatLabel || ''),
      narration: String(s.narration || ''),
      propPrimaryText: String(s.prop?.primaryText || ''),
      propSecondaryText: String(s.prop?.secondaryText || ''),
    }));

    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Adapt this viral TikTok stickman video into natural, punchy ${targetLabel} (keep identical scene IDs, energetic TikTok tone, plus a viral ${targetLabel} caption and 8-10 trending ${targetLabel} TikTok hashtags without #).
Title: "${title}"
Format: ${format}
Scenes JSON:
${JSON.stringify(compactInput)}`,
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

    const parsed = JSON.parse((response.text ?? '{}').trim());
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

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY manquante sur le serveur.' });
    }

    const langLabel = language === 'en' ? 'ENGLISH' : 'FRENCH';
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Generate a high-retention viral TikTok post description and 10 trending TikTok hashtags (without #) in ${langLabel} for this stickman animation video.
Title: ${title}
Part: ${partLabel || 'Full'}
Story summary: ${story}

Make the caption short, curiosity-provoking, and debate-triggering for TikTok comments. Mix broad viral TikTok discovery hashtags with hyper-relevant topic hashtags.`,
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

    const parsed = JSON.parse((response.text ?? '{}').trim());
    return res.json({
      caption: String(parsed.caption || ''),
      hashtags: Array.isArray(parsed.hashtags)
        ? parsed.hashtags.slice(0, 12).map((h: unknown) => String(h).replace(/^#+/, '').replace(/\s+/g, ''))
        : [],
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
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY manquante sur le serveur.' });
    }

    const validCameras = new Set(['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'whip_in', 'shake', 'dolly_push', 'static_punch']);
    const validEffects = new Set([
      'none', 'purple_steam', 'sweat_drop', 'red_aura_cracks', 'splinters', 'cannon_blast',
      'paint_stroke', 'falling_plaque', 'speed_lines', 'thermometer_rise', 'confetti_gold', 'train_pass',
    ]);

    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Create 3 distinct, scroll-stopping 0-to-3-second TikTok opening hooks for this stickman story in BOTH natural French and natural English.
Title: ${title}
Current opening line: ${currentHook}
Story context: ${story}

Make the 3 hooks use 3 different viral angles:
1. "Paradoxe choc" (absurd contradiction in the first 5 words)
2. "Chiffre fou" (concrete surprising number/date/measurement)
3. "Mystère immédiat" (open loop curiosity gap)

Each spoken line MUST be 9 to 15 words (3 seconds spoken max), zero filler ("Today we'll see..." is banned), punchy and visual.`,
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

    const parsed = JSON.parse((response.text ?? '{}').trim());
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

    return res.json({ hooks });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// 7. Generate expressive TikTok storyteller Voiceover via Gemini 3.8 TTS (v1beta)
app.post('/api/tts', async (req, res) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const voice = VALID_VOICES.has(req.body?.voice) ? req.body.voice : 'Fenrir';
    const language = req.body?.language === 'en' ? 'en' : 'fr';

    if (!text) {
      return res.status(400).json({ error: 'Texte de narration vide.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY manquante sur le serveur.' });
    }

    const stylePrompt =
      language === 'fr'
        ? 'Narrateur TikTok francophone ultra-dynamique, rythmé, captivant et légèrement théâtral, débit rapide et clair, sans pause inutile au début ni à la fin.'
        : 'Energetic, fast-paced viral TikTok storyteller, warm expressive delivery with punchy comedic emphasis, crisp articulation, zero dead air at start or end.';

    const response = await withRetry(() =>
      ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: text.slice(0, 600),
                speechMetadata: {
                  style: stylePrompt,
                },
              },
            ],
          },
        ],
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
      }),
    );

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      return res.status(502).json({ error: 'Aucune donnée audio renvoyée par Gemini TTS.' });
    }

    return res.json({
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
    });
  } catch (err) {
    const { status, message } = extractApiError(err);
    return res.status(status).json({ error: message });
  }
});

// 8. Royalty-Free Music Bank proxy + in-memory cache
const FREE_MUSIC_ALLOWLIST: Record<string, string> = {
  wagon_wheel: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Wagon%20Wheel.mp3',
  the_builder: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/The%20Builder.mp3',
  run_amok: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Run%20Amok.mp3',
  sneaky_snitch: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Sneaky%20Snitch.mp3',
  investigations: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Investigations.mp3',
  scheming_weasel: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Scheming%20Weasel%20faster.mp3',
  hidden_agenda: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Hidden%20Agenda.mp3',
  monkeys_spinning: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Monkeys%20Spinning%20Monkeys.mp3',
  minstrel_guild: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Minstrel%20Guild.mp3',
  clash_defiant: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Clash%20Defiant.mp3',
  volatile_reaction: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Volatile%20Reaction.mp3',
  darkest_child: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Darkest%20Child.mp3',
};

const musicBufferCache = new Map<string, Buffer>();

app.get('/api/music/:trackId', async (req, res) => {
  try {
    const trackId = String(req.params.trackId || '').trim();
    const upstreamUrl = FREE_MUSIC_ALLOWLIST[trackId];
    if (!upstreamUrl) {
      return res.status(404).json({ error: 'Piste musicale introuvable dans la banque gratuite.' });
    }

    let audioBuffer = musicBufferCache.get(trackId);
    if (!audioBuffer) {
      const upstream = await fetch(upstreamUrl, {
        headers: { 'User-Agent': 'StickReelStudio/1.0' },
      });
      if (!upstream.ok) {
        return res.status(502).json({ error: `Impossible de charger la piste (${upstream.status}).` });
      }
      const arrBuf = await upstream.arrayBuffer();
      audioBuffer = Buffer.from(arrBuf);
      musicBufferCache.set(trackId, audioBuffer);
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
