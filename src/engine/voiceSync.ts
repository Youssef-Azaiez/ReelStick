// Synchronisation voix / image et réglages d'export partagés par tout le pipeline.
// Règle centrale : la durée réelle de la narration d'une scène pilote la durée
// de cette scène à l'écran, jamais l'inverse, pour que la voix suive l'image.

export type VideoLanguageCode = 'fr' | 'en';

// Constantes de rythme : 30 images par seconde, courte respiration après chaque
// narration, transition visuelle qui se termine quand la voix suivante démarre.
export const EXPORT_FPS = 30;
export const BREATHING_TAIL_SEC = 0.35;
export const FINAL_TAIL_SEC = 0.6;
export const XFADE_FRAMES = 7;

// Réglages d'encodage qualité : vertical plein format, encodage soigné en deux
// passes maîtrisées (segments puis master), voix devant et musique en dessous.
export const EXPORT_QUALITY = {
  width1080: 1080,
  height1080: 1920,
  width720: 720,
  height720: 1280,
  fps: EXPORT_FPS,
  segmentCrf: 17,
  segmentPreset: 'ultrafast',
  masterCrf: 18,
  masterPreset: 'veryfast',
  audioBitrate: '192k',
  voiceLoudnessLufs: -15,
  musicVolumeFactor: 0.7,
} as const;

// Entrée minimale d'une scène pour planifier la timeline d'une langue donnée.
export interface SceneTimingInput {
  // Durée réelle mesurée de la narration dans la langue exportée, si elle existe.
  audioDurationSec?: number;
  // Durée de repli quand la scène n'a pas de narration (silence, carte titre).
  fallbackDurationSec?: number;
}

// Plan temporel verrouillé sur la grille d'images pour une scène.
export interface SceneTimingPlan {
  index: number;
  startSec: number;
  durationSec: number;
  frames: number;
  // Images à rendre pour le segment, transition sortante comprise.
  segmentFrames: number;
  // Début de la transition vers la scène suivante, ou null pour la dernière.
  xfadeOffsetSec: number | null;
  // Vrai si la durée vient de la voix réelle plutôt que du repli.
  drivenByVoice: boolean;
}

// Arrondit une durée au nombre entier d'images supérieur pour ne jamais couper la voix.
function framesForDuration(durationSec: number): number {
  return Math.max(1, Math.ceil(durationSec * EXPORT_FPS - 1e-9));
}

// Calcule la durée d'écran d'une scène : narration réelle plus respiration constante.
// Aucun plafond ne tronque la narration ; seule une borne de sécurité très large
// protège contre une durée aberrante renvoyée par un fournisseur.
export function sceneScreenDurationSec(input: SceneTimingInput, isLast: boolean): number {
  const tail = isLast ? FINAL_TAIL_SEC : BREATHING_TAIL_SEC;
  const audio = Number(input.audioDurationSec);
  if (Number.isFinite(audio) && audio > 0) {
    const safeAudio = Math.min(audio, 120);
    return framesForDuration(safeAudio + tail) / EXPORT_FPS;
  }
  const fallback = Number(input.fallbackDurationSec);
  const base = Number.isFinite(fallback) && fallback > 0 ? fallback : 4;
  return framesForDuration(Math.max(1.5, Math.min(base, 120))) / EXPORT_FPS;
}

