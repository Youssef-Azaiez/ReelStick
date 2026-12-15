// Tests du mode sans Gemini : fournisseurs simulés, mode 100 % local,
// erreurs claires, parallélisation et déduplication sans appels doublons.

import fs from 'fs';
import os from 'os';
import path from 'path';

// Aucune clé fournisseur pendant ces tests, Gemini compris.
for (const key of [
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'ELEVENLABS_API_KEY',
  'KLING_ACCESS_KEY',
  'KLING_SECRET_KEY',
  'RUNWAY_API_KEY',
]) {
  delete process.env[key];
}

const { routeStructuredTextJson } = await import('../src/server/textProviderRouter');
const { buildLocalStoryboard, buildProceduralSceneSvg } = await import('../src/engine/localMode');
const { groupByKey, mapWithConcurrency, normalizeCacheKey } = await import(
  '../src/engine/performance'
);
const { getVoiceProviderChain } = await import('../src/engine/videoGenerationEngine');
const { LocalVoiceProvider, missingVoiceMessage } = await import(
  '../src/providers/voices/localVoiceProvider'
);
const { analyzeWavBufferServer } = await import('../src/providers/voices/voiceProviders');

let passed = 0;
function check(label: string, condition: boolean): void {
  if (!condition) throw new Error(`ÉCHEC: ${label}`);
  passed++;
  console.log(`  PASS: ${label}`);
}

console.log('[TEST SANS GEMINI] Chaînes, mode local, performance...');

// Groq simulé : Gemini ne doit jamais être appelé sans clé.
let geminiCalls = 0;
const groqResult = await routeStructuredTextJson<{ ok: boolean }>({
  task: 'storyboard',
  groqTier: 'fast',
  groqSystemPrompt: 'test',
  groqUserPrompt: 'test',
  groqExecutor: (async () => ({ data: { ok: true }, model: 'groq-simule', latencyMs: 5 })) as never,
  geminiFallback: async () => {
    geminiCalls++;
    return { ok: false };
  },
  localFallback: () => ({ ok: false }),
});
check('Groq simulé répond sans appeler Gemini', groqResult.provider === 'groq' && geminiCalls === 0);

// Groq en échec + aucune clé Gemini : bascule locale, pas d'erreur Gemini.
const localResult = await routeStructuredTextJson<{ ok: boolean }>({
  task: 'storyboard',
  groqTier: 'fast',
  groqSystemPrompt: 'test',
  groqUserPrompt: 'test',
  groqExecutor: (async () => {
    throw new Error('Quota Groq atteint (HTTP 429)');
  }) as never,
  geminiFallback: async () => {
    geminiCalls++;
    return { ok: false };
  },
  localFallback: () => ({ ok: true }),
});
check(
  'Groq en échec sans Gemini bascule en local',
  localResult.provider === 'local' && localResult.data.ok && geminiCalls === 0,
);

// Storyboard local FR/EN structuré depuis le prompt seul.
const storyboard = buildLocalStoryboard({
  synopsis: 'Un horloger découvre un passage secret sous une gare. Il descend avec une lampe.',
  targetMinutes: 0.5,
  visualStyle: 'stickman_2_5d',
});
check(
  'storyboard local FR/EN complet',
  storyboard.scenes.length >= 5 &&
    storyboard.scenes.every((scene) => scene.narrationFr.length > 8 && scene.narrationEn.length > 8),
);

// Décor procédural déterministe, jamais vide, différent par scène.
const svgA = buildProceduralSceneSvg({ prompt: 'gare de nuit', sceneIndex: 0, includeStickman: true });
const svgB = buildProceduralSceneSvg({ prompt: 'gare de nuit', sceneIndex: 0, includeStickman: true });
const svgC = buildProceduralSceneSvg({ prompt: 'gare de nuit', sceneIndex: 1, includeStickman: true });
check('décor procédural déterministe et varié', svgA === svgB && svgA !== svgC && svgA.includes('<svg'));

// Chaînes vocales sans Gemini : ElevenLabs FR, Cloudflare EN.
process.env.ELEVENLABS_API_KEY = 'cle-test-fictive';
const frChain = getVoiceProviderChain('fr').map((provider) => provider.id);
check('voix FR sans Gemini via ElevenLabs', frChain.includes('elevenlabs_tts') && !frChain.includes('gemini_tts'));
process.env.CLOUDFLARE_ACCOUNT_ID = 'a'.repeat(32);
process.env.CLOUDFLARE_API_TOKEN = 'jeton-test-fictif';
const enChain = getVoiceProviderChain('en').map((provider) => provider.id);
check(
  'voix EN sans Gemini via ElevenLabs en premier, Cloudflare en secours',
  enChain[0] === 'elevenlabs_tts' &&
    enChain.includes('cloudflare_aura_en') &&
    !enChain.includes('gemini_tts'),
);
delete process.env.ELEVENLABS_API_KEY;
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;

// Erreur claire quand aucune voix n'existe, avec les options concrètes.
const message = missingVoiceMessage('fr');
check(
  'erreur voix claire avec marche à suivre',
  message.includes('espeak-ng') && message.includes('ELEVENLABS_API_KEY') && message.includes('.env'),
);

