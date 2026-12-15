// Formats de rétention ReelStick : la durée annoncée à Djo est une
// fourchette mesurée sur le MP4 final, pas seulement une cible de script.
// Le format TikTok dépasse une minute pour rester dans la zone monétisable,
// le format court sert aux déclinaisons Shorts et Reels de la même histoire.

export type RetentionFormatId = 'tiktok' | 'short';
export type RetentionLanguage = 'fr' | 'en';

// Description complète d'un format : fourchette, centre de calibrage et libellés.
export interface RetentionFormat {
  id: RetentionFormatId;
  label: string;
  rangeLabel: string;
  minSec: number;
  maxSec: number;
  targetSec: number;
  targetMinutes: number;
}

// Les deux formats proposés sur l'écran Créer, TikTok par défaut.
export const RETENTION_FORMATS: Record<RetentionFormatId, RetentionFormat> = {
  tiktok: {
    id: 'tiktok',
    label: 'TikTok 61-75 s',
    rangeLabel: '61-75 s',
    minSec: 61,
    maxSec: 75,
    targetSec: 68,
    targetMinutes: 68 / 60,
  },
  short: {
    id: 'short',
    label: 'Court 35-50 s',
    rangeLabel: '35-50 s',
    minSec: 35,
    maxSec: 50,
    targetSec: 42,
    targetMinutes: 42 / 60,
  },
};

// Débits de parole mesurés ou prudents, en mots par seconde, par moteur vocal.
// Piper local a été mesuré sur cette machine : français rapide, anglais un peu
// plus lent. Les moteurs cloud narrent plus lentement, d'où des scripts plus
// courts pour la même durée finale.
export const SPEECH_RATES_WORDS_PER_SEC: Record<string, Record<RetentionLanguage, number>> = {
  // Piper mesuré sur des scènes réelles du pipeline, silences de bord inclus.
  local_tts: { fr: 2.65, en: 2.8 },
  elevenlabs_tts: { fr: 2.55, en: 2.55 },
  cloudflare_aura_en: { fr: 2.6, en: 2.6 },
  gemini_tts: { fr: 2.6, en: 2.6 },
  default: { fr: 2.8, en: 2.85 },
};

// Renvoie le débit de calibrage d'un moteur vocal, avec repli prudent.
export function speechRateForProvider(
  providerId: string | undefined,
  language: RetentionLanguage,
): number {
  const rates = SPEECH_RATES_WORDS_PER_SEC[providerId || ''] || SPEECH_RATES_WORDS_PER_SEC.default;
  return rates[language];
}

// Plan de calibrage : nombre de scènes et budget de mots par langue.
export interface RetentionPlan {
  targetSec: number;
  sceneCount: number;
  audioBudgetSec: number;
  wordsFr: number;
  wordsEn: number;
  wordsPerSceneFr: number;
  wordsPerSceneEn: number;
}

// Calcule le budget de mots pour atterrir au centre de la fourchette,
// respiration entre scènes comprise, selon le débit réel du moteur vocal.
export function planRetention(params: {
  targetSec: number;
  rateFr?: number;
  rateEn?: number;
}): RetentionPlan {
  const targetSec = Math.max(20, params.targetSec);
  // Une scène toutes les 5,2 secondes environ : rythme vif, révélations
  // possibles toutes les deux scènes, soit toutes les 7 à 11 secondes.
  const sceneCount = Math.max(6, Math.min(24, Math.round(targetSec / 5.2)));
  // La respiration de 0,35 s par scène et la queue finale mangent du temps :
  // le budget audio réel est donc inférieur à la durée totale visée.
  const audioBudgetSec = Math.max(10, targetSec - sceneCount * 0.35 - 0.25);
  const rateFr = params.rateFr || SPEECH_RATES_WORDS_PER_SEC.default.fr;
  const rateEn = params.rateEn || SPEECH_RATES_WORDS_PER_SEC.default.en;
  const wordsFr = Math.round(audioBudgetSec * rateFr);
  const wordsEn = Math.round(audioBudgetSec * rateEn);
  return {
    targetSec,
    sceneCount,
    audioBudgetSec: Number(audioBudgetSec.toFixed(2)),
    wordsFr,
    wordsEn,
    wordsPerSceneFr: Number((wordsFr / sceneCount).toFixed(1)),
    wordsPerSceneEn: Number((wordsEn / sceneCount).toFixed(1)),
  };
}

