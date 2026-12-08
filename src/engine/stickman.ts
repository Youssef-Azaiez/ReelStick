import { CharacterCostume, CharacterExpression, HatType, SceneCharacter } from '../types/video';
import { CANVAS_H, CANVAS_W } from './environments';

interface CostumePalette {
  shirt: string;
  pants: string;
  shoe: string;
  accent?: string;
  stripes?: string;
  tie?: string;
  badge?: boolean;
  vest?: string;
  armor?: boolean;
  cape?: string;
  stethoscope?: boolean;
  spacesuit?: boolean;
}

const COSTUME_STYLES: Record<CharacterCostume, CostumePalette> = {
  engineer: { shirt: '#2DD4BF', pants: '#1F2937', shoe: '#451A03', accent: '#DC2626', vest: '#0F766E' },
  tycoon: { shirt: '#F8FAFC', pants: '#18181B', shoe: '#18181B', vest: '#EAB308', tie: '#18181B' },
  guard: { shirt: '#1E3A8A', pants: '#172554', shoe: '#0F172A', badge: true, accent: '#FACC15' },
  scientist: { shirt: '#F8FAFC', pants: '#334155', shoe: '#1E293B', tie: '#92400E' },
  inmate: { shirt: '#F1F5F9', pants: '#3B82F6', shoe: '#334155', accent: '#EF4444' },
  pirate_red: { shirt: '#F8FAFC', pants: '#1E293B', shoe: '#451A03', stripes: '#DC2626' },
  pirate_blue: { shirt: '#F8FAFC', pants: '#1E293B', shoe: '#451A03', stripes: '#2563EB' },
  navy: { shirt: '#1D4ED8', pants: '#0F172A', shoe: '#0F172A', vest: '#1E3A8A', accent: '#FACC15' },
  civilian: { shirt: '#D97706', pants: '#292524', shoe: '#44403C', vest: '#78350F' },
  worker: { shirt: '#65A30D', pants: '#3F3F46', shoe: '#451A03', accent: '#F59E0B' },
  knight: { shirt: '#CBD5E1', pants: '#475569', shoe: '#334155', armor: true, accent: '#DC2626' },
  astronaut: { shirt: '#F8FAFC', pants: '#E2E8F0', shoe: '#334155', spacesuit: true, accent: '#F97316' },
  doctor: { shirt: '#F8FAFC', pants: '#0EA5E9', shoe: '#1E293B', stethoscope: true, accent: '#0284C7' },
  royal: { shirt: '#7E22CE', pants: '#3B0764', shoe: '#854D0E', cape: '#DC2626', accent: '#FACC15' },
};

function drawHand(ctx: CanvasRenderingContext2D, x: number, y: number, r = 8) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#111116';
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.restore();
}

function drawShoe(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x - 6, y - 9, 24, 13, [6, 9, 4, 4]);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#111116';
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.restore();
}

