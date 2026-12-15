// Tests du lot rétention 61-75 s et de la voix ElevenLabs simulée.
// Aucune vraie clé, aucun appel réseau réel : fetch est remplacé localement.

import fs from 'fs';
import os from 'os';
import path from 'path';

// Environnement propre avant tout import qui lit les variables serveur.
for (const key of [
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'ELEVENLABS_API_KEY',
  'ELEVENLABS_VOICE_ID',
  'ELEVENLABS_VOICE_ID_FR',
  'ELEVENLABS_VOICE_ID_EN',
  'LOCAL_TTS_COMMAND_JSON',
  'LOCAL_TTS_MODEL_FR',
  'LOCAL_TTS_MODEL_EN',
]) {
  delete process.env[key];
}

const { buildLocalStoryboard } = await import('../src/engine/localMode');
const {
  RETENTION_FORMATS,
  countWords,
  isDurationInRetentionRange,
  planRetention,
  speechRateForProvider,
} = await import('../src/engine/retention');
const { generateTikTokAssSubtitles, buildMobileCaptionCues } = await import(
  '../src/engine/subtitleEngine'
);
const { getVoiceProviderChain } = await import('../src/engine/videoGenerationEngine');
const { ElevenLabsVoiceProvider, analyzeWavBufferServer } = await import(
  '../src/providers/voices/voiceProviders'
);
const { LocalVoiceProvider } = await import('../src/providers/voices/localVoiceProvider');

let passed = 0;
// Petit lanceur qui compte les cas réellement exécutés.
function check(label: string, condition: boolean): void {
  if (!condition) throw new Error(`ÉCHEC: ${label}`);
  passed++;
  console.log(`  PASS: ${label}`);
}

console.log('[TEST RÉTENTION] Formats, structure, calibrage, ElevenLabs simulé...');

const prompt =
  'Un horloger découvre un passage secret sous une gare. Il descend avec une lampe et trouve une horloge géante arrêtée depuis cent ans.';

// Durée estimée d'un storyboard au débit du moteur, respirations comprises.
function estimatedDuration(
  scenes: ReturnType<typeof buildLocalStoryboard>['scenes'],
  language: 'fr' | 'en',
  rate: number,
): number {
  const words = scenes.reduce(
    (total, scene) =>
      total + countWords(language === 'fr' ? scene.narrationFr : scene.narrationEn),
    0,
  );
  return words / rate + scenes.length * 0.35 + 0.25;
}

// Les deux formats annoncés existent avec leurs fourchettes exactes.
check(
  'formats 61-75 s et 35-50 s définis',
  RETENTION_FORMATS.tiktok.minSec === 61 &&
    RETENTION_FORMATS.tiktok.maxSec === 75 &&
    RETENTION_FORMATS.short.minSec === 35 &&
    RETENTION_FORMATS.short.maxSec === 50,
);

// Calibrage Piper et ElevenLabs : estimation dans la fourchette, FR et EN.
for (const format of [RETENTION_FORMATS.tiktok, RETENTION_FORMATS.short]) {
  for (const provider of ['local_tts', 'elevenlabs_tts']) {
    const rateFr = speechRateForProvider(provider, 'fr');
    const rateEn = speechRateForProvider(provider, 'en');
    const storyboard = buildLocalStoryboard({
      synopsis: prompt,
      targetMinutes: format.targetMinutes,
      visualStyle: 'stickman_2_5d',
      rateFr,
      rateEn,
    });
    const plan = planRetention({ targetSec: format.targetSec, rateFr, rateEn });
    check(
      `${format.id} ${provider} : ${storyboard.scenes.length} scènes calibrées`,
      storyboard.scenes.length === plan.sceneCount,
    );
    check(
      `${format.id} ${provider} FR estimé dans ${format.rangeLabel}`,
      isDurationInRetentionRange(format, estimatedDuration(storyboard.scenes, 'fr', rateFr)),
    );
    check(
      `${format.id} ${provider} EN estimé dans ${format.rangeLabel}`,
      isDurationInRetentionRange(format, estimatedDuration(storyboard.scenes, 'en', rateEn)),
    );
  }
}

