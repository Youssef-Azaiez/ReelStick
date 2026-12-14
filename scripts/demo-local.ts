// Démonstration locale sans aucune clé : images de synthèse et piste vocale
// simulée, clairement étiquetées démo, exportées par le vrai moteur FFmpeg.
// Sert à prouver la chaîne prompt -> timeline voix -> MP4 vertical vérifié.

import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { exportProjectToServerMp4 } from '../src/engine/ffmpegExportEngine';
import {
  getAssetFilePath,
  getTempWorkDir,
  saveMediaAsset,
  saveServerProject,
} from '../src/providers/storage/diskStorage';
import type { VideoProject, VideoScene } from '../src/types/video';

const execFileAsync = promisify(execFile);
const DEMO_PROJECT_ID = 'proj_demo_local';

// Scènes de démonstration : durées vocales différentes pour montrer que
// chaque image reste exactement le temps de sa narration.
const DEMO_SCENES = [
  {
    id: 'demo_scene_1',
    title: 'DEMO 1',
    narration: 'Tu écris un prompt, ReelStick prépare ton histoire.',
    voiceSec: 3.2,
    colors: '0x1B2A6B:0xFF4D3D',
    frequency: 220,
    camera: 'zoom_in' as const,
  },
  {
    id: 'demo_scene_2',
    title: 'DEMO 2',
    narration: 'La voix pilote chaque scène, les sous-titres suivent mot à mot, sans décalage.',
    voiceSec: 4.6,
    colors: '0x0B3B4F:0x2EE6A8',
    frequency: 262,
    camera: 'pan_right' as const,
  },
  {
    id: 'demo_scene_3',
    title: 'DEMO 3',
    narration: 'Et tu sors avec ta vidéo verticale, prête à publier.',
    voiceSec: 3.0,
    colors: '0x3B1656:0xFFC24D',
    frequency: 196,
    camera: 'zoom_out' as const,
  },
];

// Génère une image verticale de démonstration avec un dégradé et un titre.
async function makeDemoImage(outPath: string, title: string, colors: string): Promise<void> {
  const [first, second] = colors.split(':');
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi',
    '-i', `gradients=s=1080x1920:c0=${first}:c1=${second}:duration=0.1:speed=0.01`,
    '-frames:v', '1',
    '-vf', `drawtext=text='${title}':fontcolor=white:fontsize=110:x=(w-text_w)/2:y=420,drawtext=text='ReelStick - demo locale':fontcolor=white@0.85:fontsize=44:x=(w-text_w)/2:y=580`,
    outPath,
  ]);
}

// Génère une piste vocale simulée avec une enveloppe rythmée, pour la démo uniquement.
async function makeDemoVoice(outPath: string, durationSec: number, frequency: number): Promise<void> {
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi',
    '-i', `aevalsrc=0.55*sin(2*PI*${frequency}*t)*(0.55+0.45*sin(2*PI*2.7*t)):duration=${durationSec}:sample_rate=24000`,
    '-ar', '24000',
    '-ac', '1',
    '-c:a', 'pcm_s16le',
    outPath,
  ]);
}

// Assemble le projet de démonstration et lance le vrai export serveur.
async function main(): Promise<void> {
  const workDir = getTempWorkDir('demo_local');
  const scenes: VideoScene[] = [];

  for (const demo of DEMO_SCENES) {
    const imagePath = path.join(workDir, `${demo.id}.png`);
    const voicePath = path.join(workDir, `${demo.id}.wav`);
    await makeDemoImage(imagePath, demo.title, demo.colors);
    await makeDemoVoice(voicePath, demo.voiceSec, demo.frequency);

    // Enregistre les médias de démo dans le stockage local du projet.
    const image = saveMediaAsset({
      projectId: DEMO_PROJECT_ID,
      sceneId: demo.id,
      kind: 'scene_image',
      buffer: fs.readFileSync(imagePath),
      mimeType: 'image/png',
      width: 1080,
      height: 1920,
    });
    const voice = saveMediaAsset({
      projectId: DEMO_PROJECT_ID,
      sceneId: demo.id,
      kind: 'voice_audio',
      buffer: fs.readFileSync(voicePath),
      mimeType: 'audio/wav',
      durationSec: demo.voiceSec,
    });

    scenes.push({
      id: demo.id,
      beatLabel: demo.title,
      durationSec: demo.voiceSec,
      narration: demo.narration,
      environment: 'dark_dramatic',
      mood: 'hopeful',
      camera: demo.camera,
      effect: 'none',
      prop: { type: 'none', primaryText: '' },
      sfx: 'none',
      visualPrompt: 'Image de démonstration locale',
      imageAssetId: image.assetId,
      imageUrl: image.url,
      audioAssetId: voice.assetId,
      audioUrl: voice.url,
      audioDurationSec: demo.voiceSec,
      characters: [],
      localized: {
        fr: {
          beatLabel: demo.title,
          narration: demo.narration,
          propPrimaryText: '',
          audioAssetId: voice.assetId,
          audioUrl: voice.url,
          audioDurationSec: demo.voiceSec,
        },
      },
    } as VideoScene);
  }

  const project: VideoProject = {
    id: DEMO_PROJECT_ID,
    title: 'Démo locale ReelStick',
    sourceStory: 'Démonstration locale sans clés',
    caption: '',
    hashtags: [],
    language: 'fr',
    format: 'series',
    voice: 'Kore',
    musicStyle: 'dramatic_pulse',
    visualStyle: 'illustrated',
    transitionStyle: 'whip_pan',
    costMode: 'economy',
    targetMinutes: 1,
    createdAt: Date.now(),
    scenes,
  } as VideoProject;
  saveServerProject(project);

  // Export réel 1080x1920 avec sous-titres, vérifié par le contrôle qualité.
  const exported = await exportProjectToServerMp4({
    project,
    language: 'fr',
    includeSubtitles: true,
    includeMusic: false,
    resolution: '1080p',
  });

  const sourcePath = getAssetFilePath(exported.asset);
  if (!sourcePath) throw new Error('Fichier démo introuvable après export.');
  const outDir = path.join(process.cwd(), 'demo-output');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'reelstick-demo.mp4');
  fs.copyFileSync(sourcePath, outPath);

  console.log(`Démo locale exportée : ${outPath}`);
  console.log(
    `Vérifié : ${exported.probe.width}x${exported.probe.height}, ${exported.probe.fps} fps, ` +
      `${exported.probe.durationSec}s, ${exported.probe.codecVideo}/${exported.probe.codecAudio}, ` +
      `${Math.round(exported.probe.sizeBytes / 1024)} Ko`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
