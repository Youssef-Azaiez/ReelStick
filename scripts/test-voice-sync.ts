// Tests de synchronisation voix / image, routage de langue et qualité d'export.
// Données synthétiques uniquement : aucune clé, aucun appel réseau.

import assert from 'node:assert/strict';
import {
  BREATHING_TAIL_SEC,
  EXPORT_FPS,
  EXPORT_QUALITY,
  FINAL_TAIL_SEC,
  XFADE_FRAMES,
  defaultVoiceForLanguage,
  languageLabel,
  narrationStyleInstruction,
  normalizeLanguageChoice,
  planVoiceSyncedTimeline,
  sceneScreenDurationSec,
  validateExportProbe,
} from '../src/engine/voiceSync';
import { buildMobileCaptionCues } from '../src/engine/subtitleEngine';
import type { VideoScene } from '../src/types/video';

let passed = 0;

// Petit lanceur de test qui compte les cas réellement exécutés.
function check(name: string, run: () => void): void {
  run();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('[TEST VOIX/IMAGE] Synchronisation, langues FR/EN, qualité export...');

// La scène dure la voix réelle plus la respiration, arrondie à l'image supérieure.
check('durée scène = voix + respiration, jamais coupée', () => {
  const duration = sceneScreenDurationSec({ audioDurationSec: 3.21 }, false);
  assert.ok(duration >= 3.21 + BREATHING_TAIL_SEC);
  assert.ok(duration < 3.21 + BREATHING_TAIL_SEC + 1 / EXPORT_FPS);
});

// Une narration longue n'est plus tronquée par un plafond arbitraire.
check('narration de 31 s non tronquée', () => {
  const duration = sceneScreenDurationSec({ audioDurationSec: 31 }, false);
  assert.ok(duration >= 31 + BREATHING_TAIL_SEC);
});

// La dernière scène garde une respiration finale un peu plus longue.
check('respiration finale de la dernière scène', () => {
  const duration = sceneScreenDurationSec({ audioDurationSec: 2 }, true);
  assert.ok(duration >= 2 + FINAL_TAIL_SEC);
});

// Sans voix, la durée de repli est utilisée et reste raisonnable.
check('repli sans narration', () => {
  assert.equal(sceneScreenDurationSec({ fallbackDurationSec: 4 }, false), 4);
  assert.ok(sceneScreenDurationSec({}, false) >= 1.5);
});

// Timeline française synthétique : débuts cumulés exacts, aucune dérive.
check('timeline FR sans dérive cumulative', () => {
  const voices = [2.4, 3.8, 1.9, 4.2];
  const { plans, totalDurationSec } = planVoiceSyncedTimeline(
    voices.map((audioDurationSec) => ({ audioDurationSec })),
    true,
  );
  let cursor = 0;
  plans.forEach((plan, index) => {
    assert.equal(plan.startSec, Number(cursor.toFixed(6)));
    assert.ok(plan.durationSec >= voices[index] + BREATHING_TAIL_SEC - 1e-9);
    assert.equal(plan.drivenByVoice, true);
    cursor += plan.durationSec;
  });
  assert.equal(totalDurationSec, Number(cursor.toFixed(6)));
});

// Timeline anglaise synthétique : mêmes règles, durées différentes du français.
check('timeline EN pilotée par ses propres voix', () => {
  const fr = planVoiceSyncedTimeline([{ audioDurationSec: 5 }], false);
  const en = planVoiceSyncedTimeline([{ audioDurationSec: 3.5 }], false);
  assert.ok(fr.totalDurationSec > en.totalDurationSec);
});

// La transition visuelle se termine quand la voix suivante commence.
check('transition terminée au début de la voix suivante', () => {
  const { plans } = planVoiceSyncedTimeline(
    [{ audioDurationSec: 3 }, { audioDurationSec: 3 }, { audioDurationSec: 3 }],
    true,
  );
  for (let i = 0; i < plans.length - 1; i += 1) {
    assert.ok(plans[i].xfadeOffsetSec !== null);
    const transitionEnd = (plans[i].xfadeOffsetSec as number) + XFADE_FRAMES / EXPORT_FPS;
    assert.ok(Math.abs(transitionEnd - plans[i + 1].startSec) < 1e-6);
    assert.equal(plans[i].segmentFrames, plans[i].frames + 2 * XFADE_FRAMES);
  }
  assert.equal(plans[plans.length - 1].xfadeOffsetSec, null);
});

// Routage de langue : ordre conservé, doublons retirés, français par défaut.
check('routage FR/EN du choix utilisateur', () => {
  assert.deepEqual(normalizeLanguageChoice(['en', 'fr', 'en']), ['en', 'fr']);
  assert.deepEqual(normalizeLanguageChoice('fr'), ['fr']);
  assert.deepEqual(normalizeLanguageChoice([]), ['fr']);
  assert.deepEqual(normalizeLanguageChoice(['xx']), ['fr']);
});

// Voix et consignes par défaut adaptées à chaque langue.
check('voix et consigne par langue', () => {
  assert.notEqual(defaultVoiceForLanguage('fr'), defaultVoiceForLanguage('en'));
  assert.match(narrationStyleInstruction('fr'), /francophone/);
  assert.match(narrationStyleInstruction('en'), /storyteller/);
  assert.equal(languageLabel('fr'), 'Français');
  assert.equal(languageLabel('en'), 'English');
});

// Réglages d'export : vertical plein format, cadence stable, encodage soigné.
check('réglages qualité 1080x1920', () => {
  assert.equal(EXPORT_QUALITY.width1080, 1080);
  assert.equal(EXPORT_QUALITY.height1080, 1920);
  assert.equal(EXPORT_QUALITY.fps, 30);
  assert.ok(EXPORT_QUALITY.masterCrf <= 18);
  assert.ok(EXPORT_QUALITY.musicVolumeFactor < 1);
});

// Contrôle qualité : un fichier conforme passe, une dérive est rejetée.
check('contrôle qualité du fichier exporté', () => {
  const good = validateExportProbe(
    {
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 12.4,
      audioDurationSec: 12.4,
      hasAudioStream: true,
      codecVideo: 'h264',
      codecAudio: 'aac',
    },
    { width: 1080, height: 1920, durationSec: 12.4 },
  );
  assert.equal(good.valid, true);
  const drifted = validateExportProbe(
    {
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 11.1,
      audioDurationSec: 11.1,
      hasAudioStream: true,
      codecVideo: 'h264',
      codecAudio: 'aac',
    },
    { width: 1080, height: 1920, durationSec: 12.4 },
  );
  assert.equal(drifted.valid, false);
  assert.ok(drifted.problems.length > 0);
});

// Sous-titres : les cues restent dans leur scène et suivent la voix de la langue.
check('sous-titres FR et EN dans les bornes de scène', () => {
  const scene = {
    id: 'scene-1',
    narration: 'Le chat regarde la lune ce soir',
    localized: {
      fr: { narration: 'Le chat regarde la lune ce soir', audioDurationSec: 2.4 },
      en: { narration: 'The cat watches the moon tonight', audioDurationSec: 2.1 },
    },
  } as unknown as VideoScene;
  for (const language of ['fr', 'en'] as const) {
    const cues = buildMobileCaptionCues(
      [{ startSec: 5, durationSec: 2.75, scene }],
      language,
    );
    assert.ok(cues.length > 0);
    for (const cue of cues) {
      assert.ok(cue.startSec >= 5);
      assert.ok(cue.endSec <= 7.75 + 1e-9);
      assert.ok(cue.endSec > cue.startSec);
    }
  }
});

console.log(`ALL VOICE-SYNC TESTS PASSED (${passed} cas).`);
