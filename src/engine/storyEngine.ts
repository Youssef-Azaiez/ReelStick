import { ThinkingLevel, Type } from '@google/genai';
import { geminiAi, withRetry } from '../server/geminiClient';
import { routeStructuredTextJson } from '../server/textProviderRouter';
// Secours 100 % local : même résultat structuré, zéro clé, zéro réseau.
import {
  buildLocalAnalysis,
  buildLocalBible,
  buildLocalPublicationPack,
  buildLocalStoryboard,
} from './localMode';
// Calibrage rétention : budget de mots selon le débit du moteur vocal.
import { planRetention } from './retention';
import { PublicationPack } from '../types/media';
import {
  CharacterProfile,
  LocationProfile,
  StoryAnalysis,
  StoryBible,
  StructuredScene,
  VisualStyle,
} from '../types/story';

const STYLE_DIRECTION_MAP: Record<VisualStyle, string> = {
  cinematic_realism:
    'Photorealistic cinema-grade film still, 35mm anamorphic lens, natural skin textures, dramatic volumetric lighting, shallow depth of field, vertical 9:16 framing, color-graded theatrical feature film look.',
  '3d_animation':
    'High-budget theatrical 3D animated feature film still (Pixar/Arcane/Spider-Verse craft), expressive sculpted characters, rich subsurface scattering, stylized cinematic lighting, vertical 9:16 composition.',
  illustrated:
    'Detailed painterly concept-art illustration, lush brushwork, atmospheric depth, graphic novel storytelling lighting, rich color harmony, vertical 9:16 composition.',
  stickman_2_5d:
    'Stylized 2.5D cel-shaded cartoon storytelling environment with bold perspective and expressive stickman character staging, vertical 9:16 composition.',
};

export function getVisualStyleDirective(style: VisualStyle): string {
  return STYLE_DIRECTION_MAP[style] || STYLE_DIRECTION_MAP.cinematic_realism;
}

/**
 * Step A: Deeply understand the synopsis without inventing fake historical facts.
 */
