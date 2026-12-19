// Tests du contrôle « prêt à publier » Shorts / TikTok.
// Fonction pure : aucun réseau, aucune clé, aucune publication.

const { evaluatePublicationReadiness } = await import('../src/engine/publicationReadiness');

let passed = 0;
// Petit lanceur qui compte les cas réellement exécutés.
function check(label: string, condition: boolean): void {
  if (!condition) throw new Error(`ÉCHEC: ${label}`);
  passed++;
  console.log(`  PASS: ${label}`);
}

console.log('[TEST PRÊT À PUBLIER] Verdict honnête avant Shorts / TikTok...');

// Cas de référence : vidéo TikTok complète et conforme.
const readyTikTok = {
  formatId: 'tiktok' as const,
  durationSec: 68.4,
  width: 1080,
  height: 1920,
  fps: 30,
  verifiedByFfprobe: true,
  includeSubtitles: true,
  hasPublicationPack: true,
  hookWordCount: 7,
  hasLoop: true,
};

// Une vidéo conforme est prête, score plein, aucun bloqueur.
const ok = evaluatePublicationReadiness(readyTikTok);
check('TikTok conforme : prêt', ok.ready === true && ok.score === 100);
check('TikTok conforme : tous les contrôles verts', ok.checks.every((c) => c.ok));

// Une durée sous la minute bloque le format TikTok monétisable.
const tooShort = evaluatePublicationReadiness({ ...readyTikTok, durationSec: 58 });
check(
  'TikTok 58 s : bloqué sur la durée',
  tooShort.ready === false && tooShort.checks.some((c) => c.id === 'duration' && !c.ok),
);

// Le format Court accepte 42 s mais refuse 55 s.
check(
  'Court 42 s : prêt',
  evaluatePublicationReadiness({ ...readyTikTok, formatId: 'short', durationSec: 42 }).ready,
);
check(
  'Court 55 s : bloqué',
  !evaluatePublicationReadiness({ ...readyTikTok, formatId: 'short', durationSec: 55 }).ready,
);

// Un export non vérifié par FFprobe ne peut pas être annoncé prêt.
check(
  'export non vérifié : bloqué',
  !evaluatePublicationReadiness({ ...readyTikTok, verifiedByFfprobe: false }).ready,
);

// Un format paysage ou une cadence trop basse bloque.
check(
  'paysage 1920×1080 : bloqué',
  !evaluatePublicationReadiness({ ...readyTikTok, width: 1920, height: 1080 }).ready,
);
check('12 fps : bloqué', !evaluatePublicationReadiness({ ...readyTikTok, fps: 12 }).ready);

// Sous-titres, pack, accroche et boucle sont chacun exigés et nommés.
for (const [label, patch, id] of [
  ['sous-titres absents', { includeSubtitles: false }, 'subtitles'],
  ['pack absent', { hasPublicationPack: false }, 'pack'],
  ['accroche 12 mots', { hookWordCount: 12 }, 'hook'],
  ['boucle absente', { hasLoop: false }, 'loop'],
] as const) {
  const verdict = evaluatePublicationReadiness({ ...readyTikTok, ...patch });
  check(
    `${label} : bloqueur nommé`,
    !verdict.ready && verdict.checks.some((c) => c.id === id && !c.ok && c.detail.length > 0),
  );
}

// Le score reflète la part de contrôles réussis, sans arrondi trompeur.
const half = evaluatePublicationReadiness({
  ...readyTikTok,
  includeSubtitles: false,
  hasPublicationPack: false,
  hasLoop: false,
  hookWordCount: 12,
});
check('score partiel cohérent', half.score === 50 && !half.ready);

console.log(`[TEST PRÊT À PUBLIER] ${passed} cas verts.`);

// Bornes exactes des fourchettes et de l'accroche, verrouillées.
for (const [label, patch, expected] of [
  ['TikTok 61 s borne basse', { durationSec: 61 }, true],
  ['TikTok 75 s borne haute', { durationSec: 75 }, true],
  ['TikTok 75,01 s', { durationSec: 75.01 }, false],
  ['Court 35 s borne basse', { formatId: 'short' as const, durationSec: 35 }, true],
  ['Court 50 s borne haute', { formatId: 'short' as const, durationSec: 50 }, true],
  ['accroche 6 mots', { hookWordCount: 6 }, true],
  ['accroche 9 mots', { hookWordCount: 9 }, true],
  ['accroche absente 0 mot', { hookWordCount: 0 }, false],
  ['720×1280 accepté', { width: 720, height: 1280 }, true],
  ['24 fps borne basse', { fps: 24 }, true],
] as const) {
  check(label, evaluatePublicationReadiness({ ...readyTikTok, ...patch }).ready === expected);
}

// Le verdict nomme le format jugé, jamais une plateforme ambiguë.
check('format nommé TikTok', ok.formatLabel.includes('TikTok'));
check(
  'format nommé Court',
  evaluatePublicationReadiness({ ...readyTikTok, formatId: 'short', durationSec: 42 })
    .formatLabel.includes('Court'),
);
console.log(`[TEST PRÊT À PUBLIER] bornes incluses, total ${passed} cas verts.`);
