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
// Calibrage rétention : formats, débits vocaux et rôles narratifs.
import {
  countWords,
  planRetention,
  retentionRolesForSceneCount,
  SPEECH_RATES_WORDS_PER_SEC,
  type RetentionRole,
} from './retention';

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

// Structure de rétention locale : accroche courte, question ouverte,
// révélations régulières, montée, chute, puis boucle sur l'accroche.
// Chaque rôle a un texte cœur et une extension : on ajoute l'extension
// seulement si le débit du moteur vocal demande plus de mots par scène,
// pour atterrir dans la fourchette de durée annoncée à Djo.

interface RetentionBeat {
  frCore: string;
  frExt: string;
  enCore: string;
  enExt: string;
  visual: string;
  mood: string;
}

// Construit l'accroche de 6 à 9 mots à partir du mot-clé du prompt.
export function buildRetentionHook(keyword: string): { fr: string; en: string } {
  const clean = (keyword || 'secret').replace(/[^a-zA-ZÀ-ÿ0-9-]/g, '') || 'secret';
  // Article français correct devant voyelle ou h muet.
  const article = /^[aeiouyhàâäéèêëîïôöùûü]/i.test(clean) ? 'Cet' : 'Ce';
  return {
    fr: `${article} ${clean} cachait un secret impossible`,
    en: `This ${clean} hid an impossible secret`,
  };
}

// Gabarits par rôle de rétention, révélations numérotées qui se succèdent.
function retentionBeat(
  role: RetentionRole,
  revealIndex: number,
  hook: { fr: string; en: string },
  keyword: string,
): RetentionBeat {
  // Les révélations tournent sur quatre formulations pour ne pas se répéter.
  const reveals: RetentionBeat[] = [
    {
      frCore: 'Premier détail troublant : quelque chose ne colle pas du tout ici.',
      frExt: "Et ce n'est pas un hasard.",
      enCore: 'First unsettling detail: something here does not add up at all.',
      enExt: 'And it is no accident.',
      visual: 'a glowing clue object oversized in the foreground, hero staring, tilted horizon',
      mood: 'mysterious',
    },
    {
      frCore: 'Deuxième révélation : le plan prévu était faux depuis le départ.',
      frExt: 'Tout doit être repensé, vite.',
      enCore: 'Second revelation: the original plan was wrong from the start.',
      enExt: 'Everything must change, fast.',
      visual: 'a map tearing in half, arrows pointing the wrong way, dramatic light',
      mood: 'tense',
    },
    {
      frCore: 'Troisième choc : la personne de confiance cachait le vrai secret.',
      frExt: 'Le piège se referme doucement.',
      enCore: 'Third shock: the trusted person was hiding the real secret.',
      enExt: 'The trap is closing slowly.',
      visual: 'a shadowy figure behind a door holding a glowing key, hero frozen',
      mood: 'shocked',
    },
    {
      frCore: 'Dernier indice : la solution était visible depuis la première seconde.',
      frExt: "Personne ne l'avait vraiment regardée.",
      enCore: 'Final clue: the solution was visible from the first second.',
      enExt: 'Nobody had truly looked at it.',
      visual: 'a bright beam of light revealing a hidden symbol on the wall',
      mood: 'revelation',
    },
  ];
  switch (role) {
    case 'hook':
      return {
        frCore: `${hook.fr}. Et ce n'est que le début.`,
        frExt: "Personne n'ose encore respirer.",
        enCore: `${hook.en}. And that is only the beginning.`,
        enExt: 'Nobody dares breathe yet.',
        visual:
          'surreal strange opening frame, giant glowing door floating above the ground, ' +
          'tilted horizon, oversized key object, tiny hero looking up in shock',
        mood: 'shocked',
      };
    case 'question':
      return {
        frCore: 'Mais comment est-ce possible, et qui a caché la vérité ici ?',
        frExt: 'La réponse va tout changer.',
        enCore: 'But how is that possible, and who hid the truth here?',
        enExt: 'The answer changes everything.',
        visual: 'hero scratching head under a huge glowing question-shaped shadow, no text',
        mood: 'curious',
      };
    case 'setup':
      return {
        frCore: `Tout commence simplement, près de ${/^[aeiouyhàâäéèêëîïôöùûü]/i.test(keyword) ? 'cet' : 'ce'} ${keyword}, un jour ordinaire.`,
        frExt: 'Rien ne laisse prévoir la suite.',
        enCore: `It starts simply, near this ${keyword}, on an ordinary day.`,
        enExt: 'Nothing hints at what follows.',
        visual: 'calm ordinary place at sunrise, hero walking in unaware',
        mood: 'calm',
      };
    case 'reveal':
      return reveals[Math.min(revealIndex, reveals.length - 1)];
    case 'obstacle':
      return {
        frCore: 'Soudain, un obstacle énorme bloque tout, et reculer devient impossible.',
        frExt: 'Le temps presse vraiment maintenant.',
        enCore: 'Suddenly, a huge obstacle blocks everything, and retreat becomes impossible.',
        enExt: 'Time is running out now.',
        visual: 'a massive wall rising in front of the hero, dust and dramatic shadows',
        mood: 'tense',
      };
    case 'choice':
      return {
        frCore: 'Il faut choisir maintenant : risquer gros, ou tout perdre doucement.',
        frExt: "Aucune option n'est sans danger.",
        enCore: 'Now comes the choice: risk everything, or lose it all slowly.',
        enExt: 'No option is truly safe.',
        visual: 'two glowing paths splitting left and right, hero hesitating in the middle',
        mood: 'dramatic',
      };
    case 'escalation':
      return {
        frCore: 'La tension explose, chaque seconde devient plus lourde que la précédente.',
        frExt: 'Le moindre faux pas coûtera cher.',
        enCore: 'Tension explodes, and every second feels heavier than the last.',
        enExt: 'One wrong move costs everything.',
        visual: 'speed lines, hero running, storm clouds gathering fast overhead',
        mood: 'intense',
      };
    case 'false_calm':
      return {
        frCore: 'Pendant un instant, tout semble enfin réglé, presque trop facilement.',
        frExt: "C'est exactement là que ça casse.",
        enCore: 'For one moment, everything finally seems solved, almost too easily.',
        enExt: 'That is exactly where it breaks.',
        visual: 'peaceful golden light, hero smiling, a crack appearing in the ground',
        mood: 'false_calm',
      };
    case 'climax':
      return {
        frCore: 'Alors le héros tente le geste impossible, devant tout le monde.',
        frExt: 'Le silence devient assourdissant partout.',
        enCore: 'Then the hero attempts the impossible move, in front of everyone.',
        enExt: 'The silence becomes deafening everywhere.',
        visual: 'hero leaping toward a glowing portal, crowd silhouettes watching',
        mood: 'climax',
      };
    case 'payoff':
      return {
        frCore: 'Et là, la vérité éclate : tout avait un sens depuis le début.',
        frExt: 'Tout le monde reste bouche bée.',
        enCore: 'Then the truth explodes: everything made sense from the very beginning.',
        enExt: 'Everyone is left speechless.',
        visual: 'burst of golden light, confetti, hero triumphant with arms raised',
        mood: 'triumphant',
      };
    case 'loop':
    default:
      return {
        frCore: `${hook.fr}. Maintenant, tu sais pourquoi.`,
        frExt: "Et l'histoire peut recommencer, encore plus fort.",
        enCore: `${hook.en}. Now you know why.`,
        enExt: 'And the story can start again.',
        visual: 'same surreal glowing door as the opening frame, hero smiling at camera',
        mood: 'triumphant',
      };
  }
}

