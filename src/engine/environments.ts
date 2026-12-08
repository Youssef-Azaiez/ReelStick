import { EnvironmentType } from '../types/video';

export const CANVAS_W = 720;
export const CANVAS_H = 1280;

function strokeFill(
  ctx: CanvasRenderingContext2D,
  fill: string | CanvasGradient,
  stroke = '#15151C',
  lw = 3.5,
) {
  ctx.fillStyle = fill;
  ctx.fill();
  if (lw > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

export function drawEnvironment(
  ctx: CanvasRenderingContext2D,
  env: EnvironmentType,
  t: number,
  progress: number,
  variant: string = 'default',
) {
  ctx.save();
  switch (env) {
    case 'canyon_railroad':
      drawCanyonRailroad(ctx, t, progress, variant);
      break;
    case 'prison_cell':
      drawPrisonCell(ctx, t, progress, variant);
      break;
    case 'prison_hall':
      drawPrisonHall(ctx, t, progress, variant);
      break;
    case 'pirate_deck':
      drawPirateDeck(ctx, t, progress, variant);
      break;
    case 'furnace_fort':
      drawFurnaceFort(ctx, t, progress, variant);
      break;
    case 'cannon_interior':
      drawCannonInterior(ctx, t, progress);
      break;
    case 'city_station':
      drawCityStation(ctx, t, progress);
      break;
    case 'lab_workshop':
      drawLabWorkshop(ctx, t, progress);
      break;
    case 'desert_horizon':
      drawDesertHorizon(ctx, t, progress, variant);
      break;
    case 'dark_dramatic':
    default:
      drawDarkDramatic(ctx, t, progress);
      break;
  }
  ctx.restore();
}

function drawCanyonRailroad(
  ctx: CanvasRenderingContext2D,
  t: number,
  progress: number,
  variant: string,
) {
  // Vibrant blue sky
  const sky = ctx.createLinearGradient(0, 0, 0, 620);
  sky.addColorStop(0, variant === 'summer_heat' ? '#F59E0B' : '#1D6FE8');
  sky.addColorStop(1, variant === 'summer_heat' ? '#FDE68A' : '#7BC4FF');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Stylized drifting clouds
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  for (let i = 0; i < 3; i++) {
    const cx = ((i * 290 + t * 18) % (CANVAS_W + 220)) - 110;
    const cy = 115 + (i % 2) * 58;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 85, 28, 0, 0, Math.PI * 2);
    ctx.ellipse(cx - 42, cy + 8, 45, 20, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 46, cy + 6, 52, 22, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Deep cobalt canyon abyss on right side
  const abyss = ctx.createLinearGradient(350, 420, 720, 1100);
  abyss.addColorStop(0, '#1D4ED8');
  abyss.addColorStop(0.55, '#1E3A8A');
  abyss.addColorStop(1, '#0F172A');
  ctx.fillStyle = abyss;
  ctx.fillRect(360, 450, CANVAS_W - 360, CANVAS_H - 450);

  // Far mesa ridge across abyss
  ctx.beginPath();
  ctx.moveTo(390, 490);
  ctx.lineTo(720, 430);
  ctx.lineTo(720, 660);
  ctx.lineTo(390, 630);
  ctx.closePath();
  strokeFill(ctx, '#C2410C', '#18181B', 3);

  // Left dramatic stratified red-orange canyon wall
  const strataColors = ['#B91C1C', '#EA580C', '#F97316', '#C2410C', '#DC2626', '#FB923C'];
  ctx.beginPath();
  ctx.moveTo(0, 160);
  ctx.lineTo(420, 470);
  ctx.lineTo(420, 760);
  ctx.lineTo(0, 820);
  ctx.closePath();
  strokeFill(ctx, '#D9480F', '#15151C', 4);

  // Horizontal canyon rock bands clipped in perspective
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = strataColors[i % strataColors.length];
    ctx.beginPath();
    ctx.moveTo(0, 170 + i * 54);
    ctx.lineTo(430, 475 + i * 24);
    ctx.lineTo(430, 492 + i * 24);
    ctx.lineTo(0, 200 + i * 54);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Gravel railroad bed in bold 3D perspective
  ctx.beginPath();
  ctx.moveTo(360, 640);
  ctx.lineTo(490, 640);
  ctx.lineTo(720, 1280);
  ctx.lineTo(0, 1280);
  ctx.closePath();
  strokeFill(ctx, '#9A887A', '#15151C', 4);

  // Wooden sleepers receding to vanishing point (425, 635)
  const vpX = 425;
  const vpY = 635;
  for (let i = 0; i < 14; i++) {
    const p = Math.pow(i / 13, 1.85);
    const y = vpY + 25 + p * 620;
    const halfW = 36 + p * 340;
    const h = 4 + p * 26;
    ctx.beginPath();
    ctx.rect(vpX - halfW, y, halfW * 2, h);
    strokeFill(ctx, i % 2 === 0 ? '#784E32' : '#694128', '#1C1917', 2.5);
  }

  // Two steel rails with visible intentional gaps!
  const drawRail = (offsetBottom: number, offsetTop: number) => {
    ctx.lineCap = 'butt';
    // Segment 1 (far)
    ctx.beginPath();
    ctx.moveTo(vpX + offsetTop, vpY + 22);
    ctx.lineTo(vpX + offsetTop + (offsetBottom - offsetTop) * 0.45, vpY + 22 + 640 * 0.45);
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = 18;
    ctx.stroke();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 10;
    ctx.stroke();

    // Intentional finger-wide gap at ~48%
    ctx.beginPath();
    ctx.moveTo(vpX + offsetTop + (offsetBottom - offsetTop) * 0.5, vpY + 22 + 640 * 0.5);
    ctx.lineTo(vpX + offsetBottom, CANVAS_H + 10);
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = 24;
    ctx.stroke();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 14;
    ctx.stroke();
  };

  drawRail(-205, -20);
  drawRail(205, 20);

  // Telegraph poles along cliffside
  for (let i = 0; i < 4; i++) {
    const f = 0.25 + i * 0.22;
    const px = 45 + f * 310;
    const py = 740 - f * 120;
    const ph = 240 - f * 145;
    ctx.strokeStyle = '#3F2719';
    ctx.lineWidth = 10 - f * 5;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, py - ph);
    ctx.moveTo(px - 22 * (1 - f * 0.5), py - ph + 18);
    ctx.lineTo(px + 22 * (1 - f * 0.5), py - ph + 18);
    ctx.stroke();
  }

  // Distant approaching steam locomotive in background
  const trainScale = 0.42 + progress * 0.14;
  const tx = vpX + 8;
  const ty = vpY - 22;
  ctx.save();
  ctx.translate(tx, ty);
  ctx.scale(trainScale, trainScale);

  // Billowing black smoke plume
  for (let s = 0; s < 5; s++) {
    const sy = -110 - s * 44 - Math.sin(t * 5 + s) * 8;
    const sx = Math.sin(t * 3 + s * 0.9) * 18;
    ctx.fillStyle = `rgba(20, 22, 28, ${0.85 - s * 0.13})`;
    ctx.beginPath();
    ctx.arc(sx, sy, 32 + s * 14, 0, Math.PI * 2);
    ctx.fill();
  }
  // Boiler body
  ctx.beginPath();
  ctx.roundRect(-78, -65, 156, 130, 22);
  strokeFill(ctx, '#1E293B', '#09090B', 6);
  // Bright yellow headlight + glow
  ctx.fillStyle = 'rgba(253, 224, 71, 0.32)';
  ctx.beginPath();
  ctx.arc(0, -10, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -10, 26, 0, Math.PI * 2);
  strokeFill(ctx, '#FEF08A', '#09090B', 5);
  // Red cowcatcher
  ctx.beginPath();
  ctx.moveTo(-78, 65);
  ctx.lineTo(78, 65);
  ctx.lineTo(96, 108);
  ctx.lineTo(-96, 108);
  ctx.closePath();
  strokeFill(ctx, '#DC2626', '#09090B', 5);
  ctx.restore();
}

function drawPrisonCell(
  ctx: CanvasRenderingContext2D,
  t: number,
  progress: number,
  variant: string,
) {
  const isFullPink = variant === 'pink_full';
  const isHalfPink = variant === 'pink_half';

  const baseWall = isFullPink ? '#F472B6' : '#3B6680';
  const sideWall = isFullPink ? '#EC4899' : '#2C4E63';
  const floorCol = isFullPink ? '#9CA3AF' : '#526575';

  // Back wall
  ctx.fillStyle = baseWall;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Left & Right perspective walls
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(145, 220);
  ctx.lineTo(145, 920);
  ctx.lineTo(0, 1180);
  ctx.closePath();
  strokeFill(ctx, sideWall, '#111827', 4);

  ctx.beginPath();
  ctx.moveTo(CANVAS_W, 0);
  ctx.lineTo(CANVAS_W - 145, 220);
  ctx.lineTo(CANVAS_W - 145, 920);
  ctx.lineTo(CANVAS_W, 1180);
  ctx.closePath();
  strokeFill(ctx, sideWall, '#111827', 4);

  // Ceiling
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(CANVAS_W, 0);
  ctx.lineTo(CANVAS_W - 145, 220);
  ctx.lineTo(145, 220);
  ctx.closePath();
  strokeFill(ctx, isFullPink ? '#DB2777' : '#244154', '#111827', 4);

  // Concrete floor
  ctx.beginPath();
  ctx.moveTo(145, 920);
  ctx.lineTo(CANVAS_W - 145, 920);
  ctx.lineTo(CANVAS_W, 1280);
  ctx.lineTo(0, 1280);
  ctx.closePath();
  strokeFill(ctx, floorCol, '#111827', 4);

  // Brick grid on back wall
  ctx.strokeStyle = isFullPink ? 'rgba(131, 24, 67, 0.35)' : 'rgba(15, 23, 42, 0.38)';
  ctx.lineWidth = 2.5;
  for (let row = 0; row < 15; row++) {
    const y = 220 + row * 47;
    ctx.beginPath();
    ctx.moveTo(145, y);
    ctx.lineTo(CANVAS_W - 145, y);
    ctx.stroke();
    const offset = row % 2 === 0 ? 0 : 38;
    for (let x = 145 + offset; x < CANVAS_W - 145; x += 76) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + 47);
      ctx.stroke();
    }
  }

  // If pink_half: live neon pink paint vertical roller stripes appearing on the blue bricks!
  if (isHalfPink) {
    const stripeH = 120 + progress * 460;
    ctx.save();
    ctx.fillStyle = '#F43F9B';
    ctx.beginPath();
    ctx.roundRect(235, 310, 62, stripeH, 16);
    ctx.roundRect(310, 340, 56, Math.max(40, stripeH - 70), 16);
    ctx.fill();
    ctx.strokeStyle = '#9D174D';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  // Barred jail window (high center-right)
  ctx.beginPath();
  ctx.rect(280, 290, 160, 96);
  strokeFill(ctx, '#E0F2FE', '#111827', 5);
  ctx.strokeStyle = '#1F2937';
  ctx.lineWidth = 6;
  for (let i = 1; i <= 4; i++) {
    ctx.beginPath();
    ctx.moveTo(280 + i * 32, 290);
    ctx.lineTo(280 + i * 32, 386);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(280, 338);
  ctx.lineTo(440, 338);
  ctx.stroke();

  // Volumetric sunlight god-ray casting diagonally down
  ctx.save();
  const rayGrad = ctx.createLinearGradient(360, 320, 140, 760);
  rayGrad.addColorStop(0, 'rgba(255,255,255,0.38)');
  rayGrad.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = rayGrad;
  ctx.beginPath();
  ctx.moveTo(280, 290);
  ctx.lineTo(440, 290);
  ctx.lineTo(240, 820);
  ctx.lineTo(60, 760);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Fluorescent ceiling fixture
  ctx.beginPath();
  ctx.roundRect(240, 108, 240, 32, 6);
  strokeFill(ctx, '#E2E8F0', '#111827', 4);
  ctx.fillStyle = `rgba(255, 255, 255, ${0.8 + Math.sin(t * 14) * 0.06})`;
  ctx.fillRect(256, 118, 208, 12);

  // Metal prison bench on right
  ctx.beginPath();
  ctx.roundRect(470, 780, 145, 24, 5);
  strokeFill(ctx, '#94A3B8', '#111827', 4);
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(490, 804);
  ctx.lineTo(490, 915);
  ctx.moveTo(595, 804);
  ctx.lineTo(595, 915);
  ctx.stroke();
}

function drawPrisonHall(
  ctx: CanvasRenderingContext2D,
  _t: number,
  _progress: number,
  variant: string,
) {
  // Cool steel-blue jail corridor
  const bg = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
  bg.addColorStop(0, '#1E3A5F');
  bg.addColorStop(0.65, '#365B7D');
  bg.addColorStop(1, '#475569');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Upper mezzanine walkway
  ctx.beginPath();
  ctx.rect(0, 330, CANVAS_W, 44);
  strokeFill(ctx, '#1E293B', '#09090B', 4);
  // Railings
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, 260);
  ctx.lineTo(CANVAS_W, 260);
  for (let x = 20; x < CANVAS_W; x += 36) {
    ctx.moveTo(x, 260);
    ctx.lineTo(x, 330);
  }
  ctx.stroke();

  // "POD C" overhead sign
  ctx.beginPath();
  ctx.roundRect(240, 130, 240, 62, 8);
  strokeFill(ctx, '#CBD5E1', '#0F172A', 4);
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 32px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('POD C', 360, 173);

  // Cell door C-4 in center (glowing pink inside if pink_full!)
  ctx.beginPath();
  ctx.rect(240, 440, 240, 420);
  strokeFill(ctx, variant === 'pink_full' ? '#F472B6' : '#1E293B', '#0F172A', 5);

  // Cell label plaque
  ctx.beginPath();
  ctx.roundRect(318, 396, 84, 34, 6);
  strokeFill(ctx, '#E2E8F0', '#0F172A', 3);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.fillText('C-4', 360, 420);

  // Open heavy steel door angled left
  ctx.beginPath();
  ctx.moveTo(240, 440);
  ctx.lineTo(132, 466);
  ctx.lineTo(132, 892);
  ctx.lineTo(240, 860);
  ctx.closePath();
  strokeFill(ctx, '#64748B', '#0F172A', 5);

  // Floor with bright yellow safety line
  ctx.beginPath();
  ctx.rect(0, 860, CANVAS_W, 420);
  strokeFill(ctx, '#64748B', '#0F172A', 4);
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(0, 965, CANVAS_W, 18);
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 965, CANVAS_W, 18);

  // Canteen table in foreground for arm-wrestle / guards scene
  ctx.beginPath();
  ctx.roundRect(225, 890, 270, 30, 8);
  strokeFill(ctx, '#CBD5E1', '#0F172A', 4);
  ctx.fillStyle = '#475569';
  ctx.fillRect(260, 920, 22, 110);
  ctx.fillRect(438, 920, 22, 110);
}

