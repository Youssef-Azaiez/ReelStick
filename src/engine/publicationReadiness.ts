// Contrôle « prêt à publier » avant Shorts / TikTok : verdict honnête et
// détaillé sur la vidéo exportée. Fonction pure, aucun réseau, aucune
// publication automatique : la décision finale reste manuelle.

import { RETENTION_FORMATS, RetentionFormatId } from './retention';

// Entrées mesurées sur l'export réel et le projet, jamais estimées ici.
export interface PublicationReadinessInput {
  formatId: RetentionFormatId;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  verifiedByFfprobe: boolean;
  includeSubtitles: boolean;
  hasPublicationPack: boolean;
  hookWordCount: number;
  hasLoop: boolean;
}

// Un contrôle unitaire : identifiant stable, libellé clair, détail actionnable.
export interface PublicationCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

// Verdict complet : prêt seulement si chaque contrôle passe.
export interface PublicationReadiness {
  formatLabel: string;
  ready: boolean;
  score: number;
  checks: PublicationCheck[];
}

// Évalue la vidéo exportée contre les règles du format choisi.
export function evaluatePublicationReadiness(
  input: PublicationReadinessInput,
): PublicationReadiness {
  // Fourchette de durée du format : TikTok 61-75 s, Court 35-50 s.
  const format = RETENTION_FORMATS[input.formatId];
  // Vertical 9:16 strict, aux deux résolutions d'export proposées.
  const isVertical916 =
    (input.width === 1080 && input.height === 1920) ||
    (input.width === 720 && input.height === 1280);

  // Chaque contrôle nomme son bloqueur en français clair quand il échoue.
  const checks: PublicationCheck[] = [
    {
      id: 'duration',
      label: `Durée ${format.rangeLabel}`,
      ok: input.durationSec >= format.minSec && input.durationSec <= format.maxSec,
      detail: `${input.durationSec.toFixed(1)} s mesurées, fourchette ${format.rangeLabel}.`,
    },
    {
      id: 'format',
      label: 'Vertical 9:16',
      ok: isVertical916,
      detail: `${input.width}×${input.height} exporté, 1080×1920 ou 720×1280 attendu.`,
    },
    {
      id: 'fps',
      label: 'Fluidité au moins 24 fps',
      ok: input.fps >= 24,
      detail: `${input.fps} fps mesurés.`,
    },
    {
      id: 'verified',
      label: 'Fichier vérifié par FFprobe',
      ok: input.verifiedByFfprobe,
      detail: input.verifiedByFfprobe
        ? 'Codecs, durée et résolution relus sur le fichier final.'
        : 'Export non vérifié : relancer l’export avant publication.',
    },
    {
      id: 'subtitles',
      label: 'Sous-titres incrustés',
      ok: input.includeSubtitles,
      detail: input.includeSubtitles
        ? 'Lisibles sans le son, SRT fourni en complément.'
        : 'Sans sous-titres, la vidéo perd les spectateurs sans son.',
    },
    {
      id: 'pack',
      label: 'Pack de publication prêt',
      ok: input.hasPublicationPack,
      detail: input.hasPublicationPack
        ? 'Titre, description et hashtags prêts à copier.'
        : 'Pack absent : préparer titre, description et hashtags.',
    },
    {
      id: 'hook',
      label: 'Accroche 6 à 9 mots',
      ok: input.hookWordCount >= 6 && input.hookWordCount <= 9,
      detail: `${input.hookWordCount} mots sur la première seconde.`,
    },
    {
      id: 'loop',
      label: 'Boucle finale présente',
      ok: input.hasLoop,
      detail: input.hasLoop
        ? 'La fin renvoie à l’accroche pour relancer la lecture.'
        : 'Sans boucle, la vidéo se termine sans relance.',
    },
  ];

  // Score = part exacte des contrôles réussis, prêt seulement à 100 %.
  const passedCount = checks.filter((check) => check.ok).length;
  return {
    formatLabel: format.label,
    ready: passedCount === checks.length,
    score: Math.round((passedCount / checks.length) * 100),
    checks,
  };
}
