// Mode 100 % local, sans aucune clé : storyboard déterministe construit
// depuis le prompt et décors procéduraux dessinés par le code.
// Ce mode ne remplace pas une IA créative, mais il garantit que Djo
// sort toujours avec une vidéo, même sans Groq, Cloudflare ni Gemini.

import type {
  StoryAnalysis,
  StoryBible,
  StructuredScene,
  VisualStyle,
} from '../types/story';
import { normalizeCacheKey } from './performance';

// Découpe un texte en phrases propres, prêtes à devenir des narrations.
export function splitPromptSentences(prompt: string): string[] {
  return prompt
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?…])\s+|;\s+/)
    .map((part) => part.trim().replace(/[.!?…]+$/, ''))
    .filter((part) => part.length >= 8);
}

// Extrait le sujet court du prompt pour l'injecter dans les gabarits.
function extractSubject(prompt: string): string {
  const first = splitPromptSentences(prompt)[0] || prompt.trim();
  const clean = first.replace(/^(je veux|je voudrais|fais|crée|cree|raconte|une vidéo sur|une video sur|a video about|make|create)\s+/i, '');
  return clean.slice(0, 90).trim() || 'cette histoire';
}

// Extrait quelques mots-clés visuels du prompt pour les décors.
export function extractVisualKeywords(prompt: string, max = 4): string[] {
  const stop = new Set([
    'avec', 'dans', 'pour', 'plus', 'mais', 'alors', 'cette', 'celui', 'celle',
    'video', 'vidéo', 'histoire', 'story', 'about', 'with', 'from', 'that', 'this',
  ]);
  const words = normalizeCacheKey(prompt)
    .split(' ')
    .filter((word) => word.length >= 5 && !stop.has(word));
  return [...new Set(words)].slice(0, max);
}

// Analyse locale simple : elle décrit le prompt sans rien inventer.
export function buildLocalAnalysis(synopsis: string): StoryAnalysis {
  const sentences = splitPromptSentences(synopsis);
  const subject = extractSubject(synopsis);
  return {
    genre: 'Récit vertical (mode local)',
    context: subject,
    era: 'Contemporain',
    primarySetting: subject,
    isHistoricalOrFactual: false,
    unverifiedElementsNote: 'Storyboard local construit depuis le prompt, sans vérification externe.',
    charactersSummary: ['Personnage principal stickman'],
    relationships: [],
    keyWardrobe: ['Tenue simple et lisible'],
    essentialObjects: extractVisualKeywords(synopsis),
    chronologicalEvents: sentences.length > 0 ? sentences : [subject],
    turningPoints: sentences.slice(1, 3),
    atmosphere: 'Dynamique et lisible',
    dramaticProgression: 'Accroche, montée, tournant, chute',
    conclusion: sentences[sentences.length - 1] || subject,
  };
}

// Bible visuelle locale : un personnage et un lieu stables pour toutes les scènes.
export function buildLocalBible(synopsis: string, visualStyle: VisualStyle): StoryBible {
  const subject = extractSubject(synopsis);
  return {
    visualStyle,
    colorPalette: ['#101828', '#FF4D3D', '#2EE6A8', '#FFC24D', '#F8FAFC'],
    lightingStyle: 'Lumière franche et contrastée, lisible sur mobile',
    cameraLanguage: 'Cadrage vertical 9:16, mouvements doux',
    atmosphere: 'Énergique, claire, sans zones vides',
    recurringObjects: extractVisualKeywords(synopsis),
    characters: [
      {
        characterId: 'character_001',
        name: 'Héros stickman',
        role: 'Personnage principal',
        apparentAge: 'Adulte',
        physicalAppearance: 'Silhouette stickman nette, grande tête expressive',
        face: 'Yeux expressifs, sourire lisible',
        hairstyle: 'Aucune',
        wardrobe: 'Tenue colorée simple',
        colors: ['#FF4D3D', '#101828'],
        accessories: [],
        silhouette: 'Stickman fin et dynamique',
        distinctiveFeatures: 'Contour noir épais',
      },
    ],
    locations: [
      {
        locationId: 'location_001',
        name: subject,
        architecture: 'Décor stylisé en aplats avec profondeur',
        era: 'Contemporain',
        materials: ['Aplats colorés'],
        lighting: 'Ciel dégradé et soleil ou lune visible',
        colors: ['#1B2A6B', '#2EE6A8', '#FFC24D'],
        atmosphere: 'Vivante et lisible',
        signatureObjects: extractVisualKeywords(synopsis),
      },
    ],
  };
}

