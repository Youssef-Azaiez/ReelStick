// Tests des réglages par défaut du parcours Créer et du récapitulatif.
// Données locales uniquement : aucune clé, aucun appel réseau.

import assert from 'node:assert/strict';
import {
  CREATE_PROMPT_PLACEHOLDER,
  DEFAULT_CREATE_SETTINGS,
  formatGenerationSummary,
  formatTargetDuration,
} from '../src/components/createDefaults';

let passed = 0;

// Petit lanceur de test qui compte les cas réellement exécutés.
function check(name: string, run: () => void): void {
  run();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('[TEST CRÉER] Réglages par défaut et récapitulatif...');

// Le démarrage produit une vidéo française au format rétention 61-75 s.
check('défauts : prompt vide, Français seul, TikTok 61-75 s', () => {
  assert.equal(DEFAULT_CREATE_SETTINGS.prompt, '');
  assert.equal(DEFAULT_CREATE_SETTINGS.targetMinutes, 68 / 60);
  assert.equal(DEFAULT_CREATE_SETTINGS.includeFr, true);
  assert.equal(DEFAULT_CREATE_SETTINGS.includeEn, false);
});

// Le placeholder donne un exemple court sans devenir le prompt de Djo.
check('placeholder court et distinct du prompt', () => {
  assert.ok(CREATE_PROMPT_PLACEHOLDER.length > 0);
  assert.ok(CREATE_PROMPT_PLACEHOLDER.length <= 80);
  assert.notEqual(CREATE_PROMPT_PLACEHOLDER, DEFAULT_CREATE_SETTINGS.prompt);
});

// Le récapitulatif par défaut annonce la fourchette de rétention.
check('récapitulatif par défaut : 1 vidéo · Français · 61-75 s', () => {
  assert.equal(
    formatGenerationSummary(
      DEFAULT_CREATE_SETTINGS.includeFr,
      DEFAULT_CREATE_SETTINGS.includeEn,
      DEFAULT_CREATE_SETTINGS.targetMinutes,
    ),
    '1 vidéo · Français · 61-75 s',
  );
});

// English seul reste une seule vidéo, annoncée dans sa langue.
check('récapitulatif English seul', () => {
  assert.equal(formatGenerationSummary(false, true, 1), '1 vidéo · English · 1 min');
});

// Deux vidéos n'apparaissent que si les deux langues sont cochées.
check('récapitulatif deux langues explicites', () => {
  assert.equal(
    formatGenerationSummary(true, true, 2),
    '2 vidéos · Français + English · 2 min',
  );
});

// Sans langue, aucun nombre de vidéos n'est promis.
check('récapitulatif sans langue', () => {
  assert.equal(formatGenerationSummary(false, false, 0.5), 'Choisis une langue · 30 s');
});

// Le format court annonce sa fourchette 35-50 s dans le récapitulatif.
check('récapitulatif format court 35-50 s', () => {
  assert.equal(formatGenerationSummary(true, false, 42 / 60), '1 vidéo · Français · 35-50 s');
});

// Les durées personnalisées restent exactes dans le récapitulatif.
check('durée intermédiaire exacte', () => {
  assert.equal(formatTargetDuration(1.5), '1 min 30 s');
});

console.log(`[TEST CRÉER] ${passed} cas verts.`);