function drawPirateDeck(
  ctx: CanvasRenderingContext2D,
  t: number,
  _progress: number,
  variant: string,
) {
  // Tropical sky
  const sky = ctx.createLinearGradient(0, 0, 0, 580);
  sky.addColorStop(0, variant === 'hot_glow' ? '#DC2626' : '#0284C7');
  sky.addColorStop(1, variant === 'hot_glow' ? '#FDBA74' : '#BAE6FD');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, CANVAS_W, 580);

  // Tropical cliffs with waterfall in background
  const cliffX = [85, 515];
  cliffX.forEach((cx, i) => {
    ctx.beginPath();
    ctx.moveTo(cx, 540);
    ctx.lineTo(cx + 25, 220 + i * 35);
    ctx.lineTo(cx + 125, 210 + i * 35);
    ctx.lineTo(cx + 150, 540);
    ctx.closePath();
    strokeFill(ctx, '#C2956E', '#1C1917', 4);

    // Lush green foliage cap
    ctx.beginPath();
    ctx.ellipse(cx + 75, 215 + i * 35, 76, 30, 0, 0, Math.PI * 2);
    strokeFill(ctx, '#22C55E', '#14532D', 4);
  });

  // Animated shimmering waterfall on right cliff
  ctx.fillStyle = '#E0F2FE';
  ctx.fillRect(576, 255, 24, 285);
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  const wfY = (t * 140) % 240;
  ctx.fillRect(580, 260 + wfY, 12, 34);

  // Turquoise ocean with rocking wave bands
  const sea = ctx.createLinearGradient(0, 520, 0, 740);
  sea.addColorStop(0, '#0EA5E9');
  sea.addColorStop(1, '#0369A1');
  ctx.fillStyle = sea;
  ctx.fillRect(0, 520, CANVAS_W, 240);

  // Animated sea foam lines
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 4;
  for (let i = 0; i < 6; i++) {
    const wx = ((i * 150 + t * 35) % (CANVAS_W + 100)) - 50;
    const wy = 555 + i * 26;
    ctx.beginPath();
    ctx.moveTo(wx, wy);
    ctx.quadraticCurveTo(wx + 35, wy - 7, wx + 70, wy);
    ctx.stroke();
  }

  // Distant enemy warship silhouette
  ctx.save();
  const shipBob = Math.sin(t * 2.5) * 6;
  ctx.translate(325, 498 + shipBob);
  ctx.beginPath();
  ctx.moveTo(-78, 0);
  ctx.lineTo(84, 0);
  ctx.lineTo(66, 28);
  ctx.lineTo(-62, 28);
  ctx.closePath();
  strokeFill(ctx, '#1E293B', '#09090B', 3);
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(-66, 8, 134, 6);
  // Sails
  [-36, 6, 44].forEach((mx) => {
    ctx.fillStyle = '#FEF3C7';
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = 2.5;
    ctx.fillRect(mx - 14, -76, 28, 66);
    ctx.strokeRect(mx - 14, -76, 28, 66);
  });
  ctx.restore();

  // Foreground pirate ship wooden rail & deck planks
  ctx.beginPath();
  ctx.rect(0, 680, CANVAS_W, 74);
  strokeFill(ctx, '#92400E', '#1C1917', 5);

  ctx.beginPath();
  ctx.rect(0, 754, CANVAS_W, CANVAS_H - 754);
  strokeFill(ctx, '#B45309', '#1C1917', 4);

  // Perspective deck planks
  ctx.strokeStyle = '#451A03';
  ctx.lineWidth = 3;
  for (let i = -4; i <= 10; i++) {
    ctx.beginPath();
    ctx.moveTo(360 + i * 62, 754);
    ctx.lineTo(360 + i * 145, CANVAS_H);
    ctx.stroke();
  }

  // Heavy iron cannon on wooden carriage (left foreground)
  ctx.save();
  ctx.translate(155, 835);
  ctx.beginPath();
  ctx.roundRect(-80, 12, 160, 56, 8);
  strokeFill(ctx, '#B91C1C', '#18181B', 4);
  // Cannon barrel
  ctx.beginPath();
  ctx.moveTo(-88, -22);
  ctx.lineTo(92, -32);
  ctx.lineTo(92, 22);
  ctx.lineTo(-88, 28);
  ctx.closePath();
  strokeFill(ctx, '#475569', '#09090B', 5);
  // Wheels
  [-50, 48].forEach((wx) => {
    ctx.beginPath();
    ctx.arc(wx, 68, 22, 0, Math.PI * 2);
    strokeFill(ctx, '#78350F', '#18181B', 4);
  });
  ctx.restore();

  // Wooden barrel on right
  ctx.beginPath();
  ctx.roundRect(535, 815, 118, 152, 22);
  strokeFill(ctx, '#9A5B25', '#1C1917', 4);
  ctx.fillStyle = '#334155';
  ctx.fillRect(536, 848, 116, 12);
  ctx.fillRect(536, 922, 116, 12);
}