// Gabarits d'arc narratif : chaque scène avance l'histoire d'un pas.
const BEATS_FR = [
  (s: string) => `Tout commence avec ${s}, et personne ne s'attend à la suite.`,
  (s: string) => `Au début, tout semble simple, presque trop simple.`,
  (s: string) => `Puis un détail change tout, et le plan déraille.`,
  (s: string) => `Notre héros doit choisir vite, sans filet de sécurité.`,
  (s: string) => `La tension monte, chaque seconde compte double.`,
  (s: string) => `Un obstacle énorme bloque la route, impossible de reculer.`,
  (s: string) => `C'est là que l'idée géniale arrive, au pire moment.`,
  (s: string) => `Tout s'accélère, et le résultat surprend tout le monde.`,
  (s: string) => `La chute arrive enfin, nette, drôle et mémorable.`,
  (s: string) => `Et voilà pourquoi ${s} reste gravé dans les mémoires.`,
];

// Même arc en anglais, phrases courtes pensées pour la voix off.
const BEATS_EN = [
  (s: string) => `It all starts with ${s}, and nobody sees what comes next.`,
  () => `At first, everything looks simple, almost too simple.`,
  () => `Then one small detail changes everything, and the plan breaks.`,
  () => `Our hero must choose fast, with no safety net at all.`,
  () => `The tension rises, and every second counts twice.`,
  () => `A huge obstacle blocks the road, with no way back.`,
  () => `That is when the brilliant idea arrives, at the worst moment.`,
  () => `Everything speeds up, and the result surprises everyone.`,
  () => `The payoff finally lands, sharp, funny and memorable.`,
  (s: string) => `And that is why ${s} sticks in everyone's memory.`,
];

// Construit le storyboard local complet, scènes FR et EN alignées.
export function buildLocalStoryboard(params: {
  synopsis: string;
  targetMinutes: number;
  visualStyle: VisualStyle;
}): {
  titleFr: string;
  titleEn: string;
  musicStyle: 'adventure' | 'quirky_tension' | 'pirate_march' | 'dramatic_pulse';
  scenes: StructuredScene[];
} {
  const subject = extractSubject(params.synopsis);
  const sentences = splitPromptSentences(params.synopsis);
  const targetSec = Math.max(15, Math.round(params.targetMinutes * 60));
  const sceneCount = Math.max(4, Math.min(40, Math.round(targetSec / 4.6)));
  const keywords = extractVisualKeywords(params.synopsis);
  const cameras = ['zoom_in', 'pan_right', 'dolly_push', 'pan_left', 'zoom_out'];

  // Les phrases du prompt d'abord, les gabarits d'arc ensuite si besoin.
  const scenes: StructuredScene[] = [];
  let runningTime = 0;
  for (let index = 0; index < sceneCount; index++) {
    const beatIndex = Math.min(
      BEATS_FR.length - 1,
      Math.floor((index / sceneCount) * BEATS_FR.length),
    );
    const fromPrompt = sentences[index];
    const narrationFr = fromPrompt
      ? `${fromPrompt.charAt(0).toUpperCase()}${fromPrompt.slice(1)}.`
      : BEATS_FR[beatIndex](subject);
    const narrationEn = BEATS_EN[beatIndex](subject);
    const words = Math.max(narrationFr.split(/\s+/).length, narrationEn.split(/\s+/).length);
    const durationSec = Number(Math.max(3.2, Math.min(6.5, words / 2.65)).toFixed(2));

    scenes.push({
      sceneId: `scene_${String(index + 1).padStart(3, '0')}`,
      sceneNumber: index + 1,
      chapterNumber: Math.floor(runningTime / 60) + 1,
      startTime: Number(runningTime.toFixed(2)),
      durationSec,
      narrationFr,
      narrationEn,
      visualDescription: `Stickman scene about ${subject}, beat ${index + 1}`,
      requiredElements: keywords.slice(0, 3),
      forbiddenElements: ['text overlay', 'watermark'],
      characters: ['character_001'],
      locationId: 'location_001',
      objects: keywords,
      mood: index === sceneCount - 1 ? 'triumphant' : 'dynamic',
      cameraShot: 'Medium shot',
      cameraMovement: cameras[index % cameras.length],
      lighting: 'Bright contrasted light',
      imagePrompt:
        `Vertical 9:16 stylized stickman cartoon scene about ${subject}, ` +
        `beat ${index + 1} of ${sceneCount}, bold shapes, rich gradient sky, ` +
        `layered background, expressive stickman hero, no text, no watermark`,
      animationPrompt: 'Smooth cinematic camera move, character reacts with energy',
      transition: 'whip_pan',
      soundEffects: ['whoosh'],
      subtitleTextFr: narrationFr,
      subtitleTextEn: narrationEn,
    });
    runningTime += durationSec;
  }

  const title = subject.charAt(0).toUpperCase() + subject.slice(1, 60);
  return { titleFr: title, titleEn: title, musicStyle: 'dramatic_pulse', scenes };
}

