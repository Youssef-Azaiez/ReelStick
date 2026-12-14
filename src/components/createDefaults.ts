// Réglages de départ du parcours Créer : une seule vidéo courte en français,
// pour qu'aucune génération coûteuse ne parte sans un choix explicite.
export const DEFAULT_CREATE_SETTINGS = {
  prompt: '',
  targetMinutes: 0.5,
  includeFr: true,
  includeEn: false,
} as const;

// Placeholder court : il montre le format attendu sans pré-remplir le prompt.
export const CREATE_PROMPT_PLACEHOLDER =
  'Ex. : un horloger découvre un passage secret sous une gare…';

// Formate une durée en minutes vers un libellé court lisible sur mobile.
export function formatTargetDuration(targetMinutes: number): string {
  // Les durées sous la minute s'affichent directement en secondes.
  if (targetMinutes < 1) {
    return `${Math.round(targetMinutes * 60)} s`;
  }
  // Les durées rondes restent en minutes, sans secondes superflues.
  const wholeMinutes = Math.floor(targetMinutes);
  const extraSeconds = Math.round((targetMinutes - wholeMinutes) * 60);
  if (extraSeconds === 0) {
    return `${wholeMinutes} min`;
  }
  // Les durées intermédiaires gardent minutes et secondes pour rester exactes.
  return `${wholeMinutes} min ${extraSeconds} s`;
}

// Récapitulatif avant génération : nombre de vidéos, langues et durée choisis.
export function formatGenerationSummary(
  includeFr: boolean,
  includeEn: boolean,
  targetMinutes: number,
): string {
  // Les langues cochées déterminent le nombre de vidéos réellement produites.
  const languages: string[] = [];
  if (includeFr) languages.push('Français');
  if (includeEn) languages.push('English');

  // Sans langue, le récapitulatif demande un choix au lieu d'annoncer une vidéo.
  if (languages.length === 0) {
    return `Choisis une langue · ${formatTargetDuration(targetMinutes)}`;
  }

  // Le libellé reste au singulier pour une vidéo et au pluriel pour deux.
  const videoLabel = languages.length === 1 ? '1 vidéo' : `${languages.length} vidéos`;
  return `${videoLabel} · ${languages.join(' + ')} · ${formatTargetDuration(targetMinutes)}`;
}