export function drawStickman(
  ctx: CanvasRenderingContext2D,
  char: SceneCharacter,
  t: number,
  localT = 1.0,
  speechAmp = 0,
) {
  const cx = char.x * CANVAS_W;
  const cy = char.y * CANVAS_H;
  const scale = char.scale;
  const dir = char.facing === 'left' ? -1 : 1;
  const palette = COSTUME_STYLES[char.costume] || COSTUME_STYLES.civilian;

  // Snappy cartoon squash-and-stretch entrance pop over first 0.24s of each shot
  let enterScaleX = 1;
  let enterScaleY = 1;
  if (localT < 0.24) {
    const p = Math.max(0, localT / 0.24);
    const wave = Math.sin(p * Math.PI) * (1 - p) * 0.16;
    enterScaleX = 1 - wave * 0.7;
    enterScaleY = 1 + wave;
  }

  // Expressive idle/action motion + subtle breathing
  const breathe = Math.sin(t * 3.6) * 0.018;
  const bob =
    char.pose === 'walking'
      ? Math.abs(Math.sin(t * 9.5)) * -15
      : char.pose === 'panicking' || char.pose === 'flexing'
        ? Math.sin(t * 22) * 5.5
        : Math.sin(t * 5.2) * 4 + speechAmp * -3.5;

  const tilt =
    char.pose === 'sawing'
      ? 0.24 + Math.sin(t * 14) * 0.06
      : char.pose === 'panicking'
        ? Math.sin(t * 18) * 0.1
        : char.pose === 'arm_wrestle'
          ? 0.16
          : char.pose === 'holding_sword'
            ? -0.06 + Math.sin(t * 7) * 0.04
            : Math.sin(t * 2.8) * 0.02;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale * enterScaleX, scale * enterScaleY);

  // Soft contact shadow on ground
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.beginPath();
  ctx.ellipse(0, 8, 58, 15, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.scale(dir, 1);

  // Optional flowing royal cape behind character
  if (palette.cape) {
    const flutter = Math.sin(t * 6.5) * 10;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-24, -206 + bob);
    ctx.quadraticCurveTo(-68 + flutter, -120 + bob, -64 + flutter, -18);
    ctx.lineTo(18, -28);
    ctx.lineTo(24, -206 + bob);
    ctx.closePath();
    ctx.fillStyle = palette.cape;
    ctx.fill();
    ctx.strokeStyle = '#111116';
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.restore();
  }

  // Articulated 2-segment legs (hip -> knee -> ankle) + cartoon shoes
  const legSwing = char.pose === 'walking' ? Math.sin(t * 9.5) * 28 : 0;
  const kneeBendBack = char.pose === 'walking' ? Math.max(0, -Math.cos(t * 9.5)) * 18 : 5;
  const kneeBendFront = char.pose === 'walking' ? Math.max(0, Math.cos(t * 9.5)) * 18 : 5;

  ctx.strokeStyle = '#111116';
  ctx.lineWidth = 8.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Back leg
  const backAnkleX = -22 - legSwing;
  const backAnkleY = 2;
  ctx.beginPath();
  ctx.moveTo(-16, -98 + bob);
  ctx.lineTo(-18 - legSwing * 0.45 + kneeBendBack * 0.4, -48 + bob * 0.45);
  ctx.lineTo(backAnkleX, backAnkleY);
  ctx.stroke();
  drawShoe(ctx, backAnkleX, backAnkleY, palette.shoe);

  // Front leg
  const frontAnkleX = 24 + legSwing;
  const frontAnkleY = 2;
  ctx.beginPath();
  ctx.moveTo(16, -98 + bob);
  ctx.lineTo(20 + legSwing * 0.45 + kneeBendFront * 0.4, -48 + bob * 0.45);
  ctx.lineTo(frontAnkleX, frontAnkleY);
  ctx.stroke();
  drawShoe(ctx, frontAnkleX, frontAnkleY, palette.shoe);

  // Body & Head transform
  ctx.save();
  ctx.translate(0, -104 + bob);
  ctx.rotate(tilt);
  ctx.scale(1 + breathe, 1 - breathe * 0.5);

  // Signature Pill / Bean Torso
  const bodyW = char.costume === 'inmate' || char.costume === 'astronaut' ? 94 : 76;
  const bodyH = char.costume === 'inmate' ? 124 : 114;
  ctx.beginPath();
  ctx.roundRect(-bodyW / 2, -bodyH, bodyW, bodyH, bodyW / 2);
  ctx.fillStyle = char.accentColor || palette.shirt;
  ctx.fill();

  // Costume details clipped inside pill body
  ctx.save();
  ctx.clip();

  // Bottom pants band
  ctx.fillStyle = palette.pants;
  ctx.fillRect(-bodyW / 2, -28, bodyW, 34);

  // Horizontal pirate stripes
  if (palette.stripes) {
    ctx.fillStyle = palette.stripes;
    for (let sy = -bodyH + 14; sy < -28; sy += 24) {
      ctx.fillRect(-bodyW / 2, sy, bodyW, 11);
    }
  }

  // Vest (tycoon / engineer / navy / civilian)
  if (palette.vest) {
    ctx.fillStyle = palette.vest;
    ctx.fillRect(-bodyW / 2, -bodyH + 22, bodyW, bodyH - 48);
    if (char.costume === 'tycoon') {
      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, -58);
      ctx.quadraticCurveTo(16, -42, 28, -56);
      ctx.stroke();
    }
  }

  // Knight breastplate & cross emblem
  if (palette.armor) {
    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(-bodyW / 2, -bodyH + 28, bodyW, 12);
    ctx.fillStyle = '#DC2626';
    ctx.fillRect(-5, -bodyH + 44, 10, 40);
    ctx.fillRect(-16, -bodyH + 56, 32, 10);
  }

  // Astronaut chest control module & orange stripes
  if (palette.spacesuit) {
    ctx.fillStyle = '#334155';
    ctx.roundRect(-20, -bodyH + 34, 40, 28, 5);
    ctx.fill();
    ctx.fillStyle = '#EF4444';
    ctx.fillRect(-13, -bodyH + 41, 8, 8);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(2, -bodyH + 41, 11, 8);
    ctx.fillStyle = '#F97316';
    ctx.fillRect(-bodyW / 2, -36, bodyW, 8);
  }

  // Doctor coat lapel & stethoscope
  if (palette.stethoscope) {
    ctx.strokeStyle = '#0284C7';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-18, -bodyH + 10);
    ctx.quadraticCurveTo(-22, -bodyH + 52, 0, -bodyH + 56);
    ctx.quadraticCurveTo(22, -bodyH + 52, 18, -bodyH + 10);
    ctx.stroke();
    ctx.fillStyle = '#64748B';
    ctx.beginPath();
    ctx.arc(0, -bodyH + 58, 7, 0, Math.PI * 2);
    ctx.fill();
  }

  // Royal gold sash & buttons
  if (char.costume === 'royal') {
    ctx.fillStyle = '#FACC15';
    ctx.beginPath();
    ctx.moveTo(-bodyW / 2, -bodyH + 16);
    ctx.lineTo(-bodyW / 2 + 18, -bodyH + 16);
    ctx.lineTo(bodyW / 2, -28);
    ctx.lineTo(bodyW / 2 - 18, -28);
    ctx.closePath();
    ctx.fill();
  }

  // Tie (scientist / tycoon)
  if (palette.tie) {
    ctx.fillStyle = palette.tie;
    ctx.beginPath();
    ctx.moveTo(0, -bodyH + 14);
    ctx.lineTo(-9, -48);
    ctx.lineTo(0, -34);
    ctx.lineTo(9, -48);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#111116';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // Guard sheriff star badge + belt
  if (palette.badge) {
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(-bodyW / 2, -38, bodyW, 12);
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(-8, -38, 16, 12);
    ctx.beginPath();
    ctx.arc(16, -72, 7, 0, Math.PI * 2);
    ctx.fill();
  }

  // Inmate tank top & heart/anchor tattoo
  if (char.costume === 'inmate') {
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-22, -bodyH);
    ctx.lineTo(-22, -30);
    ctx.moveTo(22, -bodyH);
    ctx.lineTo(22, -30);
    ctx.stroke();
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(24, -84, 7, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2.5D Cel highlight (left) + crisp cel shadow (right)
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(-bodyW / 2, -bodyH, 16, bodyH);
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  ctx.fillRect(bodyW / 2 - 14, -bodyH, 14, bodyH);
  ctx.restore();

  // Thick crisp black outline around pill body
  ctx.beginPath();
  ctx.roundRect(-bodyW / 2, -bodyH, bodyW, bodyH, bodyW / 2);
  ctx.strokeStyle = '#111116';
  ctx.lineWidth = 5.5;
  ctx.stroke();

  // Articulated Arms, Hands & Held Action Props
  drawArmsAndProps(ctx, char, bodyW, bodyH, t, speechAmp);

  // Head (signature circular white head with subtle cel shading, turns purple when furious!)
  const headY = -bodyH - 42;
  const headRx = 54;
  const headRy = 47;
  const isPurple = char.expression === 'furious_purple';

  ctx.save();
  ctx.translate(0, headY);
  // Subtle head nod synced with speech!
  if (speechAmp > 0.1) {
    ctx.rotate(speechAmp * 0.045);
  }

  // Head shake when angry/furious/panicking
  if (isPurple || char.expression === 'angry' || char.pose === 'panicking') {
    ctx.translate(Math.sin(t * 36) * 2.5, Math.cos(t * 30) * 1.5);
  }

  // Puffing white steam clouds from ears when furious_purple!
  if (isPurple) {
    [-1, 1].forEach((side) => {
      const puff = (t * 2.4) % 1;
      const sx = side * (headRx + 14 + puff * 36);
      const sy = -8 - puff * 26;
      const r = 14 + puff * 10;
      ctx.fillStyle = `rgba(255, 255, 255, ${1 - puff * 0.7})`;
      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.arc(sx + side * 12, sy - 6, r * 0.75, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  }

  // Head shape with soft 2.5D shading
  ctx.beginPath();
  ctx.ellipse(0, 0, headRx, headRy, 0, 0, Math.PI * 2);
  ctx.fillStyle = isPurple ? '#9333EA' : '#FFFFFF';
  ctx.fill();

  ctx.save();
  ctx.clip();
  ctx.fillStyle = isPurple ? 'rgba(59, 7, 100, 0.28)' : 'rgba(148, 163, 184, 0.18)';
  ctx.beginPath();
  ctx.ellipse(16, 10, headRx, headRy, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.ellipse(0, 0, headRx, headRy, 0, 0, Math.PI * 2);
  ctx.strokeStyle = '#111116';
  ctx.lineWidth = 5.5;
  ctx.stroke();

  // Simple brown hair tuft (if no full-cover helmet/hat)
  if (char.hat === 'none' || char.hat === 'bowler' || char.hat === 'top_hat' || char.hat === 'crown') {
    ctx.beginPath();
    ctx.arc(0, -14, headRx - 2, Math.PI * 1.12, Math.PI * 1.88);
    ctx.fillStyle = '#5C3A21';
    ctx.fill();
    ctx.strokeStyle = '#111116';
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  // Expressive face + real-time audio lip-sync
  drawFace(ctx, char.expression, t, speechAmp);

  // Anime sweat drop on forehead when sweating / worried
  if (char.expression === 'sweating' || char.expression === 'worried') {
    const dropY = -20 + ((t * 24) % 12);
    ctx.beginPath();
    ctx.moveTo(32, dropY - 12);
    ctx.quadraticCurveTo(42, dropY + 4, 32, dropY + 12);
    ctx.quadraticCurveTo(22, dropY + 4, 32, dropY - 12);
    ctx.fillStyle = '#38BDF8';
    ctx.fill();
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // Hat / Helmet
  drawHat(ctx, char.hat, headRx, headRy);

  ctx.restore(); // head
  ctx.restore(); // body transform
  ctx.restore(); // character root
}

function drawArmsAndProps(
  ctx: CanvasRenderingContext2D,
  char: SceneCharacter,
  bodyW: number,
  bodyH: number,
  t: number,
  speechAmp: number,
) {
  const shY = -bodyH + 28;
  ctx.strokeStyle = '#111116';
  ctx.lineWidth = 7.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (char.pose) {
    case 'sawing': {
      const sawX = Math.sin(t * 16) * 22;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 6, shY);
      ctx.lineTo(2, shY + 26);
      ctx.lineTo(28 + sawX, -18);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(36 + sawX * 0.4, shY + 20);
      ctx.lineTo(48 + sawX, -22);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(38 + sawX, -24);
      ctx.lineTo(132 + sawX, -24);
      ctx.lineTo(132 + sawX, -6);
      ctx.lineTo(38 + sawX, -12);
      ctx.closePath();
      ctx.fillStyle = '#CBD5E1';
      ctx.fill();
      ctx.strokeStyle = '#111116';
      ctx.lineWidth = 3.5;
      ctx.stroke();
      drawHand(ctx, 28 + sawX, -18, 7.5);
      drawHand(ctx, 48 + sawX, -22, 7.5);
      break;
    }
    case 'painting': {
      const strokeY = Math.sin(t * 8) * 34;
      ctx.beginPath();
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 22, shY + 8);
      ctx.lineTo(54, shY - 10 + strokeY * 0.4);
      ctx.moveTo(-bodyW / 2 + 6, shY);
      ctx.lineTo(6, shY + 24);
      ctx.lineTo(30, shY + 12 + strokeY * 0.3);
      ctx.stroke();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(28, shY + 18 + strokeY * 0.3);
      ctx.lineTo(96, shY - 68 + strokeY);
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(74, shY - 94 + strokeY, 44, 22, 8);
      ctx.fillStyle = '#F43F9B';
      ctx.fill();
      ctx.strokeStyle = '#111116';
      ctx.lineWidth = 3.5;
      ctx.stroke();
      drawHand(ctx, 54, shY - 10 + strokeY * 0.4, 7.5);
      break;
    }
    case 'flexing': {
      const flex = Math.sin(t * 14) * 5;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 36, shY - 4);
      ctx.lineTo(-bodyW / 2 - 28, shY - 44 + flex);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 36, shY - 4);
      ctx.lineTo(bodyW / 2 + 28, shY - 44 - flex);
      ctx.stroke();
      drawHand(ctx, -bodyW / 2 - 28, shY - 44 + flex, 9);
      drawHand(ctx, bodyW / 2 + 28, shY - 44 - flex, 9);
      break;
    }
    case 'pointing': {
      const jab = Math.sin(t * 11) * 6 + speechAmp * 5;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.quadraticCurveTo(-bodyW / 2 - 22, shY + 24, -bodyW / 2 - 4, shY + 46);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 30, shY - 2);
      ctx.lineTo(bodyW / 2 + 64 + jab, shY - 12);
      ctx.stroke();
      drawHand(ctx, bodyW / 2 + 64 + jab, shY - 12, 8);
      break;
    }
    case 'holding_torch': {
      const sway = Math.sin(t * 6) * 4;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 14, shY + 42);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 26, shY + 4);
      ctx.lineTo(bodyW / 2 + 44, shY - 26 + sway);
      ctx.stroke();
      const tx = bodyW / 2 + 44;
      const ty = shY - 26 + sway;
      // Wooden torch handle
      ctx.strokeStyle = '#78350F';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(tx, ty + 20);
      ctx.lineTo(tx + 8, ty - 44);
      ctx.stroke();
      // Animated flickering flame
      const fl = Math.sin(t * 22) * 5;
      ctx.beginPath();
      ctx.moveTo(tx - 6, ty - 42);
      ctx.quadraticCurveTo(tx + 8 + fl, ty - 96, tx + 22, ty - 42);
      ctx.closePath();
      ctx.fillStyle = '#F97316';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(tx, ty - 44);
      ctx.quadraticCurveTo(tx + 8 - fl * 0.5, ty - 76, tx + 16, ty - 44);
      ctx.closePath();
      ctx.fillStyle = '#FEF08A';
      ctx.fill();
      drawHand(ctx, tx, ty, 8);
      break;
    }
    case 'holding_sword': {
      const swing = Math.sin(t * 7) * 0.14;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 14, shY + 40);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 28, shY + 6);
      ctx.lineTo(bodyW / 2 + 48, shY - 18);
      ctx.stroke();
      ctx.save();
      ctx.translate(bodyW / 2 + 48, shY - 18);
      ctx.rotate(-0.55 + swing);
      // Blade
      ctx.beginPath();
      ctx.moveTo(-6, 0);
      ctx.lineTo(-4, -92);
      ctx.lineTo(0, -108);
      ctx.lineTo(4, -92);
      ctx.lineTo(6, 0);
      ctx.closePath();
      ctx.fillStyle = '#E2E8F0';
      ctx.fill();
      ctx.strokeStyle = '#111116';
      ctx.lineWidth = 3;
      ctx.stroke();
      // Gold crossguard
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(-18, -4, 36, 9);
      ctx.strokeRect(-18, -4, 36, 9);
      ctx.restore();
      drawHand(ctx, bodyW / 2 + 48, shY - 18, 8);
      break;
    }
    case 'holding_flask': {
      const bobF = Math.sin(t * 5) * 4;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 12, shY + 40);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 24, shY + 12);
      ctx.lineTo(bodyW / 2 + 46, shY - 18 + bobF);
      ctx.stroke();
      const fx = bodyW / 2 + 48;
      const fy = shY - 22 + bobF;
      // Glowing Erlenmeyer flask
      ctx.beginPath();
      ctx.moveTo(fx - 7, fy - 24);
      ctx.lineTo(fx + 7, fy - 24);
      ctx.lineTo(fx + 22, fy + 16);
      ctx.lineTo(fx - 22, fy + 16);
      ctx.closePath();
      ctx.fillStyle = 'rgba(224, 242, 254, 0.88)';
      ctx.fill();
      ctx.strokeStyle = '#111116';
      ctx.lineWidth = 3.5;
      ctx.stroke();
      // Bubbling green potion inside
      ctx.beginPath();
      ctx.moveTo(fx - 14, fy - 2);
      ctx.lineTo(fx + 14, fy - 2);
      ctx.lineTo(fx + 19, fy + 14);
      ctx.lineTo(fx - 19, fy + 14);
      ctx.closePath();
      ctx.fillStyle = '#22C55E';
      ctx.fill();
      drawHand(ctx, fx - 4, fy - 12, 7.5);
      break;
    }
    case 'holding_money': {
      const fan = Math.sin(t * 7) * 5;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 12, shY + 40);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 24, shY + 12);
      ctx.lineTo(bodyW / 2 + 46, shY - 14 + fan);
      ctx.stroke();
      const mx = bodyW / 2 + 44;
      const my = shY - 18 + fan;
      for (let k = -1; k <= 1; k++) {
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(k * 0.24 - 0.15);
        ctx.beginPath();
        ctx.roundRect(-6, -34, 34, 22, 4);
        ctx.fillStyle = '#22C55E';
        ctx.fill();
        ctx.strokeStyle = '#14532D';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }
      drawHand(ctx, mx, my, 8);
      break;
    }
    case 'holding_stopwatch': {
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 12, shY + 44);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 24, shY - 4);
      ctx.lineTo(bodyW / 2 + 48, shY - 34);
      ctx.stroke();
      const wx = bodyW / 2 + 54;
      const wy = shY - 44;
      ctx.beginPath();
      ctx.arc(wx, wy, 20, 0, Math.PI * 2);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();
      ctx.strokeStyle = '#111116';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.lineTo(wx + Math.cos(t * 6) * 13, wy + Math.sin(t * 6) * 13);
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 3;
      ctx.stroke();
      drawHand(ctx, bodyW / 2 + 46, shY - 30, 7.5);
      break;
    }
    case 'holding_newspaper': {
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 6, shY);
      ctx.lineTo(-26, shY + 18);
      ctx.moveTo(bodyW / 2 - 6, shY);
      ctx.lineTo(26, shY + 18);
      ctx.stroke();
      drawHand(ctx, -26, shY + 18, 7.5);
      drawHand(ctx, 26, shY + 18, 7.5);
      break;
    }
    case 'shoveling': {
      const shov = Math.sin(t * 10) * 14;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(22 + shov, shY + 22);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(58 + shov, shY + 12);
      ctx.stroke();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(12 + shov, shY + 26);
      ctx.lineTo(114 + shov, shY + 4);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(124 + shov, shY + 2, 16, 0, Math.PI * 2);
      ctx.fillStyle = '#FB923C';
      ctx.fill();
      ctx.strokeStyle = '#7C2D12';
      ctx.lineWidth = 3;
      ctx.stroke();
      drawHand(ctx, 22 + shov, shY + 22, 7.5);
      drawHand(ctx, 58 + shov, shY + 12, 7.5);
      break;
    }
    case 'arm_wrestle': {
      const strain = Math.sin(t * 24) * 5;
      ctx.beginPath();
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 34, shY + 34);
      ctx.lineTo(bodyW / 2 + 64 + strain, shY - 4);
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 14, shY + 38);
      ctx.stroke();
      drawHand(ctx, bodyW / 2 + 64 + strain, shY - 4, 8.5);
      break;
    }
    case 'smug_tea':
    case 'drinking_mug': {
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 12, shY + 42);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 22, shY + 8);
      ctx.lineTo(bodyW / 2 + 38, shY - 12);
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(bodyW / 2 + 30, shY - 34, 28, 30, 5);
      ctx.fillStyle = char.pose === 'drinking_mug' ? '#F59E0B' : '#F8FAFC';
      ctx.fill();
      ctx.strokeStyle = '#111116';
      ctx.lineWidth = 3.5;
      ctx.stroke();
      drawHand(ctx, bodyW / 2 + 38, shY - 12, 7.5);
      break;
    }
    case 'panicking': {
      const flail = Math.sin(t * 20) * 18;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 22, shY - 18);
      ctx.lineTo(-bodyW / 2 - 38, shY - 48 + flail);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 22, shY - 18);
      ctx.lineTo(bodyW / 2 + 38, shY - 48 - flail);
      ctx.stroke();
      drawHand(ctx, -bodyW / 2 - 38, shY - 48 + flail, 8);
      drawHand(ctx, bodyW / 2 + 38, shY - 48 - flail, 8);
      break;
    }
    case 'walking': {
      const sw = Math.sin(t * 9.5) * 26;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 14 - sw * 0.5, shY + 22);
      ctx.lineTo(-bodyW / 2 - 18 - sw, shY + 42);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 14 + sw * 0.5, shY + 22);
      ctx.lineTo(bodyW / 2 + 18 + sw, shY + 42);
      ctx.stroke();
      drawHand(ctx, -bodyW / 2 - 18 - sw, shY + 42, 7.5);
      drawHand(ctx, bodyW / 2 + 18 + sw, shY + 42, 7.5);
      break;
    }
    case 'idle_talk':
    default: {
      const gesture = Math.sin(t * 7) * 9 + speechAmp * -16;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 + 4, shY);
      ctx.lineTo(-bodyW / 2 - 14, shY + 24);
      ctx.lineTo(-bodyW / 2 - 16, shY + 44);
      ctx.moveTo(bodyW / 2 - 4, shY);
      ctx.lineTo(bodyW / 2 + 20, shY + 22);
      ctx.lineTo(bodyW / 2 + 38, shY + 12 + gesture);
      ctx.stroke();
      drawHand(ctx, -bodyW / 2 - 16, shY + 44, 7.5);
      drawHand(ctx, bodyW / 2 + 38, shY + 12 + gesture, 8);
      break;
    }
  }
}