export async function analyzeSynopsis(synopsis: string): Promise<StoryAnalysis> {
  const cleanSynopsis = synopsis.trim().slice(0, 18000);
  const promptText = `Analyze this story synopsis deeply as a lead film director and story analyst.
Extract what actually happens in chronological order. Do NOT invent major events just to pad length.
If the synopsis appears historical or factual, preserve the stated facts accurately and note any unverified/dramatized elements in "unverifiedElementsNote" (never present speculation as verified historical fact).

SYNOPSIS:
"""
${cleanSynopsis}
"""`;

  const routed = await routeStructuredTextJson<Record<string, unknown>>({
    task: 'story_analysis',
    groqTier: 'quality',
    groqMaxTokens: 1500,
    groqTemperature: 0.25,
    groqSystemPrompt:
      'You are a lead film director and story analyst. Return ONLY a single valid JSON object with keys: genre (string), context (string), era (string), primarySetting (string), isHistoricalOrFactual (boolean), unverifiedElementsNote (string), charactersSummary (string[]), relationships (string[]), keyWardrobe (string[]), essentialObjects (string[]), chronologicalEvents (string[]), turningPoints (string[]), atmosphere (string), dramaticProgression (string), conclusion (string).',
    groqUserPrompt: promptText,
    validate: (c): c is Record<string, unknown> =>
      Boolean(c && typeof c === 'object' && typeof (c as Record<string, unknown>).genre === 'string' && Array.isArray((c as Record<string, unknown>).chronologicalEvents) && ((c as Record<string, unknown>).chronologicalEvents as unknown[]).length > 0),
    geminiFallback: async () => {
      const response = await withRetry(() =>
        geminiAi.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: promptText,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                genre: { type: Type.STRING },
                context: { type: Type.STRING },
                era: { type: Type.STRING },
                primarySetting: { type: Type.STRING },
                isHistoricalOrFactual: { type: Type.BOOLEAN },
                unverifiedElementsNote: { type: Type.STRING },
                charactersSummary: { type: Type.ARRAY, items: { type: Type.STRING } },
                relationships: { type: Type.ARRAY, items: { type: Type.STRING } },
                keyWardrobe: { type: Type.ARRAY, items: { type: Type.STRING } },
                essentialObjects: { type: Type.ARRAY, items: { type: Type.STRING } },
                chronologicalEvents: { type: Type.ARRAY, items: { type: Type.STRING } },
                turningPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                atmosphere: { type: Type.STRING },
                dramaticProgression: { type: Type.STRING },
                conclusion: { type: Type.STRING },
              },
              required: [
                'genre',
                'context',
                'era',
                'primarySetting',
                'isHistoricalOrFactual',
                'charactersSummary',
                'relationships',
                'keyWardrobe',
                'essentialObjects',
                'chronologicalEvents',
                'turningPoints',
                'atmosphere',
                'dramaticProgression',
                'conclusion',
              ],
            },
          },
        }),
      );
      return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
    },
    // Sans Groq ni Gemini, l'analyse locale décrit le prompt sans inventer.
    localFallback: () => buildLocalAnalysis(synopsis) as unknown as Record<string, unknown>,
  });

  const parsed = routed.data;
  return {
    genre: String(parsed.genre || 'Narrative drama'),
    context: String(parsed.context || ''),
    era: String(parsed.era || 'Contemporary'),
    primarySetting: String(parsed.primarySetting || ''),
    isHistoricalOrFactual: Boolean(parsed.isHistoricalOrFactual),
    unverifiedElementsNote: parsed.unverifiedElementsNote ? String(parsed.unverifiedElementsNote) : undefined,
    charactersSummary: Array.isArray(parsed.charactersSummary) ? parsed.charactersSummary.map(String) : [],
    relationships: Array.isArray(parsed.relationships) ? parsed.relationships.map(String) : [],
    keyWardrobe: Array.isArray(parsed.keyWardrobe) ? parsed.keyWardrobe.map(String) : [],
    essentialObjects: Array.isArray(parsed.essentialObjects) ? parsed.essentialObjects.map(String) : [],
    chronologicalEvents: Array.isArray(parsed.chronologicalEvents) ? parsed.chronologicalEvents.map(String) : [],
    turningPoints: Array.isArray(parsed.turningPoints) ? parsed.turningPoints.map(String) : [],
    atmosphere: String(parsed.atmosphere || 'Atmospheric and immersive'),
    dramaticProgression: String(parsed.dramaticProgression || ''),
    conclusion: String(parsed.conclusion || ''),
  };
}

/**
 * Step B: Build a persistent Visual Bible (characters with unique IDs + locations + lighting/palette).
 */