// Retrouve le format de rétention correspondant à une durée cible en minutes.
export function retentionFormatForTargetMinutes(targetMinutes: number): RetentionFormat | null {
  const targetSec = targetMinutes * 60;
  if (Math.abs(targetSec - RETENTION_FORMATS.tiktok.targetSec) < 1) return RETENTION_FORMATS.tiktok;
  if (Math.abs(targetSec - RETENTION_FORMATS.short.targetSec) < 1) return RETENTION_FORMATS.short;
  return null;
}

// Vérifie qu'une durée mesurée tombe dans la fourchette annoncée.
export function isDurationInRetentionRange(format: RetentionFormat, durationSec: number): boolean {
  return durationSec >= format.minSec && durationSec <= format.maxSec;
}

// Compte les mots d'une narration, ponctuation ignorée.
export function countWords(text: string): number {
  // La ponctuation isolée (« : », « ? ») ne compte pas comme un mot parlé.
  return text
    .trim()
    .split(/\s+/)
    .filter((token) => /[a-zA-ZÀ-ÿ0-9]/.test(token)).length;
}

// Rôles narratifs de rétention, dans l'ordre, pour le format long.
export const RETENTION_ROLES_LONG = [
  'hook',
  'question',
  'reveal',
  'setup',
  'reveal',
  'obstacle',
  'reveal',
  'choice',
  'reveal',
  'escalation',
  'false_calm',
  'climax',
  'payoff',
  'loop',
] as const;

// Rôles du format court : mêmes temps forts, histoire resserrée.
export const RETENTION_ROLES_SHORT = [
  'hook',
  'question',
  'reveal',
  'obstacle',
  'reveal',
  'choice',
  'reveal',
  'payoff',
  'loop',
] as const;

export type RetentionRole = (typeof RETENTION_ROLES_LONG)[number];

// Choisit la suite de rôles selon le nombre de scènes calibré.
export function retentionRolesForSceneCount(sceneCount: number): RetentionRole[] {
  if (sceneCount === 8) {
    // Format court resserré : deux révélations, chute et boucle préservées.
    return ['hook', 'question', 'reveal', 'obstacle', 'reveal', 'choice', 'payoff', 'loop'];
  }
  if (sceneCount <= RETENTION_ROLES_SHORT.length) {
    // Même resserrée, l'histoire garde accroche, révélations, chute et boucle.
    const essential: RetentionRole[] = [
      'hook',
      'question',
      'reveal',
      'obstacle',
      'reveal',
      'choice',
      'reveal',
      'payoff',
      'loop',
    ];
    while (essential.length > Math.max(6, sceneCount)) {
      const removable = essential.findIndex(
        (role, index) => index > 1 && index < essential.length - 2 && role !== 'reveal',
      );
      if (removable < 0) break;
      essential.splice(removable, 1);
    }
    return essential;
  }
  if (sceneCount <= RETENTION_ROLES_LONG.length) {
    // On garde accroche, question, révélations, chute et boucle en priorité.
    const roles = [...RETENTION_ROLES_LONG];
    while (roles.length > sceneCount) {
      // On retire d'abord les temps morts, jamais l'enchaînement des révélations.
      const removableRoles: RetentionRole[] = ['false_calm', 'escalation', 'setup', 'obstacle', 'choice', 'climax'];
      const removable = removableRoles
        .map((candidate) => roles.indexOf(candidate))
        .find((index) => index > 1 && index < roles.length - 2) ?? -1;
      if (removable < 0) break;
      roles.splice(removable, 1);
    }
    return roles as RetentionRole[];
  }
  // Au-delà du format long, on insère des montées supplémentaires au milieu.
  const roles = [...RETENTION_ROLES_LONG] as RetentionRole[];
  while (roles.length < sceneCount) {
    roles.splice(roles.length - 3, 0, 'escalation');
  }
  return roles;
}