function drawFace(
  ctx: CanvasRenderingContext2D,
  expr: CharacterExpression,
  t: number,
  speechAmp: number,
) {
  ctx.strokeStyle = '#111116';
  ctx.fillStyle = '#111116';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const blink = Math.sin(t * 1.9) > 0.96;

  // EYES
  if (expr === 'happy') {
    ctx.lineWidth = 4.5;
    [-16, 16].forEach((ex) => {
      ctx.beginPath();
      ctx.arc(ex, -4, 9, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    });
  } else if (expr === 'shocked' || expr === 'sweating') {
    [-16, 16].forEach((ex) => {
      ctx.beginPath();
      ctx.arc(ex, -6, 12, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ex + 2, -6, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#111116';
      ctx.fill();
    });
  } else if (blink) {
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-22, -4);
    ctx.lineTo(-10, -4);
    ctx.moveTo(10, -4);
    ctx.lineTo(22, -4);
    ctx.stroke();
  } else {
    [-15, 16].forEach((ex) => {
      ctx.beginPath();
      ctx.ellipse(ex, -4, 5.5, 7.2, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#111116';
      ctx.fill();
      // Tiny crisp eye specular dot for lively cartoon detail
      ctx.beginPath();
      ctx.arc(ex - 1.8, -6.5, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    });
  }

  // EYEBROWS
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#111116';
  if (expr === 'angry' || expr === 'furious_purple' || expr === 'determined' || expr === 'evil_grin') {
    ctx.beginPath();
    ctx.moveTo(-26, -20);
    ctx.lineTo(-7, -12);
    ctx.moveTo(26, -20);
    ctx.lineTo(7, -12);
    ctx.stroke();
  } else if (expr === 'worried' || expr === 'sweating') {
    ctx.beginPath();
    ctx.moveTo(-26, -15);
    ctx.lineTo(-8, -22);
    ctx.moveTo(26, -15);
    ctx.lineTo(8, -22);
    ctx.stroke();
  } else if (expr === 'smug') {
    ctx.beginPath();
    ctx.moveTo(-25, -18);
    ctx.lineTo(-8, -16);
    ctx.moveTo(8, -16);
    ctx.lineTo(26, -23);
    ctx.stroke();
  } else if (expr === 'deadpan') {
    ctx.beginPath();
    ctx.moveTo(-24, -15);
    ctx.lineTo(-7, -15);
    ctx.moveTo(7, -15);
    ctx.lineTo(24, -15);
    ctx.stroke();
  }

  // MOUTHS — Real-time Voiceover Lip-Sync when speaking!
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#111116';
  const talkingOpen = speechAmp > 0.14;

  if (expr === 'angry' || expr === 'furious_purple') {
    const h = 14 + speechAmp * 10;
    ctx.beginPath();
    ctx.roundRect(-16, 10, 32, h, 5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-16, 10 + h / 2);
    ctx.lineTo(16, 10 + h / 2);
    ctx.moveTo(-5, 10);
    ctx.lineTo(-5, 10 + h);
    ctx.moveTo(6, 10);
    ctx.lineTo(6, 10 + h);
    ctx.stroke();
  } else if (talkingOpen) {
    // Dynamic open talking mouth synced to actual voiceover amplitude
    const mw = 10 + speechAmp * 9;
    const mh = 5 + speechAmp * 12;
    ctx.beginPath();
    ctx.ellipse(0, 17, mw, mh, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#1E1B2E';
    ctx.fill();
    ctx.stroke();
    // Little pink tongue at bottom when wide open
    if (mh > 9) {
      ctx.beginPath();
      ctx.ellipse(0, 17 + mh * 0.45, mw * 0.55, mh * 0.35, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#FB7185';
      ctx.fill();
    }
  } else if (expr === 'happy' || expr === 'evil_grin') {
    ctx.beginPath();
    ctx.arc(0, 10, 15, 0.1, Math.PI - 0.1);
    ctx.closePath();
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.stroke();
  } else if (expr === 'shocked') {
    ctx.beginPath();
    ctx.ellipse(0, 18, 9, 13, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#111116';
    ctx.fill();
  } else if (expr === 'worried' || expr === 'sweating') {
    ctx.beginPath();
    ctx.moveTo(-14, 18);
    ctx.quadraticCurveTo(-6, 12, 0, 18);
    ctx.quadraticCurveTo(6, 24, 14, 18);
    ctx.stroke();
  } else if (expr === 'smug') {
    ctx.beginPath();
    ctx.moveTo(-10, 16);
    ctx.quadraticCurveTo(6, 20, 18, 10);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-12, 16);
    ctx.lineTo(12, 16);
    ctx.stroke();
  }
}

function drawHat(ctx: CanvasRenderingContext2D, hat: HatType, headRx: number, headRy: number) {
  ctx.strokeStyle = '#111116';
  ctx.lineWidth = 4.5;
  ctx.lineJoin = 'round';

  switch (hat) {
    case 'rail_cap': {
      ctx.beginPath();
      ctx.ellipse(0, -headRy + 6, headRx * 0.92, 22, 0, Math.PI, 0);
      ctx.closePath();
      ctx.fillStyle = '#E0F2FE';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(-headRx * 0.72, -headRy + 2, headRx * 1.65, 11, 5);
      ctx.fillStyle = '#1D4ED8';
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'bowler': {
      ctx.beginPath();
      ctx.arc(0, -headRy + 12, 38, Math.PI, 0);
      ctx.closePath();
      ctx.fillStyle = '#27272A';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, -headRy + 12, 56, 10, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#18181B';
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'top_hat': {
      ctx.beginPath();
      ctx.roundRect(-34, -headRy - 48, 68, 56, 6);
      ctx.fillStyle = '#18181B';
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(-32, -headRy - 6, 64, 11);
      ctx.beginPath();
      ctx.ellipse(0, -headRy + 8, 54, 10, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#18181B';
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'police_cap': {
      ctx.beginPath();
      ctx.moveTo(-46, -headRy + 8);
      ctx.lineTo(-34, -headRy - 24);
      ctx.lineTo(38, -headRy - 24);
      ctx.lineTo(48, -headRy + 8);
      ctx.closePath();
      ctx.fillStyle = '#1E3A8A';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(12, -headRy + 10, 48, 9, 0.08, 0, Math.PI * 2);
      ctx.fillStyle = '#0F172A';
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(4, -headRy - 8, 7, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'bandana_red':
    case 'bandana_blue': {
      const col = hat === 'bandana_red' ? '#DC2626' : '#2563EB';
      ctx.beginPath();
      ctx.arc(0, -10, headRx - 1, Math.PI * 1.05, Math.PI * 1.95);
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-headRx + 4, -18);
      ctx.lineTo(-headRx - 22, -26);
      ctx.lineTo(-headRx - 16, -6);
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'tricorn': {
      ctx.beginPath();
      ctx.moveTo(-58, -headRy + 10);
      ctx.quadraticCurveTo(0, -headRy - 38, 58, -headRy + 10);
      ctx.quadraticCurveTo(0, -headRy + 2, -58, -headRy + 10);
      ctx.fillStyle = '#292524';
      ctx.fill();
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = '#111116';
      ctx.lineWidth = 4;
      ctx.stroke();
      break;
    }
    case 'hard_hat': {
      ctx.beginPath();
      ctx.arc(0, -headRy + 12, 46, Math.PI, 0);
      ctx.closePath();
      ctx.fillStyle = '#FACC15';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(-52, -headRy + 8, 104, 10, 5);
      ctx.fillStyle = '#EAB308';
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'crown': {
      ctx.beginPath();
      ctx.moveTo(-34, -headRy + 6);
      ctx.lineTo(-38, -headRy - 30);
      ctx.lineTo(-16, -headRy - 12);
      ctx.lineTo(0, -headRy - 36);
      ctx.lineTo(16, -headRy - 12);
      ctx.lineTo(38, -headRy - 30);
      ctx.lineTo(34, -headRy + 6);
      ctx.closePath();
      ctx.fillStyle = '#FACC15';
      ctx.fill();
      ctx.stroke();
      // Ruby & emerald jewels
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(0, -headRy - 8, 5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'knight_helm': {
      // Steel dome + red plume + visor slit
      ctx.beginPath();
      ctx.arc(0, -14, headRx + 3, Math.PI * 1.05, Math.PI * 1.95);
      ctx.lineTo(headRx + 2, -6);
      ctx.lineTo(-headRx - 2, -6);
      ctx.closePath();
      ctx.fillStyle = '#94A3B8';
      ctx.fill();
      ctx.stroke();
      // Red crest plume
      ctx.beginPath();
      ctx.moveTo(-12, -headRy - 12);
      ctx.quadraticCurveTo(0, -headRy - 48, 28, -headRy - 14);
      ctx.closePath();
      ctx.fillStyle = '#DC2626';
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'astro_helmet': {
      // Glass dome bubble around head with cyan reflection
      ctx.beginPath();
      ctx.arc(0, -2, headRx + 14, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(186, 230, 253, 0.24)';
      ctx.fill();
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 5;
      ctx.stroke();
      // Curved glass specular highlight
      ctx.beginPath();
      ctx.arc(-18, -22, 24, Math.PI * 1.08, Math.PI * 1.55);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.lineWidth = 4;
      ctx.stroke();
      break;
    }
    default:
      break;
  }
}
