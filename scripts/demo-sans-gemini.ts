// Démonstration sans Gemini et sans aucune clé : job complet réel
// (storyboard local, décors procéduraux, export FFmpeg vérifié).
// La voix passe par une commande locale de démonstration qui produit
// une tonalité étiquetée démo, faute de moteur TTS installé ici ;
// avec Piper ou espeak-ng installés, la vraie voix prend sa place
// par exactement le même chemin de code.

import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

// Aucune clé fournisseur pendant la démonstration.
for (const key of [
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'ELEVENLABS_API_KEY',
]) {
  delete process.env[key];
}

const execFileAsync = promisify(execFile);

// Commande vocale locale de démonstration, tonalité rythmée étiquetée démo.
const ttsScript = path.join(os.tmpdir(), `reelstick-demo-tts-${Date.now()}.py`);
fs.writeFileSync(
  ttsScript,
  [
    'import math, struct, sys, wave',
    'text = sys.stdin.read()',
    'out = sys.argv[1]',
    'duration = max(0.6, len(text.split()) * 0.32)',
    'rate = 24000',
    'frames = b"".join(struct.pack("<h", int(8000 * (0.6 + 0.4 * math.sin(2 * math.pi * 2.7 * i / rate)) * math.sin(2 * math.pi * 220 * i / rate))) for i in range(int(rate * duration)))',
    'w = wave.open(out, "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(frames); w.close()',
  ].join('\n'),
);
process.env.LOCAL_TTS_COMMAND_JSON = JSON.stringify(['python3', ttsScript, '{output}']);

const { startGenerationJob } = await import('../src/engine/jobOrchestrator');
const { getAssetFilePath, getMediaAsset, loadGenerationJob } = await import(
  '../src/providers/storage/diskStorage'
);

// Lance le job complet et attend sa fin, temps mesuré à l'appui.
async function main(): Promise<void> {
  const started = Date.now();
  const { job } = startGenerationJob({
    synopsis:
      'Un horloger découvre un passage secret sous une gare. Il descend avec une lampe et trouve une horloge géante arrêtée depuis cent ans.',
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
    if (Date.now() - started > 180_000) throw new Error('Démo sans Gemini trop lente.');
    await new Promise((resolve) => setTimeout(resolve, 400));
    finalJob = loadGenerationJob(job.jobId);
  }
  if (finalJob?.status !== 'completed' || !finalJob.finalExports?.fr) {
    throw new Error(`Démo sans Gemini échouée : ${finalJob?.error || 'statut inconnu'}`);
  }

  const meta = finalJob.finalExports.fr;
  const record = getMediaAsset(meta.mp4AssetId);
  const sourcePath = record ? getAssetFilePath(record) : null;
  if (!sourcePath) throw new Error('MP4 de démonstration introuvable.');

  const outDir = path.join(process.cwd(), 'demo-sans-gemini');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'reelstick-sans-gemini.mp4');
  fs.copyFileSync(sourcePath, outPath);

  // Trois images extraites pour contrôle visuel rapide.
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

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  fs.writeFileSync(
    path.join(outDir, 'README.md'),
    [
      '# Démo ReelStick sans Gemini',
      '',
      `Job complet en ${seconds} s, sans aucune clé API.`,
      `MP4 vérifié : ${meta.width}x${meta.height}, ${meta.fps} fps, ${meta.durationSec} s, ${meta.codecVideo}/${meta.codecAudio}.`,
      '',
      'Honnêteté : storyboard local, décors procéduraux dessinés par le code,',
      'voix de démonstration par commande locale (tonalité étiquetée démo,',
      'aucun moteur TTS installé sur cette machine). Avec Piper ou espeak-ng,',
      'la vraie voix française suit exactement le même chemin.',
      '',
    ].join('\n'),
  );
  console.log(`Démo sans Gemini : ${outPath}`);
  console.log(
    `Vérifié : ${meta.width}x${meta.height}, ${meta.fps} fps, ${meta.durationSec}s, ` +
      `${meta.codecVideo}/${meta.codecAudio}, job en ${seconds} s`,
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(() => {
    try {
      fs.unlinkSync(ttsScript);
    } catch {
      // Nettoyage best effort.
    }
  });
