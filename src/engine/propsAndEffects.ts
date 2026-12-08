import {
  AmbientParticles,
  ComicEffect,
  DiegeticProp,
  SubtitlePosition,
  SubtitleStyle,
} from '../types/video';
import { CANVAS_H, CANVAS_W } from './environments';

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxW: number,
  lineH: number,
) {
  const words = text.split(/\s+/);
  let line = '';
  let cy = y;
  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, cy);
      line = words[i];
      cy += lineH;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, cy);
}

/**
 * Rich animated environmental atmosphere layer (dust, embers, rain, bubbles, sparks, snow, sunbeams)
 */
export function drawAmbientParticles(
  ctx: CanvasRenderingContext2D,
  type: AmbientParticles | undefined,
  t: number,
) {
  if (!type || type === 'none') return;
  ctx.save();

  switch (type) {
    case 'dust': {
      for (let i = 0; i < 24; i++) {
        const x = ((i * 83 + t * (16 + (i % 4) * 5)) % (CANVAS_W + 40)) - 20;
        const y = ((i * 113 + Math.sin(t * 1.4 + i) * 30) % CANVAS_H + CANVAS_H) % CANVAS_H;
        const r = 2 + (i % 3) * 1.6;
        ctx.fillStyle = `rgba(255, 248, 220, ${0.22 + (i % 4) * 0.08})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'embers': {
      for (let i = 0; i < 28; i++) {
        const speed = 95 + (i % 5) * 35;
        const y = CANVAS_H - (((t * speed + i * 71) % (CANVAS_H + 80)) - 40);
        const x = ((i * 67) % CANVAS_W) + Math.sin(t * 3.5 + i) * 26;
        const r = 2.5 + (i % 3) * 1.8;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(251, 146, 60, 0.85)' : 'rgba(254, 240, 138, 0.9)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'rain': {
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      for (let i = 0; i < 42; i++) {
        const x = ((i * 53 - t * 180) % (CANVAS_W + 100) + (CANVAS_W + 100)) % (CANVAS_W + 100) - 50;
        const y = ((t * 780 + i * 89) % (CANVAS_H + 100)) - 50;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 10, y + 36);
        ctx.stroke();
      }
      break;
    }
    case 'bubbles': {
      for (let i = 0; i < 22; i++) {
        const speed = 65 + (i % 4) * 28;
        const y = CANVAS_H - (((t * speed + i * 93) % (CANVAS_H + 60)) - 30);
        const x = ((i * 79) % CANVAS_W) + Math.sin(t * 2.4 + i) * 18;
        const r = 5 + (i % 4) * 4;
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.65)';
        ctx.lineWidth = 2.5;
        ctx.fillStyle = 'rgba(186, 230, 253, 0.16)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      break;
    }
    case 'sparks': {
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (let i = 0; i < 20; i++) {
        const p = (t * 1.9 + i * 0.17) % 1;
        const x = ((i * 97) % CANVAS_W) + Math.cos(i) * p * 90;
        const y = 320 + ((i * 61) % 620) + p * p * 220;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - Math.cos(i) * 14, y - 14);
        ctx.stroke();
      }
      break;
    }
    case 'snow': {
      for (let i = 0; i < 36; i++) {
        const y = ((t * (70 + (i % 4) * 25) + i * 67) % (CANVAS_H + 40)) - 20;
        const x = ((i * 59) % CANVAS_W) + Math.sin(t * 1.8 + i) * 28;
        const r = 3 + (i % 3) * 2;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'sunbeams': {
      const shift = Math.sin(t * 0.8) * 35;
      for (let i = 0; i < 4; i++) {
        const bx = 90 + i * 175 + shift;
        const grad = ctx.createLinearGradient(bx, 0, bx + 120, 820);
        grad.addColorStop(0, 'rgba(254, 249, 195, 0.22)');
        grad.addColorStop(1, 'rgba(254, 249, 195, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(bx, 0);
        ctx.lineTo(bx + 90, 0);
        ctx.lineTo(bx + 260, 860);
        ctx.lineTo(bx + 110, 860);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    default:
      break;
  }

  ctx.restore();
}

export function drawDiegeticProp(
  ctx: CanvasRenderingContext2D,
  prop: DiegeticProp,
  t: number,
  progress: number,
) {
  if (!prop || prop.type === 'none') return;
  ctx.save();

  switch (prop.type) {
    case 'banner': {
      const y = 215 + Math.sin(t * 3) * 4;
      ctx.beginPath();
      ctx.roundRect(48, y, CANVAS_W - 96, 118, 12);
      ctx.fillStyle = '#FEF3C7';
      ctx.fill();
      ctx.strokeStyle = prop.accentColor || '#DC2626';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = '#111116';
      ctx.lineWidth = 3.5;
      ctx.strokeRect(56, y + 8, CANVAS_W - 112, 102);

      ctx.fillStyle = '#1E1B4B';
      ctx.font = '800 34px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      drawWrappedText(ctx, prop.primaryText.toUpperCase(), CANVAS_W / 2, y + 66, CANVAS_W - 140, 38);
      break;
    }

    case 'newspaper': {
      const pop = Math.min(1, progress * 4.5);
      const scale = 0.72 + pop * 0.28;
      ctx.translate(CANVAS_W / 2, 715);
      ctx.scale(scale, scale);
      ctx.rotate(Math.sin(t * 2.5) * 0.025);

      ctx.beginPath();
      ctx.roundRect(-195, -180, 390, 340, 8);
      ctx.fillStyle = '#F5EBDC';
      ctx.fill();
      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 5;
      ctx.stroke();

      ctx.fillStyle = '#292524';
      ctx.font = '700 22px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText(prop.secondaryText || 'THE DAILY HERALD', 0, -135);
      ctx.fillRect(-168, -122, 336, 4);

      ctx.fillStyle = '#111827';
      ctx.font = '900 32px Georgia, serif';
      drawWrappedText(ctx, prop.primaryText.toUpperCase(), 0, -76, 340, 38);

      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 3;
      ctx.strokeRect(-145, 22, 290, 112);
      ctx.fillStyle = '#E7D8C3';
      ctx.fillRect(-143, 24, 286, 108);
      ctx.fillStyle = '#57534E';
      ctx.font = '700 20px "JetBrains Mono", monospace';
      ctx.fillText('EXTRA EDITION', 0, 86);
      break;
    }

    case 'wall_note': {
      ctx.translate(155, 505);
      ctx.rotate(-0.04);
      ctx.beginPath();
      ctx.rect(-108, -110, 216, 225);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.fillStyle = '#2563EB';
      ctx.fillRect(-114, -120, 42, 18);
      ctx.fillRect(72, -120, 42, 18);

      ctx.fillStyle = prop.accentColor || '#F472B6';
      ctx.fillRect(-78, -82, 156, 52);
      ctx.strokeRect(-78, -82, 156, 52);

      ctx.fillStyle = '#0F172A';
      ctx.font = '800 20px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      drawWrappedText(ctx, prop.primaryText, 0, 6, 185, 25);
      if (prop.secondaryText) {
        ctx.fillStyle = '#DC2626';
        ctx.font = '800 18px "JetBrains Mono", monospace';
        drawWrappedText(ctx, prop.secondaryText, 0, 68, 185, 22);
      }
      break;
    }

    case 'falling_plaque': {
      ctx.translate(CANVAS_W / 2, 665);

      ctx.beginPath();
      ctx.roundRect(-175, -190, 350, 380, 56);
      ctx.fillStyle = '#A16207';
      ctx.fill();
      ctx.strokeStyle = '#1C1917';
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.fillStyle = '#334155';
      ctx.fillRect(-174, -118, 348, 22);
      ctx.fillRect(-174, 102, 348, 22);

      ctx.fillStyle = '#291509';
      ctx.font = '900 44px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText((prop.secondaryText || 'GARBAGE').toUpperCase(), 0, 14);

      const dropPhase = Math.max(0, (progress - 0.32) / 0.68);
      const dropY = dropPhase * dropPhase * 390;
      const dropRot = dropPhase * 0.48;
      ctx.save();
      ctx.translate(0, dropY);
      ctx.rotate(dropRot);
      ctx.beginPath();
      ctx.roundRect(-146, -42, 292, 84, 10);
      ctx.fillStyle = prop.accentColor || '#EAB308';
      ctx.fill();
      ctx.strokeStyle = '#422006';
      ctx.lineWidth = 5;
      ctx.stroke();

      ctx.fillStyle = '#422006';
      ctx.font = '900 36px Georgia, serif';
      ctx.fillText((prop.primaryText || 'LANGRAGE').toUpperCase(), 0, 12);
      ctx.restore();
      break;
    }

    case 'swatch': {
      ctx.translate(185, 485);
      ctx.rotate(-0.05);
      ctx.beginPath();
      ctx.roundRect(-92, -124, 184, 248, 12);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 5;
      ctx.stroke();

      ctx.fillStyle = prop.accentColor || '#F472B6';
      ctx.fillRect(-76, -108, 152, 168);
      ctx.strokeRect(-76, -108, 152, 168);

      ctx.fillStyle = '#111827';
      ctx.font = '800 24px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(prop.primaryText || 'P-618', 0, 96);
      break;
    }

    case 'calendar_thermo': {
      ctx.save();
      ctx.translate(495, 455);
      ctx.beginPath();
      ctx.roundRect(-115, -135, 230, 260, 12);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(-113, -133, 226, 72);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 24px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('CALENDAR', 0, -88);
      ctx.fillStyle = '#111827';
      ctx.font = '900 32px Georgia, serif';
      drawWrappedText(ctx, prop.primaryText.toUpperCase(), 0, -6, 200, 38);
      if (prop.secondaryText) {
        ctx.fillStyle = '#DC2626';
        ctx.font = '800 34px "JetBrains Mono", monospace';
        ctx.fillText(prop.secondaryText, 0, 86);
      }
      ctx.restore();

      ctx.save();
      ctx.translate(215, 460);
      ctx.beginPath();
      ctx.roundRect(-34, -145, 68, 285, 34);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 5;
      ctx.stroke();

      const mercH = 40 + Math.min(1, progress * 1.15) * 195;
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(-12, 95 - mercH, 24, mercH);
      ctx.beginPath();
      ctx.arc(0, 102, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'stopwatch': {
      ctx.translate(210, 445);
      const scale = 1 + Math.sin(t * 10) * 0.03;
      ctx.scale(scale, scale);

      ctx.beginPath();
      ctx.arc(0, 0, 96, 0, Math.PI * 2);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 8;
      ctx.stroke();

      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(-18, -118, 36, 22);
      ctx.strokeRect(-18, -118, 36, 22);

      const sweep = -Math.PI / 2 + Math.min(1, progress * 1.2) * (Math.PI * 0.5);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 76, -Math.PI / 2, sweep);
      ctx.closePath();
      ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
      ctx.fill();

      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(sweep) * 72, Math.sin(sweep) * 72);
      ctx.stroke();

      ctx.fillStyle = '#0F172A';
      ctx.font = '800 22px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(prop.primaryText || '15:00', 0, 56);
      break;
    }

    case 'anthro_prop': {
      const trembleX = Math.sin(t * 42) * 5;
      const trembleY = Math.cos(t * 36) * 3;
      ctx.translate(CANVAS_W / 2 + trembleX, 745 + trembleY);

      ctx.beginPath();
      ctx.moveTo(-70, -145);
      ctx.lineTo(-42, -92);
      ctx.quadraticCurveTo(-150, -30, -135, 118);
      ctx.quadraticCurveTo(0, 175, 135, 118);
      ctx.quadraticCurveTo(150, -30, 42, -92);
      ctx.lineTo(70, -145);
      ctx.quadraticCurveTo(0, -125, -70, -145);
      ctx.closePath();
      ctx.fillStyle = '#D6B17A';
      ctx.fill();
      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.fillStyle = '#92400E';
      ctx.fillRect(-52, -98, 104, 16);
      ctx.strokeRect(-52, -98, 104, 16);

      [-34, 34].forEach((ex) => {
        ctx.beginPath();
        ctx.arc(ex, -10, 26, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 4.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(ex + 4, -14, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#111116';
        ctx.fill();
      });
      ctx.strokeStyle = '#111116';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-64, -36);
      ctx.lineTo(-14, -50);
      ctx.moveTo(64, -36);
      ctx.lineTo(14, -50);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(82, -62);
      ctx.quadraticCurveTo(104, -22, 82, -6);
      ctx.quadraticCurveTo(60, -22, 82, -62);
      ctx.fillStyle = '#38BDF8';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.stroke();

      ctx.fillStyle = '#451A03';
      ctx.font = '900 36px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText((prop.primaryText || 'POWDER').toUpperCase(), 0, 96);
      break;
    }

    case 'sign_board': {
      ctx.translate(CANVAS_W / 2, 245);
      ctx.beginPath();
      ctx.roundRect(-235, -48, 470, 96, 12);
      ctx.fillStyle = prop.accentColor || '#F59E0B';
      ctx.fill();
      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.fillStyle = '#18181B';
      ctx.font = '900 36px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(prop.primaryText.toUpperCase(), 0, 13);
      break;
    }
    default:
      break;
  }

  ctx.restore();
}

export function drawComicEffect(
  ctx: CanvasRenderingContext2D,
  effect: ComicEffect,
  t: number,
  progress: number,
) {
  if (effect === 'none') return;
  ctx.save();

  switch (effect) {
    case 'red_aura_cracks': {
      const cx = CANVAS_W / 2;
      const cy = 965;
      const grad = ctx.createRadialGradient(cx, cy - 120, 30, cx, cy - 120, 320);
      grad.addColorStop(0, `rgba(239, 68, 68, ${0.42 + Math.sin(t * 16) * 0.14})`);
      grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 420, CANVAS_W, 860);

      const reach = Math.min(1, progress * 1.6);
      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 5;
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        const mx = cx + Math.cos(ang) * 120 * reach;
        const my = cy + Math.sin(ang) * 70 * reach;
        const ex = cx + Math.cos(ang + 0.18) * 260 * reach;
        const ey = cy + Math.sin(ang + 0.18) * 140 * reach;
        ctx.lineTo(mx, my);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = '#18181B';
        ctx.lineWidth = 5;
      }
      break;
    }

    case 'splinters': {
      for (let i = 0; i < 28; i++) {
        const seed = i * 97.3;
        const p = (progress * 1.8 + (i % 7) * 0.14) % 1;
        const x = 60 + p * 680 + Math.sin(seed) * 40;
        const y = 340 + ((seed * 3) % 580) + p * 120;
        const rot = seed + t * 9;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.beginPath();
        ctx.moveTo(-34, 0);
        ctx.lineTo(0, -7);
        ctx.lineTo(38, 0);
        ctx.lineTo(0, 7);
        ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? '#D97706' : '#92400E';
        ctx.fill();
        ctx.strokeStyle = '#1C1917';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }
      break;
    }

    case 'cannon_blast': {
      const flashAlpha = Math.max(0, 1 - progress * 2.8);
      if (flashAlpha > 0) {
        const gx = 240;
        const gy = 820;
        const grad = ctx.createRadialGradient(gx, gy, 15, gx, gy, 180);
        grad.addColorStop(0, `rgba(254, 240, 138, ${flashAlpha})`);
        grad.addColorStop(0.55, `rgba(249, 115, 22, ${flashAlpha})`);
        grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(gx, gy, 180, 0, Math.PI * 2);
        ctx.fill();
      }

      const bx = 250 + progress * 480;
      const by = 805 - Math.sin(progress * Math.PI) * 260;
      ctx.beginPath();
      ctx.arc(bx, by, 22, 0, Math.PI * 2);
      ctx.fillStyle = '#1E293B';
      ctx.fill();
      ctx.strokeStyle = '#09090B';
      ctx.lineWidth = 4;
      ctx.stroke();
      break;
    }

    case 'speed_lines': {
      const cx = CANVAS_W / 2;
      const cy = CANVAS_H / 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 4;
      for (let i = 0; i < 32; i++) {
        const ang = (i / 32) * Math.PI * 2 + Math.floor(t * 14) * 0.05;
        const r1 = 310 + (i % 3) * 45;
        const r2 = 820;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        ctx.lineTo(cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2);
        ctx.stroke();
      }
      break;
    }

    case 'confetti_gold': {
      for (let i = 0; i < 22; i++) {
        const x = ((i * 89) % (CANVAS_W - 60)) + 30 + Math.sin(t * 4 + i) * 24;
        const y = ((t * 210 + i * 73) % (CANVAS_H + 80)) - 40;
        ctx.beginPath();
        ctx.ellipse(x, y, 16, 12 * Math.abs(Math.cos(t * 5 + i)) + 4, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#FACC15';
        ctx.fill();
        ctx.strokeStyle = '#854D0E';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      break;
    }

    case 'train_pass': {
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.75)';
      ctx.lineWidth = 4;
      for (let i = 0; i < 6; i++) {
        const sx = 160 + ((t * 420 + i * 95) % 420);
        const sy = 1040 + (i % 3) * 32;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - 44, sy + 12);
        ctx.stroke();
      }
      break;
    }

    default:
      break;
  }

  ctx.restore();
}

export interface SubtitleChunk {
  text: string;
  startRatio: number;
  endRatio: number;
}

export function buildWordChunks(narration: string): SubtitleChunk[] {
  const rawWords = narration.trim().split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return [];

  const groups: string[] = [];
  let i = 0;
  while (i < rawWords.length) {
    const w = rawWords[i];
    const next = rawWords[i + 1];
    const shortPair = next && w.length <= 4 && next.length <= 7 && !/[.,!?…]$/.test(w);
    if (shortPair) {
      groups.push(`${w} ${next}`);
      i += 2;
    } else {
      groups.push(w);
      i += 1;
    }
  }

  const weights = groups.map((g) => {
    const base = Math.max(3, g.replace(/[^a-zA-ZÀ-ÿ0-9]/g, '').length);
    const pause = /[.!?…]$/.test(g) ? 4 : /[,;:]$/.test(g) ? 2 : 0;
    return base + pause;
  });
  const totalW = weights.reduce((a, b) => a + b, 0);

  let cursor = 0;
  return groups.map((text, idx) => {
    const startRatio = cursor / totalW;
    cursor += weights[idx];
    const endRatio = cursor / totalW;
    return { text, startRatio, endRatio };
  });
}

interface KaraokePhrase {
  words: Array<{ text: string; startRatio: number; endRatio: number }>;
  startRatio: number;
  endRatio: number;
}

function buildKaraokePhrases(narration: string): KaraokePhrase[] {
  const rawWords = narration.trim().split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return [];

  const weights = rawWords.map((w) => {
    const base = Math.max(2.5, w.replace(/[^a-zA-ZÀ-ÿ0-9]/g, '').length);
    const pause = /[.!?…]$/.test(w) ? 4 : /[,;:]$/.test(w) ? 2 : 0;
    return base + pause;
  });
  const totalW = weights.reduce((a, b) => a + b, 0);

  let cursor = 0;
  const timedWords = rawWords.map((text, idx) => {
    const startRatio = cursor / totalW;
    cursor += weights[idx];
    const endRatio = cursor / totalW;
    return { text, startRatio, endRatio };
  });

  // Group into snappy 2-3 word lines (max ~17 chars per line) so karaoke reading flows smoothly
  const phrases: KaraokePhrase[] = [];
  let i = 0;
  while (i < timedWords.length) {
    const group = [timedWords[i]];
    let charLen = timedWords[i].text.length;
    i += 1;
    while (
      i < timedWords.length &&
      group.length < 3 &&
      charLen + 1 + timedWords[i].text.length <= 17 &&
      !/[.!?…]$/.test(group[group.length - 1].text)
    ) {
      group.push(timedWords[i]);
      charLen += 1 + timedWords[i].text.length;
      i += 1;
    }
    phrases.push({
      words: group,
      startRatio: group[0].startRatio,
      endRatio: group[group.length - 1].endRatio,
    });
  }
  return phrases;
}

const KARAOKE_ACCENT: Record<SubtitleStyle, string> = {
  karaoke_gold: '#FACC15',
  karaoke_coral: '#FF4D3D',
  karaoke_cyan: '#38BDF8',
  classic_white: '#FFFFFF',
};

/**
 * Draws @alexi.yt1 bold TikTok subtitles locked strictly to [speechStartSec, speechEndSec],
 * with word-by-word colored karaoke pop highlight and customizable vertical anchor.
 */
export function drawTikTokSubtitles(
  ctx: CanvasRenderingContext2D,
  narration: string,
  localTimeSec: number,
  sceneDurationSec: number,
  speechStartSec?: number,
  speechEndSec?: number,
  style: SubtitleStyle = 'karaoke_gold',
  position: SubtitlePosition = 'bottom',
) {
  const sStart = speechStartSec !== undefined ? Math.max(0, speechStartSec) : 0;
  const sEnd =
    speechEndSec !== undefined && speechEndSec > sStart + 0.25
      ? Math.min(sceneDurationSec, speechEndSec)
      : sceneDurationSec;
  const speechSpan = Math.max(0.25, sEnd - sStart);
  const speechProgress = Math.max(0, Math.min(0.9999, (localTimeSec - sStart) / speechSpan));

  const anchorY = position === 'top' ? 270 : position === 'lower_mid' ? 835 : 955;

  // Classic single-chunk white style
  if (style === 'classic_white') {
    const chunks = buildWordChunks(narration);
    if (chunks.length === 0) return;
    const active =
      chunks.find((c) => speechProgress >= c.startRatio && speechProgress < c.endRatio) ||
      chunks[chunks.length - 1];
    if (!active) return;

    const chunkElapsedSec = Math.max(0, (speechProgress - active.startRatio) * speechSpan);
    const pop = chunkElapsedSec < 0.085 ? 1.14 - (chunkElapsedSec / 0.085) * 0.14 : 1.0;

    ctx.save();
    ctx.translate(CANVAS_W / 2, anchorY);
    ctx.scale(pop, pop);
    ctx.font = '800 58px "Plus Jakarta Sans", "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 6;
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 15;
    ctx.strokeText(active.text, 0, 0);
    ctx.restore();

    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(active.text, 0, 0);
    ctx.restore();
    return;
  }

  // Word-by-word colored Karaoke mode
  const phrases = buildKaraokePhrases(narration);
  if (phrases.length === 0) return;

  const activePhrase =
    phrases.find((p) => speechProgress >= p.startRatio && speechProgress < p.endRatio) ||
    phrases[phrases.length - 1];
  if (!activePhrase) return;

  const highlightColor = KARAOKE_ACCENT[style] || '#FACC15';
  const baseFontSize = activePhrase.words.map((w) => w.text).join(' ').length > 14 ? 50 : 56;

  ctx.save();
  ctx.font = `800 ${baseFontSize}px "Plus Jakarta Sans", "Arial Black", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const spaceW = ctx.measureText(' ').width * 1.15;
  const wordWidths = activePhrase.words.map((w) => ctx.measureText(w.text).width);
  const totalWidth =
    wordWidths.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, activePhrase.words.length - 1);

  let drawX = CANVAS_W / 2 - totalWidth / 2;

  activePhrase.words.forEach((word, idx) => {
    const w = wordWidths[idx];
    const centerX = drawX + w / 2;
    drawX += w + spaceW;

    const isSpokenNow = speechProgress >= word.startRatio && speechProgress < word.endRatio;
    const isLastFallback =
      idx === activePhrase.words.length - 1 && speechProgress >= word.startRatio;
    const activeWord = isSpokenNow || isLastFallback;

    const wordElapsedSec = Math.max(0, (speechProgress - word.startRatio) * speechSpan);
    const popScale = activeWord
      ? wordElapsedSec < 0.08
        ? 1.18 - (wordElapsedSec / 0.08) * 0.08
        : 1.09
      : 1.0;

    ctx.save();
    ctx.translate(centerX, anchorY);
    ctx.scale(popScale, popScale);

    ctx.save();
    ctx.shadowColor = activeWord ? 'rgba(0, 0, 0, 0.85)' : 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = activeWord ? 16 : 10;
    ctx.shadowOffsetY = 6;
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = activeWord ? 16 : 14;
    ctx.strokeText(word.text, 0, 0);
    ctx.restore();

    ctx.fillStyle = activeWord ? highlightColor : '#FFFFFF';
    ctx.fillText(word.text, 0, 0);
    ctx.restore();
  });

  ctx.restore();
}

export function drawCliffhangerOverlay(
  ctx: CanvasRenderingContext2D,
  text: string,
  revealProgress: number,
) {
  if (!text || revealProgress <= 0) return;
  const alpha = Math.min(1, revealProgress * 3.5);
  const scale = 0.85 + Math.min(1, revealProgress * 4) * 0.15;

  ctx.save();
  ctx.fillStyle = `rgba(9, 11, 16, ${alpha * 0.78})`;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  ctx.translate(CANVAS_W / 2, CANVAS_H / 2 - 20);
  ctx.scale(scale, scale);

  ctx.beginPath();
  ctx.roundRect(-290, -76, 580, 152, 18);
  ctx.fillStyle = '#FF4D3D';
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 36px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawWrappedText(ctx, text.toUpperCase(), 0, -4, 520, 44);
  ctx.restore();
}
