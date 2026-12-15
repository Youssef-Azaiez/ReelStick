// Preuve du lot rétention : prompt vers MP4 sans Gemini ni aucune clé,
// voix locale Piper réelle, formats 61-75 s FR et EN plus version courte
// 35-50 s de la même histoire. Durées mesurées sur les fichiers produits.

import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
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

// Piper local installé hors dépôt : chemins par défaut si présents.
const piperBin = path.join(os.homedir(), 'workspace', 'reelstick-tts-env', 'bin', 'piper');
const voicesDir = path.join(os.homedir(), 'workspace', 'reelstick-tts-env', 'voices');
if (!process.env.LOCAL_TTS_PIPER_BIN && fs.existsSync(piperBin)) {
  process.env.LOCAL_TTS_PIPER_BIN = piperBin;
}
if (!process.env.LOCAL_TTS_MODEL_FR) {
  const modelFr = path.join(voicesDir, 'fr_FR-siwis-medium.onnx');
  if (fs.existsSync(modelFr)) process.env.LOCAL_TTS_MODEL_FR = modelFr;
}
if (!process.env.LOCAL_TTS_MODEL_EN) {
  const modelEn = path.join(voicesDir, 'en_US-lessac-medium.onnx');
  if (fs.existsSync(modelEn)) process.env.LOCAL_TTS_MODEL_EN = modelEn;
}

const execFileAsync = promisify(execFile);

// Même histoire en français pour la longue et la courte, version anglaise
// du même prompt pour la preuve EN.
const PROMPT_FR =
  'Un horloger découvre un passage secret sous une gare. Il descend avec une lampe et trouve une horloge géante arrêtée depuis cent ans.';
const PROMPT_EN =
  'A clockmaker discovers a secret passage beneath a train station. He climbs down with a lantern and finds a giant clock stopped for a hundred years.';

// Lance un job complet et renvoie ses mesures vérifiées sur le fichier.
async function runProof(params: {
  id: string;
  language: 'fr' | 'en';
  prompt: string;
  targetMinutes: number;
  minSec: number;
  maxSec: number;
}): Promise<Record<string, unknown>> {
  const { startGenerationJob } = await import('../src/engine/jobOrchestrator');
  const { getAssetFilePath, getMediaAsset, loadGenerationJob, loadServerProject } =
    await import('../src/providers/storage/diskStorage');

  // Job chronométré, format de rétention demandé, aucune musique.
  const started = Date.now();
  const { job } = startGenerationJob({
    synopsis: params.prompt,
    targetMinutes: params.targetMinutes,
    visualStyle: 'stickman_2_5d',
    costMode: 'economy',
    languages: [params.language],
    primaryLanguage: params.language,
    format: 'full60',
    musicTrackId: 'none',
  });

  // Attente de la fin du job avec garde-fou de durée.
  let finalJob = loadGenerationJob(job.jobId);
  while (finalJob && finalJob.status !== 'completed' && finalJob.status !== 'failed') {
    if (Date.now() - started > 420_000) throw new Error(`Preuve ${params.id} trop lente.`);
    await new Promise((resolve) => setTimeout(resolve, 400));
    finalJob = loadGenerationJob(job.jobId);
  }
  const meta = finalJob?.finalExports?.[params.language];
  if (finalJob?.status !== 'completed' || !meta) {
    throw new Error(`Preuve ${params.id} échouée : ${finalJob?.error || 'statut inconnu'}`);
  }
  const jobSeconds = Number(((Date.now() - started) / 1000).toFixed(1));

  // Copie du MP4 dans le dossier de preuve du lot rétention.
  const record = getMediaAsset(meta.mp4AssetId);
  const sourcePath = record ? getAssetFilePath(record) : null;
  if (!sourcePath) throw new Error(`MP4 ${params.id} introuvable.`);
  const outDir = path.join(process.cwd(), 'demo-retention', params.id);
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `reelstick-retention-${params.id}.mp4`);
  fs.copyFileSync(sourcePath, outPath);

  // Contrôle indépendant du fichier : ffprobe, segments noirs, silences.
  const { stdout: probeOut } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration',
    '-of', 'json',
    outPath,
  ]);
  const probe = JSON.parse(probeOut) as {
    streams: Array<Record<string, unknown>>;
    format: { duration: string };
  };
  const video = probe.streams.find((stream) => stream.codec_type === 'video');
  const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
  const durationSec = Number(Number(probe.format.duration).toFixed(2));
  const fpsParts = String(video?.r_frame_rate || '30/1').split('/').map(Number);
  const fps = fpsParts[1] ? fpsParts[0] / fpsParts[1] : fpsParts[0];

  // Détection de segments noirs et de longs silences sur le fichier final.
  const black = await execFileAsync('ffmpeg', [
    '-i', outPath, '-vf', 'blackdetect=d=0.6:pix_th=0.08', '-an', '-f', 'null', '-',
  ]).catch((error: { stderr?: string }) => ({ stderr: error.stderr || '' }));
  const silence = await execFileAsync('ffmpeg', [
    '-i', outPath, '-af', 'silencedetect=noise=-42dB:d=1.6', '-vn', '-f', 'null', '-',
  ]).catch((error: { stderr?: string }) => ({ stderr: error.stderr || '' }));
  const volume = await execFileAsync('ffmpeg', [
    '-i', outPath, '-af', 'volumedetect', '-vn', '-f', 'null', '-',
  ]).catch((error: { stderr?: string }) => ({ stderr: error.stderr || '' }));
  const blackSegments = (black.stderr.match(/black_start/g) || []).length;
  const longSilences = (silence.stderr.match(/silence_start/g) || []).length;
  const meanVolume = /mean_volume:\s*(-?[\d.]+) dB/.exec(volume.stderr)?.[1] || null;

  // Images de contrôle : première seconde avec accroche, révélation, fin.
  const frameTimes = [0.5, Math.min(16, durationSec / 3), Math.max(3, durationSec - 2)];
  const frames: string[] = [];
  for (let i = 0; i < frameTimes.length; i++) {
    const framePath = path.join(outDir, `frame-${i + 1}.png`);
    await execFileAsync('ffmpeg', [
      '-y', '-ss', String(frameTimes[i].toFixed(2)), '-i', outPath,
      '-frames:v', '1', framePath,
    ]);
    frames.push(framePath);
  }

  // La durée mesurée doit tomber dans la fourchette annoncée à Djo.
  const inRange = durationSec >= params.minSec && durationSec <= params.maxSec;
  const project = loadServerProject(job.projectId);
  const result = {
    id: params.id,
    language: params.language,
    prompt: params.prompt,
    jobSeconds,
    mp4: outPath,
    frames,
    width: video?.width,
    height: video?.height,
    fps: Number(fps.toFixed(2)),
    durationSec,
    announcedRangeSec: [params.minSec, params.maxSec],
    inAnnouncedRange: inRange,
    codecVideo: video?.codec_name,
    codecAudio: audio?.codec_name,
    fileBytes: fs.statSync(outPath).size,
    blackSegments,
    longSilences,
    meanVolumeDb: meanVolume ? Number(meanVolume) : null,
    scenes: project?.scenes.length || null,
    roles: project?.scenes.map((scene) => scene.retentionRole) || [],
    narrationsFr: project?.scenes.map((scene) => scene.localized?.fr?.narration) || [],
  };
  console.log(
    `Preuve ${params.id} : ${result.width}x${result.height}, ${result.fps} fps, ` +
      `${durationSec}s (annoncé ${params.minSec}-${params.maxSec}s, ${inRange ? 'dans la fourchette' : 'HORS FOURCHETTE'}), ` +
      `job en ${jobSeconds}s, noir=${blackSegments}, silences=${longSilences} -> ${outPath}`,
  );
  if (!inRange) {
    throw new Error(
      `Durée ${params.id} hors fourchette : ${durationSec}s au lieu de ${params.minSec}-${params.maxSec}s.`,
    );
  }
  return result;
}