// Structure de rétention du format long, dans les deux langues.
const long = buildLocalStoryboard({
  synopsis: prompt,
  targetMinutes: RETENTION_FORMATS.tiktok.targetMinutes,
  visualStyle: 'stickman_2_5d',
  rateFr: speechRateForProvider('local_tts', 'fr'),
  rateEn: speechRateForProvider('local_tts', 'en'),
});
const hookFr = long.scenes[0].hookTextFr || '';
const hookEn = long.scenes[0].hookTextEn || '';
check(
  'accroche 6 à 9 mots en FR et EN',
  countWords(hookFr) >= 6 && countWords(hookFr) <= 9 &&
    countWords(hookEn) >= 6 && countWords(hookEn) <= 9,
);
check(
  'question ouverte en deuxième scène',
  long.scenes[1].retentionRole === 'question' &&
    long.scenes[1].narrationFr.includes('?') &&
    long.scenes[1].narrationEn.includes('?'),
);
const revealStarts = long.scenes
  .filter((scene) => scene.retentionRole === 'reveal')
  .map((scene) => scene.startTime);
check(
  'au moins trois révélations espacées de 7 à 12 secondes',
  revealStarts.length >= 3 &&
    revealStarts.every(
      (start, index) => index === 0 || (start - revealStarts[index - 1] >= 7 && start - revealStarts[index - 1] <= 12),
    ),
);
check(
  'boucle finale qui répète exactement l’accroche',
  long.scenes[long.scenes.length - 1].retentionRole === 'loop' &&
    long.scenes[long.scenes.length - 1].narrationFr.startsWith(hookFr) &&
    long.scenes[long.scenes.length - 1].narrationEn.startsWith(hookEn),
);

// Même histoire, deux durées : les narrations partagées sont identiques,
// donc voix et visuels déjà produits sont réutilisés par le cache.
const short = buildLocalStoryboard({
  synopsis: prompt,
  targetMinutes: RETENTION_FORMATS.short.targetMinutes,
  visualStyle: 'stickman_2_5d',
  rateFr: speechRateForProvider('local_tts', 'fr'),
  rateEn: speechRateForProvider('local_tts', 'en'),
});
const longNarrations = new Set(long.scenes.map((scene) => scene.narrationFr));
check(
  'version courte : narrations partagées avec la version longue',
  short.scenes.every((scene) => longNarrations.has(scene.narrationFr)),
);

// Accroche en très gros dans les sous-titres ASS de la première seconde.
const ass = generateTikTokAssSubtitles(
  long.scenes.map((scene) => ({
    startSec: scene.startTime,
    durationSec: scene.durationSec,
    scene: {
      narration: scene.narrationFr,
      hookTextFr: scene.hookTextFr,
      hookTextEn: scene.hookTextEn,
      localized: { fr: { narration: scene.narrationFr } },
    } as never,
  })),
  'fr',
  'karaoke_gold',
);
check(
  'accroche ASS en style Hook dès la première seconde',
  ass.includes('Style: Hook') && ass.includes(',Hook,,') && ass.toUpperCase().includes('SECRET') && ass.toUpperCase().includes('IMPOSSIBLE'),
);

// WAV de test fabriqué localement pour simuler la réponse ElevenLabs.
function makeTestWav(durationSec: number): Buffer {
  const rate = 24000;
  const frames = Math.floor(rate * durationSec);
  const buffer = Buffer.alloc(44 + frames * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + frames * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    buffer.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / rate)), 44 + i * 2);
  }
  return buffer;
}

// ElevenLabs simulé : priorité FR/EN, voix par langue, réglages narration.
process.env.ELEVENLABS_API_KEY = 'cle-de-test-simulee';
process.env.ELEVENLABS_VOICE_ID_FR = 'voix-fr-test';
process.env.ELEVENLABS_VOICE_ID_EN = 'voix-en-test';
process.env.CLOUDFLARE_ACCOUNT_ID = 'a'.repeat(32);
process.env.CLOUDFLARE_API_TOKEN = 'token-de-test-simule';
check(
  'ElevenLabs premier choix FR et EN quand la clé est présente',
  getVoiceProviderChain('fr')[0]?.id === 'elevenlabs_tts' &&
    getVoiceProviderChain('en')[0]?.id === 'elevenlabs_tts',
);
check(
  'Cloudflare EN reste en secours derrière ElevenLabs',
  getVoiceProviderChain('en').some((provider) => provider.id === 'cloudflare_aura_en'),
);

const fetchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => {
  fetchCalls.push({ url: String(url), body: JSON.parse(init.body) });
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => makeTestWav(2.4).buffer,
  };
}) as never;
try {
  const eleven = new ElevenLabsVoiceProvider();
  const spokenFr = await eleven.synthesize({
    text: hookFr,
    language: 'fr',
    voice: 'Kore',
  });
  const spokenEn = await eleven.synthesize({
    text: hookEn,
    language: 'en',
    voice: 'Fenrir',
  });
  check(
    'ElevenLabs simulé : voix FR et EN distinctes appelées',
    fetchCalls[0].url.includes('voix-fr-test') && fetchCalls[1].url.includes('voix-en-test'),
  );
  const settings = fetchCalls[0].body.voice_settings as Record<string, unknown>;
  check(
    'réglages narration ElevenLabs transmis',
    settings.stability === 0.45 && settings.style === 0.35 && settings.use_speaker_boost === true,
  );
  // Synchro sous-titres sur la durée audio réellement retournée.
  const wavInfo = analyzeWavBufferServer(spokenFr.buffer);
  const cues = buildMobileCaptionCues(
    [
      {
        startSec: 0,
        durationSec: wavInfo.durationSec + 0.35,
        scene: {
          narration: hookFr,
          localized: {
            fr: {
              narration: hookFr,
              audioDurationSec: wavInfo.durationSec,
              speechStartSec: wavInfo.speechStartSec,
              speechEndSec: wavInfo.speechEndSec,
            },
          },
        } as never,
      },
    ],
    'fr',
  );
  check(
    'sous-titres synchronisés sur la durée ElevenLabs retournée',
    spokenEn.provider === 'elevenlabs_tts' &&
      cues.length > 0 &&
      cues.every((cue) => cue.endSec <= wavInfo.durationSec + 0.36),
  );
} finally {
  globalThis.fetch = originalFetch;
}

// Bascule quand ElevenLabs échoue : la voix locale prend le relais.
const ttsScript = path.join(os.tmpdir(), `reelstick-test-retention-tts-${Date.now()}.py`);
fs.writeFileSync(
  ttsScript,
  [
    'import math, struct, sys, wave',
    'text = sys.stdin.read()',
    'out = sys.argv[1]',
    'duration = max(0.6, len(text.split()) * 0.3)',
    'rate = 24000',
    'frames = b"".join(struct.pack("<h", int(9000 * math.sin(2 * math.pi * 220 * i / rate))) for i in range(int(rate * duration)))',
    'w = wave.open(out, "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(frames); w.close()',
  ].join('\n'),
);
process.env.LOCAL_TTS_COMMAND_JSON = JSON.stringify(['python3', ttsScript, '{output}']);
check(
  'chaîne FR : ElevenLabs puis voix locale en secours',
  getVoiceProviderChain('fr').map((provider) => provider.id).join(',') ===
    'elevenlabs_tts,local_tts',
);
globalThis.fetch = (async () => ({
  ok: false,
  status: 401,
  arrayBuffer: async () => new ArrayBuffer(0),
})) as never;
try {
  let elevenFailed = false;
  try {
    await new ElevenLabsVoiceProvider().synthesize({
      text: hookFr,
      language: 'fr',
      voice: 'Kore',
    });
  } catch {
    elevenFailed = true;
  }
  const localSpoken = await new LocalVoiceProvider().synthesize({
    text: hookFr,
    language: 'fr',
    voice: 'Kore',
  });
  check(
    'ElevenLabs en erreur : bascule voix locale sans blocage',
    elevenFailed && localSpoken.provider === 'local_tts',
  );
} finally {
  globalThis.fetch = originalFetch;
  delete process.env.LOCAL_TTS_COMMAND_JSON;
  delete process.env.ELEVENLABS_API_KEY;
  delete process.env.ELEVENLABS_VOICE_ID_FR;
  delete process.env.ELEVENLABS_VOICE_ID_EN;
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_API_TOKEN;
  fs.unlinkSync(ttsScript);
}

console.log(`[TEST RÉTENTION] ${passed} cas verts.`);
