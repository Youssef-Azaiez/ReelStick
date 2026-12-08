import {
  BackdropMode,
  CinemaGrade,
  CoverConfig,
  TransitionStyle,
  VideoProject,
  VideoScene,
  VideoSegment,
} from '../types/video';
import { CANVAS_H, CANVAS_W, drawEnvironment } from './environments';
import {
  drawAmbientParticles,
  drawCliffhangerOverlay,
  drawComicEffect,
  drawDiegeticProp,
  drawTikTokSubtitles,
} from './propsAndEffects';
import { drawStickman } from './stickman';

export interface TimelineEntry {
  scene: VideoScene;
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
}

// Decoded HTMLImageElement cache for AI 2.5D SVGs & Openverse Photo-Toon backdrops
const backdropImageCache = new Map<string, HTMLImageElement>();
const backdropPending = new Set<string>();
const backdropListeners = new Set<() => void>();

export function subscribeBackdropLoads(listener: () => void): () => void {
  backdropListeners.add(listener);
  return () => backdropListeners.delete(listener);
}

function notifyBackdropLoaded() {
  for (const fn of backdropListeners) fn();
}

export function getOrLoadBackdropImage(url: string | undefined): HTMLImageElement | null {
  if (!url) return null;
  const cached = backdropImageCache.get(url);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return cached;
  }
  if (!backdropPending.has(url)) {
    backdropPending.add(url);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      backdropImageCache.set(url, img);
      backdropPending.delete(url);
      notifyBackdropLoaded();
    };
    img.onerror = () => {
      backdropPending.delete(url);
    };
    img.src = url;
  }
  return null;
}

export async function preloadProjectBackdrops(project: VideoProject): Promise<void> {
  const mode: BackdropMode = project.backdropMode || 'ai_svg';

  const urls = new Set<string>();
  for (const scene of project.scenes) {
    if (scene.imageUrl) {
      urls.add(scene.imageUrl);
      continue;
    }
    if (mode === 'procedural') continue;
    const u =
      mode === 'ai_svg'
        ? scene.customSvgUrl
        : mode === 'openverse_toon'
          ? scene.photoBackdropUrl
          : undefined;
    if (u) urls.add(u);
  }

  await Promise.all(
    Array.from(urls).map(
      (url) =>
        new Promise<void>((resolve) => {
          const existing = backdropImageCache.get(url);
          if (existing && existing.complete && existing.naturalWidth > 0) {
            resolve();
            return;
          }
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            backdropImageCache.set(url, img);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = url;
        }),
    ),
  );
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  stylizeToon: boolean,
  progress = 0.3,
) {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const canvasRatio = CANVAS_W / CANVAS_H;
  // Subtle 2.5D Ken Burns parallax overscan so static illustrations & photos breathe naturally
  const overscan = 1.06 + progress * 0.04;
  let drawW = CANVAS_W * overscan;
  let drawH = CANVAS_H * overscan;

  if (imgRatio > canvasRatio) {
    drawH = CANVAS_H * overscan;
    drawW = drawH * imgRatio;
  } else {
    drawW = CANVAS_W * overscan;
    drawH = drawW / imgRatio;
  }

  const dx = -(drawW - CANVAS_W) / 2 + (0.5 - progress) * 14;
  const dy = -(drawH - CANVAS_H) / 2;

  ctx.save();
  if (stylizeToon) {
    ctx.filter = 'contrast(1.24) saturate(1.48) brightness(1.03)';
  }
  ctx.drawImage(img, dx, dy, drawW, drawH);
  ctx.restore();

  // Soft 2.5D ground anchor gradient so 2D stickmen stand naturally & subtitles stay ultra-legible
  const groundGrad = ctx.createLinearGradient(0, CANVAS_H * 0.6, 0, CANVAS_H);
  groundGrad.addColorStop(0, 'rgba(11, 13, 18, 0)');
  groundGrad.addColorStop(0.55, stylizeToon ? 'rgba(11, 13, 18, 0.44)' : 'rgba(11, 13, 18, 0.22)');
  groundGrad.addColorStop(1, stylizeToon ? 'rgba(11, 13, 18, 0.80)' : 'rgba(11, 13, 18, 0.54)');
  ctx.fillStyle = groundGrad;
  ctx.fillRect(0, CANVAS_H * 0.6, CANVAS_W, CANVAS_H * 0.4);
}

/**
 * Studio Cinema Post-Processing Grade applied before subtitles so typography stays razor sharp.
 */
