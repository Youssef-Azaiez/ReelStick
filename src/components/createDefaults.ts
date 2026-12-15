// Réglages de départ du parcours Créer : une seule vidéo française au
// format rétention TikTok 61-75 s, pour dépasser la minute monétisable
// sans jamais générer deux vidéos ni un coût en surprise.
import {
  RETENTION_FORMATS,
  retentionFormatForTargetMinutes,
} from '../engine/retention';

export const DEFAULT_CREATE_SETTINGS = {
  prompt: '',
  // Format principal de rétention : 61 à 75 secondes, centre 68 s.
  targetMinutes: RETENTION_FORMATS.tiktok.targetMinutes,
  includeFr: true,
  includeEn: false,
} as const;

// Placeholder court : il montre le format attendu sans pré-remplir le prompt.
export const CREATE_PROMPT_PLACEHOLDER =
  'Ex. : un horloger découvre un passage secret sous une gare…';

// Durées libres rangées dans Options : elles ne concurrencent plus les
// deux cartes format visibles sur l'écran Créer.
export const CUSTOM_DURATION_PRESETS = [0.5, 1, 2, 3, 5] as const;

// Étiquette unique du bloc de durées libres dans Options.
export const CUSTOM_DURATION_LABEL = 'Durée personnalisée';

// Le format de rétention actif dépend aussi de la source du choix : une
// durée libre choisie dans Options désactive les cartes format, même si
// sa valeur tombe par hasard dans une fourchette de rétention.
export function getActiveRetentionFormatId(
  targetMinutes: number,
  customDurationSelected: boolean,
): 'tiktok' | 'short' | null {
  // Une durée personnalisée remplace toujours le format de rétention.
  if (customDurationSelected) return null;
  // Sinon, la durée cible détermine la carte format active.
  return retentionFormatForTargetMinutes(targetMinutes)?.id ?? null;
}

// Formate une durée en minutes vers un libellé court lisible sur mobile.
// Les formats de rétention affichent leur fourchette annoncée, pas un
// chiffre unique que la voix réelle pourrait démentir de quelques secondes.
export function formatTargetDuration(targetMinutes: number): string {
  // Fourchette de rétention quand la durée cible est un format connu.
  const retention = retentionFormatForTargetMinutes(targetMinutes);
  if (retention) return retention.rangeLabel;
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