export async function createVisualBible(
  synopsis: string,
  analysis: StoryAnalysis,
  visualStyle: VisualStyle,
): Promise<StoryBible> {
  const styleDirective = getVisualStyleDirective(visualStyle);
  const biblePrompt = `Create a strict, persistent Visual Bible in ENGLISH for a vertical 9:16 narrative film so that every character and location looks 100% consistent across every shot.

VISUAL STYLE: ${visualStyle}
STYLE DIRECTIVE: ${styleDirective}

STORY ANALYSIS:
${JSON.stringify(analysis, null, 2)}

ORIGINAL SYNOPSIS:
"""
${synopsis.trim().slice(0, 12000)}
"""

RULES:
- Assign every recurring character a stable ID: "character_001", "character_002", etc. (1 to 5 main characters).
- Describe concrete visual details (apparent age, facial features, hair color/style, exact clothing garments, dominant colors, accessories, silhouette/build, distinctive marks). Never leave appearance vague!
- Assign every key location a stable ID: "location_001", "location_002", etc. (1 to 5 locations) with concrete architecture, era, materials, lighting, colors, atmosphere, and signature objects.
- Return valid JSON matching the schema.`;

  const routed = await routeStructuredTextJson<Record<string, unknown>>({
    task: 'visual_bible',
    groqTier: 'quality',
    groqMaxTokens: 2200,
    groqTemperature: 0.3,
    groqSystemPrompt:
      'You are a film production designer creating a Visual Bible in English. Return ONLY a single valid JSON object with keys: colorPalette (string[]), lightingStyle (string), cameraLanguage (string), atmosphere (string), recurringObjects (string[]), characters (array of {characterId, name, role, apparentAge, physicalAppearance, face, hairstyle, wardrobe, colors: string[], accessories: string[], silhouette, distinctiveFeatures}), locations (array of {locationId, name, architecture, era, materials: string[], lighting, colors: string[], atmosphere, signatureObjects: string[]}).',
    groqUserPrompt: biblePrompt,
    validate: (c): c is Record<string, unknown> =>
      Boolean(
        c &&
          typeof c === 'object' &&
          Array.isArray((c as Record<string, unknown>).characters) &&
          Array.isArray((c as Record<string, unknown>).locations) &&
          ((c as Record<string, unknown>).locations as unknown[]).length > 0,
      ),
    geminiFallback: async () => {
      const response = await withRetry(() =>
        geminiAi.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: biblePrompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                colorPalette: { type: Type.ARRAY, items: { type: Type.STRING } },
                lightingStyle: { type: Type.STRING },
                cameraLanguage: { type: Type.STRING },
                atmosphere: { type: Type.STRING },
                recurringObjects: { type: Type.ARRAY, items: { type: Type.STRING } },
                characters: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      characterId: { type: Type.STRING },
                      name: { type: Type.STRING },
                      role: { type: Type.STRING },
                      apparentAge: { type: Type.STRING },
                      physicalAppearance: { type: Type.STRING },
                      face: { type: Type.STRING },
                      hairstyle: { type: Type.STRING },
                      wardrobe: { type: Type.STRING },
                      colors: { type: Type.ARRAY, items: { type: Type.STRING } },
                      accessories: { type: Type.ARRAY, items: { type: Type.STRING } },
                      silhouette: { type: Type.STRING },
                      distinctiveFeatures: { type: Type.STRING },
                    },
                    required: [
                      'characterId',
                      'name',
                      'role',
                      'apparentAge',
                      'physicalAppearance',
                      'face',
                      'hairstyle',
                      'wardrobe',
                      'colors',
                      'accessories',
                      'silhouette',
                      'distinctiveFeatures',
                    ],
                  },
                },
                locations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      locationId: { type: Type.STRING },
                      name: { type: Type.STRING },
                      architecture: { type: Type.STRING },
                      era: { type: Type.STRING },
                      materials: { type: Type.ARRAY, items: { type: Type.STRING } },
                      lighting: { type: Type.STRING },
                      colors: { type: Type.ARRAY, items: { type: Type.STRING } },
                      atmosphere: { type: Type.STRING },
                      signatureObjects: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: [
                      'locationId',
                      'name',
                      'architecture',
                      'era',
                      'materials',
                      'lighting',
                      'colors',
                      'atmosphere',
                      'signatureObjects',
                    ],
                  },
                },
              },
              required: [
                'colorPalette',
                'lightingStyle',
                'cameraLanguage',
                'atmosphere',
                'recurringObjects',
                'characters',
                'locations',
              ],
            },
          },
        }),
      );
      return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
    },
    // Sans clé, une bible locale stable garde personnages et lieux cohérents.
    localFallback: () =>
      buildLocalBible(synopsis, visualStyle) as unknown as Record<string, unknown>,
  });

  const parsed = routed.data;
  const characters: CharacterProfile[] = (Array.isArray(parsed.characters) ? parsed.characters : []).map(
    (c: Record<string, unknown>, idx: number) => ({
      characterId: String(c.characterId || `character_${String(idx + 1).padStart(3, '0')}`),
      name: String(c.name || `Character ${idx + 1}`),
      role: String(c.role || 'Main character'),
      apparentAge: String(c.apparentAge || 'Adult'),
      physicalAppearance: String(c.physicalAppearance || ''),
      face: String(c.face || ''),
      hairstyle: String(c.hairstyle || ''),
      wardrobe: String(c.wardrobe || ''),
      colors: Array.isArray(c.colors) ? c.colors.map(String) : [],
      accessories: Array.isArray(c.accessories) ? c.accessories.map(String) : [],
      silhouette: String(c.silhouette || ''),
      distinctiveFeatures: String(c.distinctiveFeatures || ''),
    }),
  );

  const locations: LocationProfile[] = (Array.isArray(parsed.locations) ? parsed.locations : []).map(
    (l: Record<string, unknown>, idx: number) => ({
      locationId: String(l.locationId || `location_${String(idx + 1).padStart(3, '0')}`),
      name: String(l.name || `Location ${idx + 1}`),
      architecture: String(l.architecture || ''),
      era: String(l.era || analysis.era),
      materials: Array.isArray(l.materials) ? l.materials.map(String) : [],
      lighting: String(l.lighting || ''),
      colors: Array.isArray(l.colors) ? l.colors.map(String) : [],
      atmosphere: String(l.atmosphere || ''),
      signatureObjects: Array.isArray(l.signatureObjects) ? l.signatureObjects.map(String) : [],
    }),
  );

  return {
    visualStyle,
    colorPalette: Array.isArray(parsed.colorPalette) ? parsed.colorPalette.map(String) : [],
    lightingStyle: String(parsed.lightingStyle || 'Cinematic volumetric lighting'),
    cameraLanguage: String(parsed.cameraLanguage || 'Dynamic vertical 9:16 storytelling framing'),
    atmosphere: String(parsed.atmosphere || analysis.atmosphere),
    recurringObjects: Array.isArray(parsed.recurringObjects) ? parsed.recurringObjects.map(String) : [],
    characters,
    locations,
  };
}

