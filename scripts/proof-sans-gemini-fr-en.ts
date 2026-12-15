// Preuve complète sans Gemini : un job réel par langue, du prompt
// court au MP4 vertical vérifié, avec la voix locale Piper si elle
// est configurée dans l'environnement. Aucune clé fournisseur n'est
// utilisée : les variables de clés sont retirées avant le lancement.

import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';

// Retrait explicite de toutes les clés fournisseur pour la preuve.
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

const execFileAsync = promisify(execFile);

// Prompts courts de démonstration, un par langue.
const PROMPTS: Record<'fr' | 'en', string> = {
  fr: 'Un horloger découvre un passage secret sous une gare. Il descend avec une lampe et trouve une horloge géante arrêtée depuis cent ans.',
  en: 'A clockmaker discovers a secret passage beneath a train station. He climbs down with a lantern and finds a giant clock stopped for a hundred years.',
};

// Lance un job complet pour une langue et renvoie ses mesures.
async function runLanguage(language: 'fr' | 'en'): Promise<Record<string, unknown>> {
  const { startGenerationJob } = await import('../src/engine/jobOrchestrator');
  const { getAssetFilePath, getMediaAsset, loadGenerationJob } = await import(
    '../src/providers/storage/diskStorage'
  );

  // Démarrage du job chronométré, format court de 30 secondes.
  const started = Date.now();
  const { job } = startGenerationJob({
    synopsis: PROMPTS[language],
    targetMinutes: 0.5,
    visualStyle: 'stickman_2_5d',
    costMode: 'economy',
    languages: [language],
    primaryLanguage: language,
    format: 'full60',
    musicTrackId: 'none',
  });

  // Attente de la fin du job avec garde-fou de durée.
  let finalJob = loadGenerationJob(job.jobId);
  while (finalJob && finalJob.status !== 'completed' && finalJob.status !== 'failed') {
    if (Date.now() - started > 300_000) throw new Error(`Preuve ${language} trop lente.`);
    await new Promise((resolve) => setTimeout(resolve, 400));
    finalJob = loadGenerationJob(job.jobId);
  }
  const meta = finalJob?.finalExports?.[language];
  if (finalJob?.status !== 'completed' || !meta) {
    throw new Error(`Preuve ${language} échouée : ${finalJob?.error || 'statut inconnu'}`);
  }

  // Copie du MP4 produit dans le dossier de preuve de la langue.
  const record = getMediaAsset(meta.mp4AssetId);
  const sourcePath = record ? getAssetFilePath(record) : null;
  if (!sourcePath) throw new Error(`MP4 ${language} introuvable.`);
  const outDir = path.join(process.cwd(), 'demo-sans-gemini', language);
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `reelstick-sans-gemini-${language}.mp4`);
  fs.copyFileSync(sourcePath, outPath);

  // Extraction de trois images pour le contrôle visuel des scènes.
  const frameTimes = [1, Math.max(2, meta.durationSec / 2), Math.max(3, meta.durationSec - 2)];
  for (let i = 0; i < frameTimes.length; i++) {
    await execFileAsync('ffmpeg', [
      '-y',
      '-ss',
      String(frameTimes[i].toFixed(2)),
      '-i',
      outPath,
      '-frames:v',
      '1',
      path.join(outDir, `frame-${i + 1}.png`),
    ]);
  }

  // Mesures du job renvoyées pour le rapport de preuve.
  return {
    language,
    prompt: PROMPTS[language],
    jobSeconds: Number(((Date.now() - started) / 1000).toFixed(1)),
    mp4: outPath,
    width: meta.width,
    height: meta.height,
    fps: meta.fps,
    durationSec: meta.durationSec,
    codecVideo: meta.codecVideo,
    codecAudio: meta.codecAudio,
    fileBytes: fs.statSync(outPath).size,
  };
}

// Exécution séquentielle des deux langues puis rapport JSON.
async function main(): Promise<void> {
  const results: Record<string, unknown>[] = [];
  for (const language of ['fr', 'en'] as const) {
    const result = await runLanguage(language);
    results.push(result);
    console.log(
      `Preuve ${language} : ${result.width}x${result.height}, ${result.fps} fps, ` +
        `${result.durationSec}s, job en ${result.jobSeconds}s -> ${result.mp4}`,
    );
  }
  const reportPath = path.join(process.cwd(), 'demo-sans-gemini', 'rapport-preuve-fr-en.json');
  fs.writeFileSync(reportPath, JSON.stringify(results, null, 2));
  console.log(`Rapport : ${reportPath}`);
}

// Lancement avec sortie en erreur claire si une langue échoue.
main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