// Pack de publication local : titres et hashtags thématiques honnêtes.
export function buildLocalPublicationPack(params: {
  titleFr: string;
  titleEn: string;
  synopsis: string;
}): Record<string, Record<string, unknown>> {
  const tags = extractVisualKeywords(params.synopsis, 5);
  return {
    fr: {
      title: params.titleFr,
      hook: 'Tu ne devineras jamais la chute.',
      description: `${params.titleFr} — une histoire courte à regarder jusqu'au bout.`,
      callToAction: 'Dis-moi ce que tu aurais fait en commentaire.',
      thematicHashtags: ['storytime', 'stickman', 'histoire', ...tags],
    },
    en: {
      title: params.titleEn,
      hook: 'You will never guess the ending.',
      description: `${params.titleEn} — a short story worth watching to the end.`,
      callToAction: 'Tell me what you would have done in the comments.',
      thematicHashtags: ['storytime', 'stickman', 'shortfilm', ...tags],
    },
  };
}

// Idée locale quand aucune clé texte n'est configurée.
export function buildLocalIdea(topic: string, language: 'fr' | 'en'): { title: string; story: string } {
  const subject = extractSubject(topic || (language === 'fr' ? 'un horloger et un passage secret' : 'a watchmaker and a secret passage'));
  return language === 'fr'
    ? {
        title: subject.charAt(0).toUpperCase() + subject.slice(1, 60),
        story:
          `Tout commence avec ${subject}. Au début, tout semble simple. ` +
          `Puis un détail change tout et le plan déraille. Notre héros doit choisir vite, sans filet. ` +
          `La tension monte, un obstacle énorme bloque la route. C'est là que l'idée géniale arrive. ` +
          `Tout s'accélère, et la chute surprend tout le monde.`,
      }
    : {
        title: subject.charAt(0).toUpperCase() + subject.slice(1, 60),
        story:
          `It all starts with ${subject}. At first, everything looks simple. ` +
          `Then one detail changes everything and the plan breaks. Our hero must choose fast. ` +
          `The tension rises and a huge obstacle blocks the road. That is when the brilliant idea arrives. ` +
          `Everything speeds up, and the payoff surprises everyone.`,
      };
}

// Échappe le texte injecté dans un SVG pour ne jamais casser le fichier.
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Générateur pseudo-aléatoire déterministe : même prompt, même décor.
function seededRandom(seedText: string): () => number {
  let seed = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    seed ^= seedText.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  return () => {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822519);
    seed ^= seed >>> 13;
    return ((seed >>> 0) % 10000) / 10000;
  };
}