// Construit la timeline complète d'une langue : débuts cumulés sans dérive,
// chaque scène dure exactement sa narration plus la respiration, et la transition
// visuelle se termine à l'instant où la voix de la scène suivante commence.
export function planVoiceSyncedTimeline(
  scenes: SceneTimingInput[],
  useXfade: boolean,
): { plans: SceneTimingPlan[]; totalDurationSec: number } {
  const durations = scenes.map((scene, index) =>
    sceneScreenDurationSec(scene, index === scenes.length - 1),
  );
  let cursor = 0;
  const plans = scenes.map((scene, index) => {
    const durationSec = durations[index];
    const frames = Math.round(durationSec * EXPORT_FPS);
    const isLast = index === scenes.length - 1;
    const startSec = cursor;
    cursor += durationSec;
    // Le segment non final est rendu plus long de deux fois la transition :
    // la transition démarre avant la fin de scène et se termine pile au début
    // de la scène suivante, sans raccourcir la durée totale.
    const segmentFrames = useXfade && !isLast ? frames + 2 * XFADE_FRAMES : frames;
    const xfadeOffsetSec =
      useXfade && !isLast ? startSec + durationSec - XFADE_FRAMES / EXPORT_FPS : null;
    return {
      index,
      startSec: Number(startSec.toFixed(6)),
      durationSec,
      frames,
      segmentFrames,
      xfadeOffsetSec: xfadeOffsetSec === null ? null : Number(xfadeOffsetSec.toFixed(6)),
      drivenByVoice: Number(scene.audioDurationSec) > 0,
    };
  });
  return { plans, totalDurationSec: Number(cursor.toFixed(6)) };
}

// Normalise le choix de langue de l'utilisateur en liste ordonnée sans doublon,
// avec le français par défaut quand rien de valide n'est demandé.
export function normalizeLanguageChoice(input: unknown): VideoLanguageCode[] {
  const values = Array.isArray(input) ? input : [input];
  const languages: VideoLanguageCode[] = [];
  for (const value of values) {
    const code = String(value || '').trim().toLowerCase();
    if ((code === 'fr' || code === 'en') && !languages.includes(code)) {
      languages.push(code);
    }
  }
  return languages.length > 0 ? languages : ['fr'];
}

// Voix par défaut selon la langue quand l'utilisateur n'en a pas choisi :
// claire et chaleureuse en français, énergique en anglais.
export function defaultVoiceForLanguage(language: VideoLanguageCode): string {
  return language === 'fr' ? 'Kore' : 'Fenrir';
}

// Consigne de narration adaptée à la langue, utilisée par les fournisseurs de voix.
export function narrationStyleInstruction(language: VideoLanguageCode): string {
  return language === 'fr'
    ? 'Narrateur francophone cinématographique et captivant, articulation nette, rythme naturel adapté au récit, sans silence superflu au début ni à la fin.'
    : 'Expressive cinematic storyteller, natural pacing, crisp articulation, engaging narrative cadence, zero dead air at start or end.';
}

// Libellé court et clair de la langue pour l'interface en français.
export function languageLabel(language: VideoLanguageCode): string {
  return language === 'fr' ? 'Français' : 'English';
}

// Contrôle qualité automatique du fichier exporté : format vertical exact,
// cadence stable, durée conforme à la timeline voix et piste audio complète.
export function validateExportProbe(
  probe: {
    width: number;
    height: number;
    fps: number;
    durationSec: number;
    audioDurationSec: number;
    hasAudioStream: boolean;
    codecVideo: string;
    codecAudio: string;
  },
  expected: { width: number; height: number; durationSec: number },
): { valid: boolean; problems: string[] } {
  const problems: string[] = [];
  if (probe.codecVideo !== 'h264') problems.push(`codec vidéo ${probe.codecVideo || 'absent'}`);
  if (probe.width !== expected.width || probe.height !== expected.height) {
    problems.push(`résolution ${probe.width}x${probe.height} au lieu de ${expected.width}x${expected.height}`);
  }
  if (Math.abs(probe.fps - EXPORT_FPS) > 0.6) problems.push(`cadence ${probe.fps} fps`);
  if (!probe.hasAudioStream || probe.codecAudio !== 'aac') {
    problems.push(`piste audio ${probe.codecAudio || 'absente'}`);
  }
  if (Math.abs(probe.durationSec - expected.durationSec) > 0.25) {
    problems.push(
      `durée ${probe.durationSec}s au lieu de ${expected.durationSec.toFixed(2)}s (dérive voix/image)`,
    );
  }
  if (probe.audioDurationSec < probe.durationSec - 0.25) {
    problems.push(`audio plus court que la vidéo (${probe.audioDurationSec}s < ${probe.durationSec}s)`);
  }
  return { valid: problems.length === 0, problems };
}