function drawFurnaceFort(
  ctx: CanvasRenderingContext2D,
  t: number,
  _progress: number,
  _variant: string,
) {
  // Bright coastal sky & sea
  const sky = ctx.createLinearGradient(0, 0, 0, 560);
  sky.addColorStop(0, '#0284C7');
  sky.addColorStop(1, '#BAE6FD');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, CANVAS_W, 560);

  ctx.fillStyle = '#0369A1';
  ctx.fillRect(0, 520, CANVAS_W, 180);

  // Stone fort floor tiles
  ctx.beginPath();
  ctx.rect(0, 700, CANVAS_W, CANVAS_H - 700);
  strokeFill(ctx, '#A8A29E', '#1C1917', 4);
  ctx.strokeStyle = '#57534E';
  ctx.lineWidth = 3;
  for (let y = 760; y < CANVAS_H; y += 72) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CANVAS_W, y);
    ctx.stroke();
  }

  // Brick Hot-Shot Furnace
  ctx.beginPath();
  ctx.roundRect(105, 355, 420, 415, [60, 60, 10, 10]);
  strokeFill(ctx, '#C2410C', '#18181B', 5);

  // Chimney
  ctx.beginPath();
  ctx.rect(255, 195, 120, 165);
  strokeFill(ctx, '#9A3412', '#18181B', 5);

  // Glowing molten furnace hearth
  const glow = ctx.createRadialGradient(315, 620, 20, 315, 620, 155);
  glow.addColorStop(0, '#FEF08A');
  glow.addColorStop(0.45, '#F97316');
  glow.addColorStop(1, '#7C2D12');
  ctx.beginPath();
  ctx.roundRect(195, 515, 240, 205, [36, 36, 8, 8]);
  strokeFill(ctx, glow, '#18181B', 6);

  // Animated flames & glowing red-hot cannonballs inside hearth
  for (let i = 0; i < 4; i++) {
    const bx = 235 + i * 52;
    const by = 678;
    const pulse = 1 + Math.sin(t * 9 + i) * 0.08;
    ctx.beginPath();
    ctx.arc(bx, by, 22 * pulse, 0, Math.PI * 2);
    strokeFill(ctx, '#FB923C', '#7C2D12', 3);
    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.arc(bx - 6, by - 6, 7, 0, Math.PI * 2);
    ctx.fill();
  }

  // Animated rising embers
  ctx.fillStyle = '#FEF08A';
  for (let e = 0; e < 12; e++) {
    const ex = 215 + ((e * 37) % 200) + Math.sin(t * 4 + e) * 14;
    const ey = 700 - ((t * 90 + e * 55) % 210);
    ctx.beginPath();
    ctx.arc(ex, ey, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Pile of black iron cannonballs on left
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3 - row; col++) {
      ctx.beginPath();
      ctx.arc(82 + col * 34 + row * 17, 790 - row * 28, 18, 0, Math.PI * 2);
      strokeFill(ctx, '#1E293B', '#09090B', 3.5);
    }
  }
}