// Palettes selon le thème détecté dans le prompt.
const PALETTES: Array<{ match: RegExp; sky: [string, string]; far: string; near: string; ground: string; orb: string }> = [
  { match: /mer|ocean|bateau|pirate|plage|sea|boat|pirate|beach/, sky: ['#0B3B4F', '#2EE6A8'], far: '#146B7A', near: '#0E4D5C', ground: '#08303D', orb: '#FFC24D' },
  { match: /nuit|etoile|lune|espace|night|moon|space|star/, sky: ['#0B1026', '#3B1656'], far: '#232A52', near: '#171D3D', ground: '#0D1128', orb: '#F8FAFC' },
  { match: /ville|rue|gare|city|street|station|urban/, sky: ['#1B2A6B', '#7C5CFF'], far: '#2B3A7A', near: '#1E2A5C', ground: '#131C40', orb: '#FFC24D' },
  { match: /foret|arbre|jungle|forest|tree|nature/, sky: ['#0F3D2E', '#7BD88F'], far: '#1C5C43', near: '#14452F', ground: '#0B2E1F', orb: '#FFE9A8' },
  { match: /desert|sable|pyramide|desert|sand|pyramid/, sky: ['#7A2E0E', '#FFC24D'], far: '#B85C1E', near: '#8F4416', ground: '#5F2C0E', orb: '#FFF3C4' },
  { match: /.*/, sky: ['#1B2A6B', '#FF4D3D'], far: '#2E3A7A', near: '#1E2A5C', ground: '#111622', orb: '#FFC24D' },
];

// Dessine un décor vertical complet en SVG, sans aucun appel réseau.
// Utilisé sans fournisseur d'images : jamais d'écran vide ni de carte sombre.
export function buildProceduralSceneSvg(params: {
  prompt: string;
  narration?: string;
  sceneIndex?: number;
  includeStickman?: boolean;
}): string {
  const key = normalizeCacheKey(`${params.prompt} ${params.narration || ''}`);
  const rand = seededRandom(`${key}|${params.sceneIndex || 0}`);
  const palette = PALETTES.find((entry) => entry.match.test(key)) || PALETTES[PALETTES.length - 1];
  const orbX = 140 + Math.round(rand() * 440);
  const orbY = 180 + Math.round(rand() * 220);
  const orbR = 56 + Math.round(rand() * 36);

  // Silhouettes lointaines : montagnes ou bâtiments selon le tirage seedé.
  let farShapes = '';
  for (let i = 0; i < 6; i++) {
    const x = i * 140 - 40;
    const h = 220 + Math.round(rand() * 300);
    farShapes += `<polygon points="${x},980 ${x + 110},${980 - h} ${x + 230},980" fill="${palette.far}" opacity="0.75"/>`;
  }

  // Éléments proches : blocs et fenêtres lumineuses pour la profondeur.
  let nearShapes = '';
  for (let i = 0; i < 5; i++) {
    const x = i * 160 - 30;
    const h = 160 + Math.round(rand() * 260);
    nearShapes += `<rect x="${x}" y="${1080 - h}" width="120" height="${h}" rx="10" fill="${palette.near}"/>`;
    for (let w = 0; w < 4; w++) {
      if (rand() > 0.45) {
        nearShapes += `<rect x="${x + 18 + (w % 2) * 52}" y="${1080 - h + 26 + Math.floor(w / 2) * 64}" width="26" height="34" rx="4" fill="#FFC24D" opacity="0.9"/>`;
      }
    }
  }

  // Étoiles ou particules douces dans le ciel.
  let particles = '';
  for (let i = 0; i < 36; i++) {
    particles += `<circle cx="${Math.round(rand() * 720)}" cy="${Math.round(rand() * 760)}" r="${(1.5 + rand() * 2.5).toFixed(1)}" fill="#FFFFFF" opacity="${(0.25 + rand() * 0.6).toFixed(2)}"/>`;
  }

  // Héros stickman expressif, seulement quand le décor sert d'image finale.
  const stickman = params.includeStickman
    ? `<g stroke="#0B0F1A" stroke-width="17" stroke-linecap="round" fill="none">
        <circle cx="360" cy="880" r="62" fill="#FFFFFF"/>
        <line x1="360" y1="942" x2="360" y2="1080"/>
        <line x1="360" y1="985" x2="265" y2="1045"/>
        <line x1="360" y1="985" x2="462" y2="925"/>
        <line x1="360" y1="1080" x2="292" y2="1210"/>
        <line x1="360" y1="1080" x2="438" y2="1202"/>
      </g>
      <circle cx="338" cy="868" r="8" fill="#0B0F1A"/>
      <circle cx="384" cy="868" r="8" fill="#0B0F1A"/>
      <path d="M 332 902 Q 360 928 390 900" stroke="#0B0F1A" stroke-width="9" fill="none" stroke-linecap="round"/>
      <ellipse cx="360" cy="1232" rx="120" ry="20" fill="#000000" opacity="0.35"/>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 1280" width="720" height="1280">
  <title>${escapeXml(params.prompt.slice(0, 80))}</title>
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${palette.sky[0]}"/>
      <stop offset="1" stop-color="${palette.sky[1]}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="${palette.orb}" stop-opacity="0.85"/>
      <stop offset="1" stop-color="${palette.orb}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="720" height="1280" fill="url(#sky)"/>
  ${particles}
  <circle cx="${orbX}" cy="${orbY}" r="${orbR * 2.6}" fill="url(#glow)"/>
  <circle cx="${orbX}" cy="${orbY}" r="${orbR}" fill="${palette.orb}"/>
  ${farShapes}
  ${nearShapes}
  <rect x="0" y="1060" width="720" height="220" fill="${palette.ground}"/>
  <ellipse cx="360" cy="1075" rx="430" ry="46" fill="#FFFFFF" opacity="0.08"/>
  ${stickman}
</svg>`;
}