// Petites queues de phrase pour ajuster finement le budget de mots
// quand l'extension complète dépasserait la durée annoncée.
const NARRATION_TAILS: Record<'fr' | 'en', string[][]> = {
  fr: [
    ['Écoute bien.', 'Regarde bien.', 'Retiens ça.'],
    ['La suite compte.', 'Rien ne sera pareil.', 'Le pire arrive.'],
    ['Regarde bien la suite.', 'Écoute bien la suite.', 'La vérité approche vite.'],
    ['Et ce détail compte vraiment.', 'Et rien ne sera plus pareil.', 'La suite va tout changer.'],
    ['Et ce détail va tout changer.', 'Et la vérité approche très vite.', 'Et le pire reste à venir.'],
  ],
  en: [
    ['Listen closely.', 'Watch closely.', 'Remember this.'],
    ['What follows matters.', 'Nothing stays the same.', 'The worst is coming.'],
    ['Watch what follows.', 'Listen to what follows.', 'The truth is coming.'],
    ['Watch what happens next.', 'And this detail matters.', 'Nothing will stay the same.'],
    ['And this detail matters most.', 'And the truth is coming fast.', 'And the worst is still ahead.'],
  ],
};

// Choisit cœur, cœur plus extension, ou cœur plus petite queue selon
// le budget de mots visé, pour atterrir dans la fourchette annoncée.
function fitNarration(
  core: string,
  ext: string,
  targetWords: number,
  language: 'fr' | 'en',
  role: RetentionRole,
): string {
  // L'extension complète part si elle rapproche du budget sans le dépasser fort.
  if (countWords(core) + countWords(ext) <= targetWords + 1) {
    return `${core} ${ext}`;
  }
  // Sinon, une queue courte comble juste le déficit de mots restant.
  const deficit = Math.round(targetWords - countWords(core));
  if (deficit >= 2) {
    const tails = NARRATION_TAILS[language][Math.min(deficit, 6) - 2];
    // Queue choisie par rôle, pas par position : la version courte garde
    // exactement les mêmes narrations partagées que la version longue.
    const seed = [...role].reduce((total, char) => total + char.charCodeAt(0), 0);
    return `${core} ${tails[seed % tails.length]}`;
  }
  return core;
}