function drawCannonInterior(ctx: CanvasRenderingContext2D, t: number, progress: number) {
  // Dramatic POV looking deep down the metallic cannon barrel
  const bg = ctx.createRadialGradient(360, 520, 60, 360, 520, 560);
  bg.addColorStop(0, '#64748B');
  bg.addColorStop(0.55, '#334155');
  bg.addColorStop(1, '#0F172A');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Concentric barrel rifling rings
  for (let r = 140; r < 680; r += 85) {
    ctx.beginPath();
    ctx.arc(360, 520, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(15,23,42,0.45)';
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  // Soaking wet plug barrier with water droplets
  ctx.beginPath();
  ctx.arc(360, 440, 175, 0, Math.PI * 2);
  strokeFill(ctx, '#92400E', '#1C1917', 6);
  ctx.fillStyle = '#38BDF8';
  for (let d = 0; d < 10; d++) {
    const dx = 240 + (d * 27) % 240;
    const dy = 330 + ((t * 60 + d * 42) % 210);
    ctx.beginPath();
    ctx.ellipse(dx, dy, 5, 11, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Glowing molten cannonball approaching from upper right!
  const ballScale = 0.65 + progress * 0.45;
  const bx = 540 - progress * 90;
  const by = 290 + progress * 75;
  ctx.save();
  const heat = ctx.createRadialGradient(bx, by, 10, bx, by, 120 * ballScale);
  heat.addColorStop(0, '#FEF08A');
  heat.addColorStop(0.5, '#F97316');
  heat.addColorStop(1, 'rgba(239,68,68,0)');
  ctx.fillStyle = heat;
  ctx.beginPath();
  ctx.arc(bx, by, 120 * ballScale, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(bx, by, 58 * ballScale, 0, Math.PI * 2);
  strokeFill(ctx, '#FB923C', '#7C2D12', 5);
  ctx.restore();
}

function drawCityStation(ctx: CanvasRenderingContext2D, t: number, _progress: number) {
  // Bright arched glass-and-iron train terminal
  const sky = ctx.createLinearGradient(0, 0, 0, 520);
  sky.addColorStop(0, '#2563EB');
  sky.addColorStop(1, '#93C5FD');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, CANVAS_W, 560);

  // Glass arched roof ribs
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 6;
  for (let r = 180; r <= 540; r += 90) {
    ctx.beginPath();
    ctx.arc(360, 460, r, Math.PI, 0);
    ctx.stroke();
  }

  // Red-brick grand station facade
  ctx.beginPath();
  ctx.rect(0, 440, CANVAS_W, 380);
  strokeFill(ctx, '#B91C1C', '#18181B', 4);

  // Arched golden windows
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.roundRect(36 + i * 138, 525, 96, 150, [48, 48, 0, 0]);
    strokeFill(ctx, '#FEF3C7', '#18181B', 4);
  }

  // Station clock
  ctx.beginPath();
  ctx.arc(360, 395, 58, 0, Math.PI * 2);
  strokeFill(ctx, '#FEF9C3', '#18181B', 6);
  ctx.strokeStyle = '#18181B';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(360, 395);
  ctx.lineTo(360, 355);
  ctx.moveTo(360, 395);
  ctx.lineTo(360 + Math.cos(t) * 32, 395 + Math.sin(t) * 32);
  ctx.stroke();

  // Warm wooden platform
  ctx.beginPath();
  ctx.rect(0, 810, CANVAS_W, 470);
  strokeFill(ctx, '#A16207', '#18181B', 4);
  ctx.strokeStyle = '#451A03';
  ctx.lineWidth = 2.5;
  for (let y = 840; y < CANVAS_H; y += 38) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CANVAS_W, y);
    ctx.stroke();
  }
}

function drawLabWorkshop(ctx: CanvasRenderingContext2D, _t: number, _progress: number) {
  // Warm cream workshop wall
  ctx.fillStyle = '#E5E7EB';
  ctx.fillRect(0, 0, CANVAS_W, 820);

  // Sunlit paned window on right
  ctx.beginPath();
  ctx.rect(420, 175, 220, 260);
  strokeFill(ctx, '#E0F2FE', '#1F2937', 5);
  ctx.strokeStyle = '#1F2937';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(530, 175);
  ctx.lineTo(530, 435);
  ctx.moveTo(420, 305);
  ctx.lineTo(640, 305);
  ctx.stroke();

  // Paint / Chemical Shelf on left
  ctx.beginPath();
  ctx.rect(58, 220, 260, 24);
  ctx.rect(58, 345, 260, 24);
  strokeFill(ctx, '#475569', '#0F172A', 4);

  const jarColors = ['#EF4444', '#EC4899', '#3B82F6', '#10B981', '#F59E0B'];
  jarColors.forEach((col, i) => {
    ctx.beginPath();
    ctx.roundRect(76 + i * 46, 168, 36, 52, 6);
    strokeFill(ctx, col, '#0F172A', 3.5);
  });

  // Floor
  ctx.fillStyle = '#64748B';
  ctx.fillRect(0, 820, CANVAS_W, 460);

  // Heavy wooden workbench + green cutting mat in foreground
  ctx.beginPath();
  ctx.rect(36, 775, 648, 58);
  strokeFill(ctx, '#B45309', '#1C1917', 5);
  ctx.beginPath();
  ctx.rect(175, 784, 370, 38);
  strokeFill(ctx, '#059669', '#064E3B', 3);

  // Paint can on digital scale
  ctx.beginPath();
  ctx.roundRect(300, 685, 118, 96, 8);
  strokeFill(ctx, '#F8FAFC', '#0F172A', 4);
  ctx.fillStyle = '#F43F9B';
  ctx.fillRect(306, 704, 106, 32);
}

function drawDesertHorizon(
  ctx: CanvasRenderingContext2D,
  t: number,
  _progress: number,
  variant: string,
) {
  const hot = variant === 'summer_heat';
  const sky = ctx.createLinearGradient(0, 0, 0, 660);
  sky.addColorStop(0, hot ? '#DC2626' : '#0284C7');
  sky.addColorStop(1, hot ? '#FDE047' : '#BAE6FD');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, CANVAS_W, 660);

  // Blazing sun with heat rings
  const sunPulse = 64 + Math.sin(t * 5) * 6;
  ctx.fillStyle = 'rgba(254, 240, 138, 0.35)';
  ctx.beginPath();
  ctx.arc(540, 210, sunPulse + 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(540, 210, sunPulse, 0, Math.PI * 2);
  strokeFill(ctx, '#FEF08A', '#EA580C', 4);

  // Distant flat-top mesas
  ctx.beginPath();
  ctx.moveTo(0, 640);
  ctx.lineTo(100, 490);
  ctx.lineTo(275, 490);
  ctx.lineTo(350, 640);
  ctx.lineTo(440, 535);
  ctx.lineTo(630, 535);
  ctx.lineTo(720, 640);
  ctx.closePath();
  strokeFill(ctx, '#C2410C', '#1C1917', 4);

  // Bright ochre desert plain
  const sand = ctx.createLinearGradient(0, 635, 0, CANVAS_H);
  sand.addColorStop(0, '#F97316');
  sand.addColorStop(1, '#EA580C');
  ctx.fillStyle = sand;
  ctx.fillRect(0, 635, CANVAS_W, CANVAS_H - 635);
}

function drawDarkDramatic(ctx: CanvasRenderingContext2D, t: number, _progress: number) {
  const grad = ctx.createRadialGradient(360, 560, 50, 360, 560, 760);
  grad.addColorStop(0, '#334155');
  grad.addColorStop(0.6, '#1E293B');
  grad.addColorStop(1, '#09090B');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Subtle rotating spotlight beams
  ctx.save();
  ctx.translate(360, 560);
  ctx.rotate(t * 0.2);
  for (let i = 0; i < 8; i++) {
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-42, -900);
    ctx.lineTo(42, -900);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Stage ground ellipse
  ctx.beginPath();
  ctx.ellipse(360, 960, 290, 52, 0, 0, Math.PI * 2);
  strokeFill(ctx, 'rgba(15, 23, 42, 0.72)', '#475569', 3);
}