// Exécution des trois preuves puis rapport JSON complet.
async function main(): Promise<void> {
  const { RETENTION_FORMATS } = await import('../src/engine/retention');
  const results: Record<string, unknown>[] = [];
  results.push(
    await runProof({
      id: 'fr-long',
      language: 'fr',
      prompt: PROMPT_FR,
      targetMinutes: RETENTION_FORMATS.tiktok.targetMinutes,
      minSec: RETENTION_FORMATS.tiktok.minSec,
      maxSec: RETENTION_FORMATS.tiktok.maxSec,
    }),
  );
  results.push(
    await runProof({
      id: 'en-long',
      language: 'en',
      prompt: PROMPT_EN,
      targetMinutes: RETENTION_FORMATS.tiktok.targetMinutes,
      minSec: RETENTION_FORMATS.tiktok.minSec,
      maxSec: RETENTION_FORMATS.tiktok.maxSec,
    }),
  );
  results.push(
    await runProof({
      id: 'fr-court',
      language: 'fr',
      prompt: PROMPT_FR,
      targetMinutes: RETENTION_FORMATS.short.targetMinutes,
      minSec: RETENTION_FORMATS.short.minSec,
      maxSec: RETENTION_FORMATS.short.maxSec,
    }),
  );

  // Narrations partagées entre longue et courte : preuve de réutilisation.
  const longNarrations = new Set(results[0].narrationsFr as string[]);
  const sharedNarrations = (results[2].narrationsFr as string[]).filter((text) =>
    longNarrations.has(text),
  ).length;
  const report = {
    generatedAt: new Date().toISOString(),
    voice: 'Piper local réel (fr_FR-siwis-medium, en_US-lessac-medium), aucune clé',
    sharedNarrationsLongShort: sharedNarrations,
    results: results.map(({ narrationsFr: _ignored, ...rest }) => rest),
  };
  const reportPath = path.join(process.cwd(), 'demo-retention', 'rapport-preuve-retention.json');
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`Narrations partagées longue/courte : ${sharedNarrations}`);
  console.log(`Rapport : ${reportPath}`);
}

// Lancement avec sortie en erreur claire si une preuve échoue.
main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