/**
 * Step C: Build a complete bilingual FR + EN chronological storyboard for ANY target duration (1..15+ min).
 * Splits long stories into chapter-batches (up to 2 minutes per batch) so JSON never truncates.
 */
export async function buildStructuredStoryboard(params: {
  synopsis: string;
  analysis: StoryAnalysis;
  bible: StoryBible;
  targetMinutes: number;
  isSeries: boolean;
  // Débits du moteur vocal qui lira le script, pour viser la durée annoncée.
  rateFr?: number;
  rateEn?: number;
}): Promise<{
  titleFr: string;
  titleEn: string;
  musicStyle: 'adventure' | 'quirky_tension' | 'pirate_march' | 'dramatic_pulse';
  scenes: StructuredScene[];
}> {
  const { synopsis, analysis, bible, targetMinutes, isSeries, rateFr, rateEn } = params;
  const clampedMinutes = Math.max(0.5, Math.min(20, Number(targetMinutes) || 1));
  // Le format rétention 61-75 s est un seul chapitre complet, pas une série.
  const totalChapters = clampedMinutes <= 1.25 ? 1 : Math.ceil(clampedMinutes);
  const styleDirective = getVisualStyleDirective(bible.visualStyle);

  // Batch up to 2 chapters per LLM call so 5-min / 10-min scripts stay crisp and never truncate
  const chapterBatches: Array<{ startChapter: number; endChapter: number; targetSec: number }> = [];
  for (let ch = 1; ch <= totalChapters; ch += 2) {
    const endCh = Math.min(totalChapters, ch + 1);
    const batchMinutes =
      endCh === totalChapters && clampedMinutes < totalChapters
        ? clampedMinutes - (ch - 1)
        : endCh - ch + 1;
    chapterBatches.push({
      startChapter: ch,
      endChapter: endCh,
      targetSec: Math.round(batchMinutes * 60),
    });
  }

  let titleFr = '';
  let titleEn = '';
  let musicStyle: 'adventure' | 'quirky_tension' | 'pirate_march' | 'dramatic_pulse' = 'dramatic_pulse';
  const allScenes: StructuredScene[] = [];
  let runningTime = 0;

  for (let bIdx = 0; bIdx < chapterBatches.length; bIdx++) {
    const batch = chapterBatches[bIdx];
    const retentionPlan = planRetention({ targetSec: batch.targetSec, rateFr, rateEn });
    const approxScenes = retentionPlan.sceneCount;
    const priorSummary =
      allScenes.length > 0
        ? `PREVIOUSLY COVERED (do NOT repeat these events, continue seamlessly from here):\n${allScenes
            .slice(-4)
            .map((s) => `Scene ${s.sceneNumber}: ${s.narrationEn}`)
            .join('\n')}`
        : 'This is the opening of the story. Start with an immediate visual hook at 0s.';

    const storyboardPrompt = `You are an elite film storyboard director building a bilingual (FR + EN) vertical 9:16 visual storyboard.

ORIGINAL SYNOPSIS:
"""
${synopsis.trim().slice(0, 14000)}
"""

STORY ANALYSIS:
${JSON.stringify(analysis, null, 2)}

PERSISTENT VISUAL BIBLE (STRICTLY FOLLOW EVERY CHARACTER & LOCATION ID):
${JSON.stringify(bible, null, 2)}

VISUAL STYLE DIRECTIVE:
${styleDirective}

BATCH SCOPE:
- Generating Chapters ${batch.startChapter} to ${batch.endChapter} out of ${totalChapters} total chapter(s).
- Target duration for this batch: ~${batch.targetSec} seconds (~${approxScenes} scenes, each 4.2 to 6.0 seconds).
- Format: ${isSeries && totalChapters > 1 ? 'Multi-part series (each ~60s chapter ends on a natural narrative transition/tension point)' : 'Continuous narrative story (NO forced "Follow for part 2" hooks inside narration)'}.
- ${priorSummary}

RETENTION STRUCTURE (mandatory):
- Scene 1 opens with a 6-9 word hook in each language ("hookTextFr"/"hookTextEn"), strange and concrete, no greeting, no introduction. The first image must look surreal and intriguing.
- Scene 2 asks an open question that only the ending answers.
- A new revelation lands every 7-10 seconds (about every 2 scenes), then escalation, a false calm, climax and payoff.
- The final scene repeats the exact hook words, then closes the loop ("Now you know why" / "Maintenant, tu sais pourquoi").
- Word budget calibrated to the voice engine: about ${retentionPlan.wordsFr} French words and ${retentionPlan.wordsEn} English words in total for this batch, about ${retentionPlan.wordsPerSceneFr} FR words and ${retentionPlan.wordsPerSceneEn} EN words per scene, so the final MP4 lands in the announced duration range.
- Tag each scene with "retentionRole": hook, question, setup, reveal, obstacle, choice, escalation, false_calm, climax, payoff or loop.

STRICT RULES:
1. NARRATION QUALITY: Write natural, vivid, spoken French ("narrationFr") AND idiomatic, natural spoken English ("narrationEn") — NOT literal word-for-word translation. respect the per-scene word budget above so spoken pacing fits the announced duration range.
2. EXACT VISUAL CORRESPONDENCE: Every scene's "imagePrompt" MUST be a rich, self-contained English film-still prompt (400–900 characters, NO truncation!) describing the EXACT action happening in that scene's narration, explicitly repeating the exact face/hair/wardrobe/colors from the Visual Bible for every present character and the exact architecture/lighting of its "locationId", framed for vertical 9:16 TikTok composition, with ZERO text or watermarks in the image!
3. REQUIRED & FORBIDDEN ELEMENTS: List 3–5 concrete "requiredElements" that MUST appear in the frame (used by our multimodal QA judge!) and 2–4 "forbiddenElements" (e.g., "text overlay", "wrong era objects", "different outfit").
4. ANIMATION PROMPT: Write a concrete English "animationPrompt" describing realistic camera & subject motion continuing the still frame (e.g., "Slow cinematic dolly-in toward the woman's face as dust motes drift through shafts of underground golden light and her coat shifts gently in the draft").
5. EXACT CHRONOLOGY: Stay 100% faithful to the synopsis events. Never invent fake historical facts.`;

    const routedBatch = await routeStructuredTextJson<Record<string, unknown>>({
      task: 'storyboard',
      groqTier: 'quality',
      groqMaxTokens: 3800,
      groqTemperature: 0.35,
      groqSystemPrompt:
        'You are a film storyboard director. Return ONLY a single valid JSON object with keys: titleFr (string), titleEn (string), musicStyle ("adventure"|"quirky_tension"|"pirate_march"|"dramatic_pulse"), scenes (non-empty array of objects each with: chapterNumber, durationSec, narrationFr, narrationEn, visualDescription, requiredElements: string[], forbiddenElements: string[], characters: string[], locationId, objects: string[], mood, cameraShot, cameraMovement, lighting, imagePrompt, animationPrompt, transition, soundEffects: string[], subtitleTextFr, subtitleTextEn, hookTextFr, hookTextEn, retentionRole).',
      groqUserPrompt: storyboardPrompt,
      validate: (c): c is Record<string, unknown> => {
        if (!c || typeof c !== 'object') return false;
        const sc = (c as Record<string, unknown>).scenes;
        if (!Array.isArray(sc) || sc.length < 3) return false;
        const first = sc[0] as Record<string, unknown>;
        return Boolean(
          first &&
            typeof first.narrationFr === 'string' &&
            first.narrationFr.trim().length > 5 &&
            typeof first.narrationEn === 'string' &&
            first.narrationEn.trim().length > 5 &&
            typeof first.imagePrompt === 'string' &&
            first.imagePrompt.trim().length > 60,
        );
      },
      geminiFallback: async () => {
        const response = await withRetry(() =>
          geminiAi.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: storyboardPrompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  titleFr: { type: Type.STRING },
                  titleEn: { type: Type.STRING },
                  musicStyle: { type: Type.STRING },
                  scenes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        chapterNumber: { type: Type.INTEGER },
                        durationSec: { type: Type.NUMBER },
                        narrationFr: { type: Type.STRING },
                        narrationEn: { type: Type.STRING },
                        visualDescription: { type: Type.STRING },
                        requiredElements: { type: Type.ARRAY, items: { type: Type.STRING } },
                        forbiddenElements: { type: Type.ARRAY, items: { type: Type.STRING } },
                        characters: { type: Type.ARRAY, items: { type: Type.STRING } },
                        locationId: { type: Type.STRING },
                        objects: { type: Type.ARRAY, items: { type: Type.STRING } },
                        mood: { type: Type.STRING },
                        cameraShot: { type: Type.STRING },
                        cameraMovement: { type: Type.STRING },
                        lighting: { type: Type.STRING },
                        imagePrompt: { type: Type.STRING },
                        animationPrompt: { type: Type.STRING },
                        transition: { type: Type.STRING },
                        soundEffects: { type: Type.ARRAY, items: { type: Type.STRING } },
                        subtitleTextFr: { type: Type.STRING },
                        subtitleTextEn: { type: Type.STRING },
                      },
                      required: [
                        'chapterNumber',
                        'durationSec',
                        'narrationFr',
                        'narrationEn',
                        'visualDescription',
                        'requiredElements',
                        'forbiddenElements',
                        'characters',
                        'locationId',
                        'objects',
                        'mood',
                        'cameraShot',
                        'cameraMovement',
                        'lighting',
                        'imagePrompt',
                        'animationPrompt',
                        'transition',
                        'soundEffects',
                        'subtitleTextFr',
                        'subtitleTextEn',
                      ],
                    },
                  },
                },
                required: ['titleFr', 'titleEn', 'musicStyle', 'scenes'],
              },
            },
          }),
        );
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      },
      // Sans clé, le storyboard local découpe le prompt en scènes FR/EN.
      localFallback: () => {
        const local = buildLocalStoryboard({
          synopsis,
          targetMinutes: clampedMinutes,
          visualStyle: bible.visualStyle,
          rateFr,
          rateEn,
        });
        const batchScenes = local.scenes.filter(
          (scene) =>
            scene.chapterNumber >= batch.startChapter &&
            scene.chapterNumber <= batch.endChapter,
        );
        return {
          titleFr: local.titleFr,
          titleEn: local.titleEn,
          musicStyle: local.musicStyle,
          scenes: batchScenes.length > 0 ? batchScenes : local.scenes,
        } as unknown as Record<string, unknown>;
      },
    });

    const parsed = routedBatch.data;
    if (bIdx === 0) {
      titleFr = String(parsed.titleFr || 'Histoire ReelStick').slice(0, 80);
      titleEn = String(parsed.titleEn || 'ReelStick Story').slice(0, 80);
      const candidateMusic = String(parsed.musicStyle || '');
      if (
        candidateMusic === 'adventure' ||
        candidateMusic === 'quirky_tension' ||
        candidateMusic === 'pirate_march' ||
        candidateMusic === 'dramatic_pulse'
      ) {
        musicStyle = candidateMusic;
      }
    }

    const batchScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
    for (const raw of batchScenes) {
      const sceneNumber = allScenes.length + 1;
      const narFr = String(raw.narrationFr || '').trim();
      const narEn = String(raw.narrationEn || '').trim();
      const words = Math.max(narFr.split(/\s+/).length, narEn.split(/\s+/).length);
      const estDur = Math.max(3.2, Math.min(8.0, Number(raw.durationSec) || Number((words / 2.65).toFixed(2))));

      const scene: StructuredScene = {
        sceneId: `scene_${String(sceneNumber).padStart(3, '0')}`,
        sceneNumber,
        chapterNumber: Math.max(
          batch.startChapter,
          Math.min(batch.endChapter, Number(raw.chapterNumber) || batch.startChapter),
        ),
        startTime: Number(runningTime.toFixed(2)),
        durationSec: Number(estDur.toFixed(2)),
        narrationFr: narFr,
        narrationEn: narEn,
        visualDescription: String(raw.visualDescription || ''),
        requiredElements: Array.isArray(raw.requiredElements) ? raw.requiredElements.map(String) : [],
        forbiddenElements: Array.isArray(raw.forbiddenElements) ? raw.forbiddenElements.map(String) : [],
        characters: Array.isArray(raw.characters) ? raw.characters.map(String) : [],
        locationId: String(raw.locationId || bible.locations[0]?.locationId || 'location_001'),
        objects: Array.isArray(raw.objects) ? raw.objects.map(String) : [],
        mood: String(raw.mood || bible.atmosphere),
        cameraShot: String(raw.cameraShot || 'Medium shot'),
        cameraMovement: String(raw.cameraMovement || 'Slow cinematic dolly-in'),
        lighting: String(raw.lighting || bible.lightingStyle),
        imagePrompt: String(raw.imagePrompt || raw.visualDescription || '').slice(0, 1800),
        animationPrompt: String(raw.animationPrompt || 'Subtle cinematic camera motion and natural atmospheric movement').slice(0, 600),
        transition: String(raw.transition || 'whip_pan'),
        soundEffects: Array.isArray(raw.soundEffects) ? raw.soundEffects.map(String) : ['whoosh'],
        subtitleTextFr: String(raw.subtitleTextFr || narFr),
        subtitleTextEn: String(raw.subtitleTextEn || narEn),
        // Accroche première seconde et rôle de rétention, si fournis.
        hookTextFr: raw.hookTextFr ? String(raw.hookTextFr) : undefined,
        hookTextEn: raw.hookTextEn ? String(raw.hookTextEn) : undefined,
        retentionRole: raw.retentionRole ? String(raw.retentionRole) : undefined,
      };

      runningTime += scene.durationSec;
      allScenes.push(scene);
    }
  }

  return {
    titleFr: titleFr || 'Nouvelle Histoire',
    titleEn: titleEn || 'New Story',
    musicStyle,
    scenes: allScenes,
  };
}