// Parallélisation bornée : ordre préservé, concurrence jamais dépassée.
let active = 0;
let maxActive = 0;
const ordered = await mapWithConcurrency([30, 5, 20, 1, 15, 2], 3, async (delay, index) => {
  active++;
  maxActive = Math.max(maxActive, active);
  await new Promise((resolve) => setTimeout(resolve, delay));
  active--;
  return index;
});
check(
  'parallélisation bornée et ordre préservé',
  maxActive <= 3 && ordered.join(',') === '0,1,2,3,4,5',
);

// Déduplication et clé de cache normalisée, accents compris.
const groups = groupByKey(['a', 'b', 'a', 'a', 'b'], (item) => item);
check('déduplication par clé', groups.size === 2 && groups.get('a')?.length === 3);
check(
  'clé de cache normalisée',
  normalizeCacheKey('Gare de Nuit !') === normalizeCacheKey('gare de nuit'),
);

// Voix locale réelle via commande configurée : WAV produit et mesurable.
// Le script de test génère une tonalité étiquetée test, le mécanisme
// (commande locale, fichier, conversion, mesure) est celui de production.
const ttsScript = path.join(os.tmpdir(), `reelstick-test-tts-${Date.now()}.py`);
fs.writeFileSync(
  ttsScript,
  [
    'import math, struct, sys, wave',
    'text = sys.stdin.read()',
    'out = sys.argv[1]',
    'duration = max(0.6, len(text.split()) * 0.32)',
    'rate = 24000',
    'frames = b"".join(struct.pack("<h", int(9000 * math.sin(2 * math.pi * 220 * i / rate))) for i in range(int(rate * duration)))',
    'w = wave.open(out, "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(frames); w.close()',
  ].join('\n'),
);
process.env.LOCAL_TTS_COMMAND_JSON = JSON.stringify(['python3', ttsScript, '{output}']);
const localVoice = new LocalVoiceProvider();
check('voix locale détectée via commande configurée', localVoice.isConfigured());
const spoken = await localVoice.synthesize({
  text: 'Bonjour Djo, voici ta vidéo sans Gemini.',
  language: 'fr',
  voice: 'Kore',
});
const wavInfo = analyzeWavBufferServer(spoken.buffer);
check(
  'voix locale produit un WAV mesurable',
  spoken.provider === 'local_tts' && wavInfo.durationSec > 1,
);
delete process.env.LOCAL_TTS_COMMAND_JSON;
fs.unlinkSync(ttsScript);

// Job complet sans aucune clé : storyboard local, décors procéduraux,
// voix locale de test, export MP4 vérifié. Preuve du parcours entier.
process.env.LOCAL_TTS_COMMAND_JSON = JSON.stringify(['python3', ttsScript, '{output}']);
fs.writeFileSync(
  ttsScript,
  [
    'import math, struct, sys, wave',
    'text = sys.stdin.read()',
    'out = sys.argv[1]',
    'duration = max(0.6, len(text.split()) * 0.32)',
    'rate = 24000',
    'frames = b"".join(struct.pack("<h", int(9000 * math.sin(2 * math.pi * 220 * i / rate))) for i in range(int(rate * duration)))',
    'w = wave.open(out, "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(frames); w.close()',
  ].join('\n'),
);
const { startGenerationJob } = await import('../src/engine/jobOrchestrator');
const { loadGenerationJob, loadServerProject } = await import(
  '../src/providers/storage/diskStorage'
);
const jobStartedAt = Date.now();
const { job } = startGenerationJob({
  synopsis: 'Un horloger découvre un passage secret sous une gare et descend avec une lampe.',
  targetMinutes: 0.5,
  visualStyle: 'stickman_2_5d',
  costMode: 'economy',
  languages: ['fr'],
  primaryLanguage: 'fr',
  format: 'full60',
  musicTrackId: 'none',
});
let finalJob = loadGenerationJob(job.jobId);
while (finalJob && finalJob.status !== 'completed' && finalJob.status !== 'failed') {
  if (Date.now() - jobStartedAt > 120_000) throw new Error('Job sans Gemini trop lent (>120 s).');
  await new Promise((resolve) => setTimeout(resolve, 400));
  finalJob = loadGenerationJob(job.jobId);
}
const jobSeconds = ((Date.now() - jobStartedAt) / 1000).toFixed(1);
if (finalJob?.status !== 'completed') {
  throw new Error(`Job sans Gemini échoué : ${finalJob?.error || 'statut inconnu'}`);
}
const project = loadServerProject(job.projectId);
check(
  `job complet sans aucune clé en ${jobSeconds} s, MP4 vérifié`,
  Boolean(finalJob.finalExports?.fr?.verifiedByFfprobe) &&
    finalJob.finalExports?.fr?.width === 1080 &&
    finalJob.finalExports?.fr?.height === 1920,
);
check(
  'décors procéduraux et voix locale dans le job',
  Boolean(project?.scenes.every((scene) => scene.imageProvider === 'procedural_local')) &&
    Boolean(project?.scenes.every((scene) => scene.localized?.fr?.audioAssetId)),
);
delete process.env.LOCAL_TTS_COMMAND_JSON;
fs.unlinkSync(ttsScript);

console.log(`ALL NO-GEMINI TESTS PASSED (${passed} cas, job ${jobSeconds} s).`);