function applyCinemaGrade(ctx: CanvasRenderingContext2D, grade: CinemaGrade) {
  if (grade === 'clean') return;

  ctx.save();
  if (grade === 'comic_vibrant') {
    // Warm Pixar/Alexi.yt1 key-light bloom from upper center
    ctx.globalCompositeOperation = 'screen';
    const keyGlow = ctx.createRadialGradient(
      CANVAS_W * 0.5,
      CANVAS_H * 0.16,
      20,
      CANVAS_W * 0.5,
      CANVAS_H * 0.22,
      CANVAS_W * 0.85,
    );
    keyGlow.addColorStop(0, 'rgba(255, 224, 150, 0.16)');
    keyGlow.addColorStop(1, 'rgba(255, 224, 150, 0)');
    ctx.fillStyle = keyGlow;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Crisp studio edge vignette for focus on center stickmen
    ctx.globalCompositeOperation = 'source-over';
    const vig = ctx.createRadialGradient(
      CANVAS_W / 2,
      CANVAS_H * 0.48,
      CANVAS_W * 0.36,
      CANVAS_W / 2,
      CANVAS_H * 0.5,
      CANVAS_H * 0.68,
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(8, 10, 16, 0.32)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  } else if (grade === 'cinematic_warm') {
    // Golden-hour highlights + teal shadow depth
    ctx.globalCompositeOperation = 'screen';
    const warmLight = ctx.createLinearGradient(0, 0, CANVAS_W, CANVAS_H * 0.65);
    warmLight.addColorStop(0, 'rgba(255, 178, 86, 0.22)');
    warmLight.addColorStop(0.55, 'rgba(255, 138, 76, 0.06)');
    warmLight.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = warmLight;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    ctx.globalCompositeOperation = 'multiply';
    const tealShadows = ctx.createLinearGradient(0, CANVAS_H * 0.45, 0, CANVAS_H);
    tealShadows.addColorStop(0, 'rgba(255, 255, 255, 1)');
    tealShadows.addColorStop(1, 'rgba(182, 206, 226, 1)');
    ctx.fillStyle = tealShadows;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    ctx.globalCompositeOperation = 'source-over';
    const vig = ctx.createRadialGradient(
      CANVAS_W / 2,
      CANVAS_H * 0.48,
      CANVAS_W * 0.32,
      CANVAS_W / 2,
      CANVAS_H * 0.5,
      CANVAS_H * 0.66,
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(7, 10, 16, 0.44)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  } else if (grade === 'noir_thriller') {
    // High-contrast cool suspense atmosphere + dramatic center spotlight
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = 'rgba(188, 204, 232, 0.92)';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    ctx.globalCompositeOperation = 'screen';
    const spot = ctx.createRadialGradient(
      CANVAS_W * 0.5,
      CANVAS_H * 0.42,
      30,
      CANVAS_W * 0.5,
      CANVAS_H * 0.46,
      CANVAS_W * 0.72,
    );
    spot.addColorStop(0, 'rgba(215, 232, 255, 0.14)');
    spot.addColorStop(1, 'rgba(215, 232, 255, 0)');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    ctx.globalCompositeOperation = 'source-over';
    const vig = ctx.createRadialGradient(
      CANVAS_W / 2,
      CANVAS_H * 0.46,
      CANVAS_W * 0.26,
      CANVAS_W / 2,
      CANVAS_H * 0.5,
      CANVAS_H * 0.62,
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(4, 6, 12, 0.58)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }
  ctx.restore();
}

export function getPartCliffhangerLabel(
  language: 'fr' | 'en',
  nextPartNumber: number,
  customTemplate?: string,
): string {
  if (customTemplate && nextPartNumber === 2) {
    return customTemplate;
  }
  return language === 'fr'
    ? `ABONNE-TOI POUR LA PARTIE ${nextPartNumber}`
    : `FOLLOW FOR PART ${nextPartNumber}`;
}

/**
 * Automatically places clean scene-boundary cut points closest to every `sliceSec` (default 60s)
 * without cutting mid-sentence.
 */
export function autoSliceScenesByMinute(scenes: VideoScene[], sliceSec = 60): VideoScene[] {
  if (scenes.length <= 2) {
    return scenes.map((s) => ({ ...s, partBreakAfter: false }));
  }

  const durs = scenes.map((s) => Math.max(0.8, s.audioDurationSec || s.durationSec || 3.5));
  const totalDur = durs.reduce((a, b) => a + b, 0);
  if (totalDur < sliceSec * 1.25) {
    return scenes.map((s) => ({ ...s, partBreakAfter: false }));
  }

  const breakIndices = new Set<number>();
  let acc = 0;
  let nextBoundary = sliceSec;

  for (let i = 0; i < scenes.length - 1; i++) {
    acc += durs[i];
    const nextAcc = acc + durs[i + 1];
    const remainingAfter = totalDur - acc;

    if (acc >= nextBoundary - 6 && remainingAfter >= 18) {
      const distHere = Math.abs(acc - nextBoundary);
      const distNext = Math.abs(nextAcc - nextBoundary);
      if (distHere <= distNext || acc >= nextBoundary) {
        breakIndices.add(i);
        nextBoundary = acc + sliceSec;
      }
    }
  }

  return scenes.map((s, idx) => ({
    ...s,
    partBreakAfter: breakIndices.has(idx),
  }));
}

/**
 * Computes the list of 1-minute sliced Parts for a project based on explicit `partBreakAfter` flags
 * (or automatic 60-second slicing when in series mode with duration >= 75s).
 */
export function computeParts(project: VideoProject): VideoSegment[] {
  const scenes = project.scenes;
  if (scenes.length === 0) return [];

  const hasExplicitBreaks = scenes.some((s, idx) => idx < scenes.length - 1 && Boolean(s.partBreakAfter));
  const durs = scenes.map((s) => Math.max(0.8, s.audioDurationSec || s.durationSec || 3.5));
  const totalDur = durs.reduce((a, b) => a + b, 0);

  let effectiveScenes = scenes;
  if (!hasExplicitBreaks && (project.format === 'series' || totalDur >= 75)) {
    effectiveScenes = autoSliceScenesByMinute(scenes, 60);
  }

  const ranges: { startIdx: number; endIdx: number }[] = [];
  let segStart = 0;
  for (let i = 0; i < effectiveScenes.length; i++) {
    const isLast = i === effectiveScenes.length - 1;
    if (effectiveScenes[i].partBreakAfter || isLast) {
      ranges.push({ startIdx: segStart, endIdx: i });
      segStart = i + 1;
    }
  }

  const totalParts = ranges.length;
  let cursor = 0;
  return ranges.map((r, idx) => {
    const partNumber = idx + 1;
    let segDur = 0;
    for (let j = r.startIdx; j <= r.endIdx; j++) {
      segDur += durs[j];
    }
    const startSec = cursor;
    cursor += segDur;

    const isLastPart = partNumber === totalParts;
    const cliffhangerText =
      totalParts > 1 && !isLastPart
        ? getPartCliffhangerLabel(project.language, partNumber + 1, project.cliffhangerText)
        : '';

    return {
      partNumber,
      totalParts,
      startSec,
      endSec: cursor,
      durationSec: segDur + (cliffhangerText ? 1.35 : 0),
      sceneStartIndex: r.startIdx,
      sceneEndIndex: r.endIdx,
      cliffhangerText,
    };
  });
}

/**
 * Builds a standalone playable & exportable VideoProject for a single 1-minute Part.
 */
export function buildSegmentProject(project: VideoProject, segment: VideoSegment): VideoProject {
  const slicedScenes = project.scenes
    .slice(segment.sceneStartIndex, segment.sceneEndIndex + 1)
    .map((s) => ({ ...s, partBreakAfter: false }));

  const partLabel =
    project.language === 'fr'
      ? `Partie ${segment.partNumber}/${segment.totalParts}`
      : `Part ${segment.partNumber}/${segment.totalParts}`;

  const partCaption =
    segment.cliffhangerText
      ? `${partLabel} — ${project.caption || segment.cliffhangerText}`
      : `${partLabel} — ${project.caption || project.title}`;

  return {
    ...project,
    id: `${project.id}_part_${segment.partNumber}`,
    title: `${project.title} (${partLabel})`,
    caption: partCaption,
    cliffhangerText: segment.cliffhangerText,
    scenes: slicedScenes,
  };
}

export function buildTimeline(project: VideoProject): {
  entries: TimelineEntry[];
  totalDurationSec: number;
} {
  let cursor = 0;
  const entries: TimelineEntry[] = project.scenes.map((scene, index) => {
    const dur = Math.max(0.8, scene.audioDurationSec || scene.durationSec || 3.5);
    const entry: TimelineEntry = {
      scene,
      index,
      startSec: cursor,
      endSec: cursor + dur,
      durationSec: dur,
    };
    cursor += dur;
    return entry;
  });

  const cliffTail = Boolean(project.cliffhangerText) ? 1.35 : 0;
  return { entries, totalDurationSec: Math.max(0.5, cursor + cliffTail) };
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  project: VideoProject,
  globalTimeSec: number,
  showSubtitles = true,
) {
  const { entries, totalDurationSec } = buildTimeline(project);
  if (entries.length === 0) {
    ctx.fillStyle = '#0B0D12';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    return;
  }

  const clampedTime = Math.max(0, Math.min(globalTimeSec, totalDurationSec));
  const lastEntry = entries[entries.length - 1];
  const inCliffTail = Boolean(project.cliffhangerText) && clampedTime > lastEntry.endSec;

  const activeEntry =
    entries.find((e) => clampedTime >= e.startSec && clampedTime < e.endSec) || lastEntry;

  const scene = activeEntry.scene;
  const localT = inCliffTail ? activeEntry.durationSec : clampedTime - activeEntry.startSec;
  const progress = Math.max(0, Math.min(1, localT / activeEntry.durationSec));

  // Sample real-time voiceover amplitude envelope (20Hz) for stickman lip-sync
  let speechAmp = 0;
  if (!inCliffTail && scene.speechEnvelope && scene.speechEnvelope.length > 0) {
    const envIdx = Math.min(
      scene.speechEnvelope.length - 1,
      Math.max(0, Math.floor(localT * 20)),
    );
    speechAmp = scene.speechEnvelope[envIdx] || 0;
  }

  ctx.save();
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

  // Dynamic 2.5D camera transform
  let scale = 1.0;
  let tx = 0;
  let ty = 0;

  switch (scene.camera) {
    case 'zoom_in':
      scale = 1.0 + progress * 0.14;
      break;
    case 'zoom_out':
      scale = 1.15 - progress * 0.15;
      break;
    case 'pan_left':
      scale = 1.09;
      tx = 28 - progress * 56;
      break;
    case 'pan_right':
      scale = 1.09;
      tx = -28 + progress * 56;
      break;
    case 'whip_in': {
      const ease = 1 - Math.pow(1 - Math.min(1, progress * 3.2), 3);
      scale = 1.24 - ease * 0.18;
      break;
    }
    case 'shake':
      scale = 1.06;
      tx = Math.sin(localT * 46) * 9;
      ty = Math.cos(localT * 39) * 7;
      break;
    case 'dolly_push':
      scale = 1.02 + progress * 0.16;
      ty = -progress * 26;
      break;
    case 'static_punch':
    default:
      scale = progress < 0.08 ? 1.08 - (progress / 0.08) * 0.06 : 1.02;
      break;
  }

  // Smooth scene-to-scene transition dynamics over the first 0.22s of every cut
  const transitionStyle: TransitionStyle = project.transitionStyle || 'whip_pan';
  const transDur = 0.22;
  const inTransition = !inCliffTail && activeEntry.index > 0 && localT < transDur;
  const transP = inTransition ? Math.max(0, Math.min(1, localT / transDur)) : 1;
  const transEase = 1 - Math.pow(1 - transP, 3);

  let transTx = 0;
  let transScale = 1;
  if (inTransition) {
    if (transitionStyle === 'whip_pan') {
      const dir = activeEntry.index % 2 === 0 ? 1 : -1;
      transTx = dir * (1 - transEase) * 260;
      transScale = 1 + (1 - transEase) * 0.08;
    } else if (transitionStyle === 'zoom_punch') {
      transScale = 1 + (1 - transEase) * 0.26;
    }
  }

  ctx.translate(CANVAS_W / 2 + tx + transTx, CANVAS_H / 2 + ty);
  ctx.scale(scale * transScale, scale * transScale);
  ctx.translate(-CANVAS_W / 2, -CANVAS_H / 2);

  // 1. Visual Layer: V2 Real Generated Image OR Legacy Stickman 2.5D Backdrops
  const isStickmanMode = !project.visualStyle || project.visualStyle === 'stickman_2_5d';
  const realSceneImg = getOrLoadBackdropImage(scene.imageUrl);
  const mode: BackdropMode = project.backdropMode || 'ai_svg';
  const customImg =
    realSceneImg ||
    (isStickmanMode
      ? mode === 'ai_svg'
        ? getOrLoadBackdropImage(scene.customSvgUrl)
        : mode === 'openverse_toon'
          ? getOrLoadBackdropImage(scene.photoBackdropUrl)
          : null
      : null);

  if (customImg) {
    drawCoverImage(ctx, customImg, !realSceneImg && mode === 'openverse_toon', progress);
  } else if (isStickmanMode) {
    drawEnvironment(ctx, scene.environment, clampedTime, progress, scene.envVariant || 'default');
  } else {
    // Clean cinematic slate when a V2 visual-style scene has not yet received a generated raster image
    const grad = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
    grad.addColorStop(0, '#0F172A');
    grad.addColorStop(1, '#1E293B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  // 1b. Ambient animated atmosphere (subtle in real image modes, full in stickman mode)
  if (isStickmanMode || scene.ambientParticles === 'dust' || scene.ambientParticles === 'sunbeams') {
    drawAmbientParticles(ctx, scene.ambientParticles, clampedTime);
  }

  if (isStickmanMode) {
    // 2. Behind-character comic FX (ground cracks / aura)
    if (scene.effect === 'red_aura_cracks') {
      drawComicEffect(ctx, scene.effect, clampedTime, progress);
    }

    // 3. Detailed Rigged 2D Pill-Stickmen characters with lip-sync & squash-and-stretch entrance
    scene.characters.forEach((char, cIdx) => {
      const charSpeech = cIdx === 0 ? speechAmp : 0;
      drawStickman(ctx, char, clampedTime, localT, charSpeech);
    });

    // 4. Diegetic props (newspapers, banners, falling plaque, thermometer, stopwatch, anthro sack)
    drawDiegeticProp(ctx, scene.prop, clampedTime, progress);

    // 5. Foreground comic FX (splinters, cannon blast, speed lines, gold confetti)
    if (scene.effect !== 'red_aura_cracks') {
      drawComicEffect(ctx, scene.effect, clampedTime, progress);
    }
  }

  ctx.restore();

  // 5b. Studio Cinema Color Grading & Vignette (applied cleanly under subtitles)
  applyCinemaGrade(ctx, project.cinemaGrade || 'comic_vibrant');

  // Transition overlay effects (whip-pan motion streaks, diagonal comic wipe, or impact flash)
  if (inTransition) {
    if (transitionStyle === 'whip_pan') {
      const alpha = (1 - transEase) * 0.42;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.lineWidth = 6;
      for (let i = 0; i < 8; i++) {
        const y = 140 + i * 145;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(CANVAS_W, y);
        ctx.stroke();
      }
      ctx.restore();
    } else if (transitionStyle === 'comic_wipe') {
      const wipeX = -220 + transEase * (CANVAS_W + 460);
      ctx.save();
      ctx.fillStyle = '#111116';
      ctx.beginPath();
      ctx.moveTo(wipeX, 0);
      ctx.lineTo(wipeX + 220, 0);
      ctx.lineTo(wipeX + 70, CANVAS_H);
      ctx.lineTo(wipeX - 150, CANVAS_H);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#FF4D3D';
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.restore();
    } else if (transitionStyle === 'flash' || transitionStyle === 'zoom_punch') {
      const flash = (1 - transP) * (transitionStyle === 'flash' ? 0.48 : 0.24);
      ctx.fillStyle = `rgba(255, 255, 255, ${flash})`;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    }
  }

  // 6. Signature word-by-word Karaoke TikTok subtitles locked strictly to WAV speech bounds
  if (showSubtitles && !inCliffTail) {
    drawTikTokSubtitles(
      ctx,
      scene.narration,
      localT,
      activeEntry.durationSec,
      scene.speechStartSec,
      scene.speechEndSec,
      project.subtitleStyle || 'karaoke_gold',
      project.subtitlePosition || 'bottom',
    );
  }

  // 7. Part Cliffhanger Smash Card
  if (inCliffTail && project.cliffhangerText) {
    const tailElapsed = clampedTime - lastEntry.endSec;
    drawCliffhangerOverlay(ctx, project.cliffhangerText, tailElapsed / 1.35);
  }
}

/**
 * Renders a high-impact 9:16 (720x1280) TikTok Cover / Thumbnail PNG from any scene in the project.
 */
export function renderCoverFrame(
  ctx: CanvasRenderingContext2D,
  project: VideoProject,
  cover: CoverConfig,
) {
  const scene = project.scenes.find((s) => s.id === cover.sceneId) || project.scenes[0];
  ctx.save();
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

  if (!scene) {
    ctx.fillStyle = '#0B0D12';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.restore();
    return;
  }

  // 1. Background world or V2 real image
  const isStickmanMode = !project.visualStyle || project.visualStyle === 'stickman_2_5d';
  const realSceneImg = getOrLoadBackdropImage(scene.imageUrl);
  const mode: BackdropMode = project.backdropMode || 'ai_svg';
  const customImg =
    realSceneImg ||
    (isStickmanMode
      ? mode === 'ai_svg'
        ? getOrLoadBackdropImage(scene.customSvgUrl)
        : mode === 'openverse_toon'
          ? getOrLoadBackdropImage(scene.photoBackdropUrl)
          : null
      : null);

  if (customImg) {
    drawCoverImage(ctx, customImg, !realSceneImg && mode === 'openverse_toon');
  } else if (isStickmanMode) {
    drawEnvironment(ctx, scene.environment, 1.4, 0.45, scene.envVariant || 'default');
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
    grad.addColorStop(0, '#0F172A');
    grad.addColorStop(1, '#1E293B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  drawAmbientParticles(ctx, scene.ambientParticles, 1.4);

  // Subtle top & bottom cover contrast scrims for crisp thumbnail readability on TikTok profile grid
  const topScrim = ctx.createLinearGradient(0, 0, 0, 440);
  topScrim.addColorStop(0, 'rgba(9, 11, 16, 0.82)');
  topScrim.addColorStop(1, 'rgba(9, 11, 16, 0)');
  ctx.fillStyle = topScrim;
  ctx.fillRect(0, 0, CANVAS_W, 440);

  const botScrim = ctx.createLinearGradient(0, 820, 0, CANVAS_H);
  botScrim.addColorStop(0, 'rgba(9, 11, 16, 0)');
  botScrim.addColorStop(1, 'rgba(9, 11, 16, 0.84)');
  ctx.fillStyle = botScrim;
  ctx.fillRect(0, 820, CANVAS_W, 460);

  // 2. Expressive stickmen scaled slightly hero-size in lower center (Stickman 2.5D mode only)
  if (isStickmanMode) {
    scene.characters.forEach((char) => {
      drawStickman(ctx, { ...char, scale: Math.min(1.42, char.scale * 1.12) }, 1.2, 1.0, 0.35);
    });

    if (scene.effect !== 'none' && scene.effect !== 'red_aura_cracks') {
      drawComicEffect(ctx, scene.effect, 1.2, 0.45);
    }
  }

  applyCinemaGrade(ctx, project.cinemaGrade || 'comic_vibrant');

  // 3. Optional Top Episode Ribbon (e.g. PARTIE 1)
  const accent = cover.accentColor || '#FF4D3D';
  if (cover.badgeText.trim()) {
    ctx.save();
    ctx.translate(CANVAS_W / 2, 148);
    ctx.rotate(-0.025);
    ctx.font = '800 32px "Plus Jakarta Sans", sans-serif';
    const textW = Math.min(540, ctx.measureText(cover.badgeText.toUpperCase()).width + 64);
    ctx.beginPath();
    ctx.roundRect(-textW / 2, -32, textW, 64, 12);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.strokeStyle = '#111116';
    ctx.lineWidth = 6;
    ctx.stroke();

    ctx.fillStyle = accent === '#FACC15' || accent === '#FFFFFF' ? '#111116' : '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cover.badgeText.toUpperCase(), 0, 2);
    ctx.restore();
  }

  // 4. Bold 2-line shock headline with thick black cartoon stroke
  const headline = (cover.headline || project.title).trim().toUpperCase();
  if (headline) {
    const words = headline.split(/\s+/);
    const lines: string[] = [];
    let current = '';
    ctx.font = '900 72px "Plus Jakarta Sans", "Arial Black", sans-serif';
    for (const w of words) {
      const test = current ? `${current} ${w}` : w;
      if (ctx.measureText(test).width > 610 && current) {
        lines.push(current);
        current = w;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
    const displayLines = lines.slice(0, 3);

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    const startY = cover.badgeText.trim() ? 275 : 225;
    displayLines.forEach((line, idx) => {
      const y = startY + idx * 84;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 8;
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 20;
      ctx.strokeText(line, CANVAS_W / 2, y);
      ctx.restore();

      ctx.fillStyle = idx === displayLines.length - 1 && displayLines.length > 1 ? accent : '#FFFFFF';
      ctx.fillText(line, CANVAS_W / 2, y);
    });
    ctx.restore();
  }

  ctx.restore();
}