/**
 * Generates an honest bilingual TikTok Publication Pack.
 * Strictly distinguishes thematic hashtag suggestions from verified live trend APIs (never pretends unverified tags are verified trends).
 */
export async function generatePublicationPack(params: {
  titleFr: string;
  titleEn: string;
  synopsis: string;
  analysis?: StoryAnalysis;
  totalChapters: number;
}): Promise<PublicationPack> {
  const packPrompt = `Create a high-engagement TikTok publication pack in BOTH French and English for this narrative video.
Title FR: ${params.titleFr}
Title EN: ${params.titleEn}
Chapters: ${params.totalChapters}
Genre: ${params.analysis?.genre || 'Storytelling'}
Synopsis: ${params.synopsis.trim().slice(0, 2500)}

RULES:
- Write natural, curiosity-driven descriptions (1-2 short punchy sentences), an opening comment hook, and a relevant call-to-action.
- Suggest 8-10 highly relevant thematic hashtags (without #) for FR and 8-10 for EN.
- Do NOT claim these hashtags are live verified TikTok trends — they are thematic discovery suggestions.`;

  const routed = await routeStructuredTextJson<Record<string, Record<string, unknown>>>({
    task: 'tiktok_pack',
    groqTier: 'fast',
    groqMaxTokens: 1200,
    groqTemperature: 0.5,
    groqSystemPrompt:
      'You are a bilingual TikTok copywriter. Return ONLY a single valid JSON object with two keys "fr" and "en", each containing: title (string), hook (string), description (string), callToAction (string), thematicHashtags (array of 8-10 strings without #).',
    groqUserPrompt: packPrompt,
    validate: (c): c is Record<string, Record<string, unknown>> =>
      Boolean(
        c &&
          typeof c === 'object' &&
          (c as Record<string, unknown>).fr &&
          (c as Record<string, unknown>).en &&
          typeof ((c as Record<string, Record<string, unknown>>).fr?.description) === 'string',
      ),
    geminiFallback: async () => {
      const response = await withRetry(() =>
        geminiAi.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: packPrompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                fr: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    hook: { type: Type.STRING },
                    description: { type: Type.STRING },
                    callToAction: { type: Type.STRING },
                    thematicHashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['title', 'hook', 'description', 'callToAction', 'thematicHashtags'],
                },
                en: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    hook: { type: Type.STRING },
                    description: { type: Type.STRING },
                    callToAction: { type: Type.STRING },
                    thematicHashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['title', 'hook', 'description', 'callToAction', 'thematicHashtags'],
                },
              },
              required: ['fr', 'en'],
            },
          },
        }),
      );
      return JSON.parse((response.text ?? '{}').trim()) as Record<string, Record<string, unknown>>;
    },
    // Sans clé, titres et hashtags thématiques sont construits localement.
    localFallback: () =>
      buildLocalPublicationPack({
        titleFr: params.titleFr,
        titleEn: params.titleEn,
        synopsis: params.synopsis,
      }),
  });

  const parsed = routed.data;
  const cleanTags = (arr: unknown, fallback: string[]) =>
    Array.isArray(arr) && arr.length > 0
      ? arr.slice(0, 12).map((h) => String(h).replace(/^#+/, '').replace(/\s+/g, ''))
      : fallback;

  return {
    fr: {
      title: String(parsed.fr?.title || params.titleFr),
      hook: String(parsed.fr?.hook || ''),
      description: String(parsed.fr?.description || ''),
      callToAction: String(parsed.fr?.callToAction || 'Dis-nous ce que tu aurais fait en commentaire.'),
      thematicHashtags: cleanTags(parsed.fr?.thematicHashtags, ['storytime', 'histoire', 'cinema', 'mystere', 'recit', 'pourtoi']),
      verifiedTrendingHashtags: [],
      trendDataSource: 'thematic_suggestions_only',
      trendNotice:
        'Suggestions thématiques IA (aucune API TikTok Creative Center temps réel connectée — vérifiez les tendances en direct avant publication).',
    },
    en: {
      title: String(parsed.en?.title || params.titleEn),
      hook: String(parsed.en?.hook || ''),
      description: String(parsed.en?.description || ''),
      callToAction: String(parsed.en?.callToAction || 'What would you have done? Tell us in the comments.'),
      thematicHashtags: cleanTags(parsed.en?.thematicHashtags, ['storytime', 'cinematic', 'mystery', 'shortfilm', 'storytelling', 'fyp']),
      verifiedTrendingHashtags: [],
      trendDataSource: 'thematic_suggestions_only',
      trendNotice:
        'AI thematic hashtag suggestions (no live TikTok Creative Center API connected — verify live trends before posting).',
    },
    updatedAt: Date.now(),
  };
}