// Version brute du storyboard local pour l'ancien endpoint bilingue :
// mêmes champs que la réponse IA, personnages stickman inclus.
export function buildLocalDualStoryboardRaw(params: {
  story: string;
  targetMinutes: number;
  format: 'full60' | 'series';
}): Record<string, unknown> {
  const local = buildLocalStoryboard({
    synopsis: params.story,
    targetMinutes: params.targetMinutes,
    visualStyle: 'stickman_2_5d',
  });
  const pack = buildLocalPublicationPack({
    titleFr: local.titleFr,
    titleEn: local.titleEn,
    synopsis: params.story,
  });
  const costumes = ['civilian', 'worker', 'scientist', 'royal', 'pirate_red'];
  const poses = ['idle_talk', 'walking', 'holding_newspaper', 'pointing', 'smug_tea'];
  const expressions = ['determined', 'shocked', 'happy', 'smug', 'sweating'];
  return {
    titleFr: local.titleFr,
    titleEn: local.titleEn,
    captionFr: String(pack.fr.description || ''),
    captionEn: String(pack.en.description || ''),
    hashtagsFr: pack.fr.thematicHashtags,
    hashtagsEn: pack.en.thematicHashtags,
    musicStyle: local.musicStyle,
    cliffhangerFr: params.format === 'series' ? 'ABONNE-TOI POUR LA PARTIE 2' : '',
    cliffhangerEn: params.format === 'series' ? 'FOLLOW FOR PART 2' : '',
    scenes: local.scenes.map((scene, index) => ({
      beatLabelFr: `Plan ${index + 1}`,
      beatLabelEn: `Shot ${index + 1}`,
      narrationFr: scene.narrationFr,
      narrationEn: scene.narrationEn,
      visualPrompt: scene.imagePrompt,
      visualKeywords: scene.objects.join(' '),
      ambientParticles: 'dust',
      durationSec: scene.durationSec,
      environment: 'dark_dramatic',
      envVariant: 'default',
      camera: scene.cameraMovement,
      effect: index === local.scenes.length - 1 ? 'confetti_gold' : 'speed_lines',
      sfx: 'whoosh',
      partBreakAfter: false,
      prop: { type: 'none', primaryTextFr: '', primaryTextEn: '' },
      characters: [
        {
          label: 'Héros',
          costume: costumes[index % costumes.length],
          hat: 'none',
          pose: poses[index % poses.length],
          expression: expressions[index % expressions.length],
          x: 0.5,
          y: 0.78,
          scale: 1.05,
          facing: index % 2 === 0 ? 'right' : 'left',
        },
      ],
    })),
  };
}