// Construit le storyboard local de rétention, scènes FR et EN alignées,
// calibré sur le débit du moteur vocal pour viser la durée annoncée.
export function buildLocalStoryboard(params: {
  synopsis: string;
  targetMinutes: number;
  visualStyle: VisualStyle;
  rateFr?: number;
  rateEn?: number;
}): {
  titleFr: string;
  titleEn: string;
  musicStyle: 'adventure' | 'quirky_tension' | 'pirate_march' | 'dramatic_pulse';
  scenes: StructuredScene[];
} {
  const subject = extractSubject(params.synopsis);
  const keywords = extractVisualKeywords(params.synopsis);
  const keyword = keywords[0] || 'secret';
  const hook = buildRetentionHook(keyword);
  const targetSec = Math.max(20, Math.round(params.targetMinutes * 60));
  const plan = planRetention({
    targetSec,
    rateFr: params.rateFr,
    rateEn: params.rateEn,
  });
  const roles = retentionRolesForSceneCount(plan.sceneCount);
  const cameras = ['zoom_in', 'pan_right', 'dolly_push', 'pan_left', 'zoom_out'];

  // Chaque rôle produit une scène ; les rôles partagés entre version longue
  // et version courte gardent exactement le même texte, donc le cache voix
  // et image réutilise les appels déjà faits.
  const scenes: StructuredScene[] = [];
  let runningTime = 0;
  let revealIndex = 0;
  roles.forEach((role, index) => {
    const beat = retentionBeat(role, revealIndex, hook, keyword);
    if (role === 'reveal') revealIndex += 1;
    const narrationFr = fitNarration(beat.frCore, beat.frExt, plan.wordsPerSceneFr, 'fr', role);
    const narrationEn = fitNarration(beat.enCore, beat.enExt, plan.wordsPerSceneEn, 'en', role);
    // Durée estimée au débit du moteur, respiration comprise.
    const rateFr = params.rateFr || SPEECH_RATES_WORDS_PER_SEC.default.fr;
    const rateEn = params.rateEn || SPEECH_RATES_WORDS_PER_SEC.default.en;
    const durationSec = Number(
      (
        Math.max(countWords(narrationFr) / rateFr, countWords(narrationEn) / rateEn) + 0.35
      ).toFixed(2),
    );

    scenes.push({
      sceneId: `scene_${String(index + 1).padStart(3, '0')}`,
      sceneNumber: index + 1,
      chapterNumber: 1,
      startTime: Number(runningTime.toFixed(2)),
      durationSec,
      narrationFr,
      narrationEn,
      visualDescription: `Stickman retention scene (${role}) about ${subject}: ${beat.visual}`,
      requiredElements: keywords.slice(0, 3),
      forbiddenElements: ['text overlay', 'watermark'],
      characters: ['character_001'],
      locationId: 'location_001',
      objects: keywords,
      mood: beat.mood,
      cameraShot: index === 0 ? 'Extreme wide surreal shot' : 'Medium shot',
      cameraMovement: cameras[index % cameras.length],
      lighting: 'Bright contrasted light',
      imagePrompt:
        `Vertical 9:16 stylized stickman cartoon scene, retention beat ${role}, ` +
        `${beat.visual}, story about ${subject}, bold shapes, rich gradient sky, ` +
        `layered background, expressive stickman hero, no text, no watermark`,
      animationPrompt: 'Smooth cinematic camera move, character reacts with energy',
      transition: 'whip_pan',
      soundEffects: [role === 'reveal' || role === 'payoff' ? 'dramatic_hit' : 'whoosh'],
      subtitleTextFr: narrationFr,
      subtitleTextEn: narrationEn,
      // L'accroche ne vit que sur la première scène, en très gros à l'écran.
      hookTextFr: index === 0 ? hook.fr : undefined,
      hookTextEn: index === 0 ? hook.en : undefined,
      retentionRole: role,
    });
    runningTime += durationSec;
  });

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
  // Première seconde : décor étrange et intrigant pour arrêter le scroll.
  hook?: boolean;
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

  // Première image étrange : porte lumineuse géante flottante, anneau
  // incliné et ombre démesurée, pour créer une question immédiate.
  const hookShapes = params.hook
    ? `<g transform="rotate(-6 360 520)">
        <rect x="235" y="215" width="250" height="560" rx="125" fill="#0B0F1A" opacity="0.88"/>
        <rect x="262" y="242" width="196" height="506" rx="98" fill="#FFC24D"/>
        <rect x="292" y="272" width="136" height="446" rx="68" fill="#FFF3C4"/>
        <circle cx="425" cy="505" r="17" fill="#0B0F1A"/>
      </g>
      <ellipse cx="360" cy="835" rx="265" ry="42" fill="#000000" opacity="0.42"/>
      <circle cx="360" cy="520" r="330" fill="none" stroke="#FFFFFF" stroke-width="10" stroke-dasharray="28 22" opacity="0.55"/>`
    : '';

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
  ${hookShapes}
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
      hookTextFr: scene.hookTextFr || '',
      hookTextEn: scene.hookTextEn || '',
      retentionRole: scene.retentionRole || '',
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
