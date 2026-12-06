import { DRAFT_RULES, EVOLUTIONS, type WeaponId } from './data/items.ts';
import { REAR_ORDNANCE } from './data/run-balance.ts';
import type { RunProgression } from './progression.ts';
import type { Effect, Enemy, Position } from './stage-types.ts';

type ScreenPoint = { x: number; y: number };
export type WeaponVfxTier = 0 | 1 | 2 | 3 | 4;
export type WeaponAccent = { seed: number; tint?: string; burst?: 'blast' | 'clear' | 'intercept' | 'decoy'; aftershockDelay?: number };

export function weaponVfxTier(run: Pick<RunProgression, 'weaponLevels' | 'evolutions'>, weapon: WeaponId): WeaponVfxTier {
  if (run.evolutions[weapon] === EVOLUTIONS[weapon].id) return 4;
  const level = run.weaponLevels[weapon] ?? 1;
  if (level >= DRAFT_RULES.maxWeaponLevel) return 3;
  if (level >= 5) return 2;
  return level >= 3 ? 1 : 0;
}

const COLORS: Record<WeaponId, readonly [string, string]> = {
  twin: ['#ffc36c', '#7dffb2'], pods: ['#67deef', '#a9faff'], seeker: ['#ffc590', '#ff8bd8'],
  rail: ['#9edbff', '#f8b0f9'], flak: ['#ffa365', '#ffdc93'], ion: ['#71e0cc', '#80f9f0'],
  drones: ['#a8adff', '#ffd36b'], phoenix: ['#ff622d', '#ff9c39'],
  'bomb-bay': ['#c2a488', '#ffe3ad'], arc: ['#9dafff', '#ffe68a'],
};
const AURORA = ['#7dffb2', '#6be0ff', '#b28bff', '#ff8bd8', '#ffe08a'] as const;
const PRISM = ['#ff6bd5', '#c8f9ff', '#70a3ff'] as const;
const WHITE = '#fff8e7';
const TAU = Math.PI * 2;

export function auroraTint(index: number): string { return AURORA[index % AURORA.length]; }
export function prismTint(side: number): string { return PRISM[side < -0.1 ? 0 : side > 0.1 ? 2 : 1]; }
function colorFor(weapon: WeaponId, tier: WeaponVfxTier): string { return COLORS[weapon][tier === 4 ? 1 : 0]; }

export function isRearVfxWeapon(weapon: WeaponId): boolean {
  return weapon === 'ion' || weapon === 'phoenix' || weapon === 'bomb-bay';
}

export function rearVfxTarget(origin: Position, yaw: number): Position {
  return { x: origin.x - Math.sin(yaw) * 9, z: origin.z - Math.cos(yaw) * 9, alt: origin.alt };
}

export function clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, value)); }
export function noise(seed: number, index: number): number {
  const value = Math.sin((seed + index * 78.233) * 12.9898) * 43758.5453;
  return value - Math.floor(value);
}

export function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number,
  color: string, width: number, alpha = 1): void {
  ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = width;
  ctx.beginPath(); ctx.moveTo(Math.round(x1), Math.round(y1)); ctx.lineTo(Math.round(x2), Math.round(y2)); ctx.stroke();
}

export function box(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, color: string, alpha = 1): void {
  ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
}

export function circle(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string,
  width: number, alpha = 1): void {
  ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = width;
  ctx.beginPath(); ctx.arc(x, y, Math.max(1, radius), 0, TAU); ctx.stroke();
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number,
  color: string, alpha: number, width = 0, rotation = 0): void {
  ctx.globalAlpha = alpha;
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  if (width) { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); }
  else { ctx.fillStyle = color; ctx.fill(); }
}

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number,
  color: string, alpha: number, angle = 0): void {
  const ux = Math.cos(angle), uy = Math.sin(angle);
  ctx.globalAlpha = alpha; ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - ux * width, y - uy * width); ctx.lineTo(x + uy * height, y - ux * height);
  ctx.lineTo(x + ux * width, y + uy * width); ctx.lineTo(x - uy * height, y + ux * height);
  ctx.closePath(); ctx.fill();
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number,
  color: string, alpha: number, detail: number): void {
  if (alpha < 0.025 || radius < 1) return;
  if (detail < 0.58) {
    ellipse(ctx, x, y, radius * 0.55, radius * 0.55, color, alpha * 0.4);
    return;
  }
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color); light.addColorStop(0.35, color + '65'); light.addColorStop(1, color + '00');
  ctx.globalAlpha = alpha; ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function rays(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, progress: number,
  seed: number, count: number, color: string, unit: number, detail: number): void {
  const n = Math.ceil(count * detail), travel = 1 - (1 - progress) ** 2;
  for (let i = 0; i < n; i++) {
    const angle = TAU * (i + noise(seed, i) * 0.6) / n;
    const r = radius * (0.6 + noise(seed + 2, i) * 0.4) * (0.22 + 0.78 * travel);
    const inner = r * (0.26 + progress * 0.54), ux = Math.cos(angle), uy = Math.sin(angle);
    line(ctx, x + ux * inner, y + uy * inner, x + ux * r, y + uy * r,
      i % 3 ? color : WHITE, 1.3 * unit, 0.84 * (1 - progress));
  }
}

function smoke(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, progress: number,
  color: string, seed: number, detail: number): void {
  const n = Math.ceil(5 * detail);
  for (let i = 0; i < n; i++) {
    const dx = (i / n - 0.45) * radius * (0.9 + progress);
    const dy = radius * (0.1 + 0.55 * progress) * (0.6 + noise(seed, i));
    const size = radius * (0.17 + progress * 0.16);
    ellipse(ctx, x + dx, y - dy, size, size * 0.72, color, 0.46 * (1 - progress));
  }
}

function flame(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number,
  bend: number, color: string, alpha: number): void {
  ctx.globalAlpha = alpha; ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(x - width, y);
  ctx.quadraticCurveTo(x - width * 1.1, y - height * 0.42, x + bend, y - height);
  ctx.quadraticCurveTo(x + bend * 0.35 + width * 1.4, y - height * 0.27, x + width, y);
  ctx.quadraticCurveTo(x, y + width * 0.7, x - width, y);
  ctx.fill();
}

function burn(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, progress: number,
  seed: number, detail: number): void {
  const life = 1 - progress, n = Math.ceil(7 * detail);
  const spread = radius * (0.35 + 0.65 * Math.min(1, progress * 2.6));
  ellipse(ctx, x, y + radius * 0.12, spread, spread * 0.38, '#ff3d18', life * 0.36);
  for (let i = 0; i < n; i++) {
    const side = (i + 0.5) / n * 2 - 1, wobble = Math.sin(progress * 24 + i * 2.4 + seed % 11);
    const bx = x + side * spread, by = y + Math.abs(side) * radius * 0.12;
    const h = radius * (0.32 + noise(seed, i) * 0.55) * life * (0.9 + wobble * 0.15);
    flame(ctx, bx, by, radius * 0.16, h, wobble * radius * 0.2, i % 2 ? '#ff6825' : '#f02e18', life * 0.78);
    flame(ctx, bx, by, radius * 0.065, h * 0.62, wobble * radius * 0.09, '#ffca5d', life * 0.68);
    const rise = (progress * 2.4 + noise(seed + 5, i)) % 1;
    diamond(ctx, bx + wobble * rise * radius * 0.28, by - rise * radius * 1.7,
      1 + radius * 0.025, 1 + radius * 0.04, '#ff9a3d', life * (1 - rise));
  }
}

function boltPath(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number,
  steps: number, bend: number, seed: number): void {
  const dx = x2 - x1, dy = y2 - y1, length = Math.max(1, Math.hypot(dx, dy));
  ctx.beginPath(); ctx.moveTo(x1, y1);
  for (let i = 1; i < steps; i++) {
    const offset = (noise(seed, i) - 0.5) * Math.min(bend, length * 0.44);
    ctx.lineTo(x1 + dx * i / steps - dy / length * offset, y1 + dy * i / steps + dx / length * offset);
  }
  ctx.lineTo(x2, y2);
}

function lightning(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number,
  steps: number, bend: number, seed: number, color: string, unit: number, alpha: number): void {
  boltPath(ctx, x1, y1, x2, y2, steps, bend, seed);
  ctx.globalAlpha = alpha * 0.45; ctx.strokeStyle = color; ctx.lineWidth = 5 * unit; ctx.stroke();
  ctx.globalAlpha = alpha; ctx.strokeStyle = WHITE; ctx.lineWidth = 1.4 * unit; ctx.stroke();
}

function rearLaunch(ctx: CanvasRenderingContext2D, weapon: WeaponId, tier: WeaponVfxTier,
  x: number, y: number, dx: number, dy: number, color: string, progress: number, unit: number, detail: number): void {
  const pulse = 1 - progress, length = Math.hypot(dx, dy);
  const flare = weapon === 'phoenix', bomb = weapon === 'bomb-bay';
  glow(ctx, x, y, (7 + tier * 1.6) * unit, color, 0.58 * pulse, detail);
  if (length < 0.01) return;
  const ux = dx / length, uy = dy / length, nx = -uy, ny = ux;
  const strands = Math.ceil((flare ? 2 + tier : bomb ? 2 : tier < 3 ? 1 : 3) * detail);
  for (let i = 0; i < strands; i++) {
    const side = (i - (strands - 1) / 2) * unit;
    const ahead = (7 + (flare ? 15 : 10) * progress + tier * 2) * unit;
    line(ctx, x + nx * side, y + ny * side, x + ux * ahead + nx * side * 4, y + uy * ahead + ny * side * 4,
      flare && i % 2 ? '#ffb94e' : color, (bomb ? 1.25 : 2.1) * unit, 0.82 * pulse);
  }
}

function bombBurst(ctx: CanvasRenderingContext2D, x: number, y: number, tier: WeaponVfxTier,
  progress: number, cue: WeaponAccent, unit: number, detail: number): void {
  const life = 1 - progress, radius = [30, 35, 39, 44, 52][tier] * unit;
  const shock = 1 - life ** 2.7;
  const r = radius * (0.31 + 0.69 * shock);
  glow(ctx, x, y, radius * 0.88, '#fff6e8', 0.96 * life ** 7, detail);
  ellipse(ctx, x, y, r, r * 0.43, '#b2a59b', life * 0.9, (2.5 + tier * 0.35) * unit);
  ellipse(ctx, x, y, r * 0.79, r * 0.32, '#fffdf5', life ** 2.1, (2 + tier * 0.3) * unit);
  if (progress < 0.17) diamond(ctx, x, y, radius * 0.29, radius * 0.084, '#ffffff', 1 - progress / 0.17);
  const delay = cue.aftershockDelay ?? 0;
  if (progress >= delay) {
    const aftermath = (progress - delay) / (1 - delay);
    if (tier === 4) ellipse(ctx, x, y, radius * (0.42 + aftermath * 0.77), radius * (0.19 + aftermath * 0.27),
      '#c0a690', 0.52 * (1 - aftermath), 2.5 * unit);
    smoke(ctx, x, y, radius * 0.68, aftermath, '#766c66', cue.seed, detail);
    rays(ctx, x, y, radius * 0.9, aftermath, cue.seed, 7 + tier * 2, '#dabc96', unit, detail);
  }
}

export function drawSurvivorCue(ctx: CanvasRenderingContext2D, weapon: WeaponId, tier: WeaponVfxTier,
  cue: WeaponAccent, origin: ScreenPoint, start: ScreenPoint, target: ScreenPoint, fire: boolean,
  progress: number, unit: number, detail: number, reducedMotion: boolean): void {
  const { x, y } = origin, dx = target.x - start.x, dy = target.y - start.y;
  const pulse = 1 - progress, size = (1 + tier * 0.16) * unit, color = cue.tint ?? colorFor(weapon, tier);
  ctx.save();
  if (reducedMotion) circle(ctx, x, y, 4 * size, color, 1.8 * unit, 0.66);
  else if (fire) drawFire(ctx, weapon, tier, cue, origin, start, target, progress, unit, detail, size, color);
  else drawImpact(ctx, weapon, tier, cue, x, y, dx, dy, progress, pulse, unit, detail, size, color);
  ctx.restore();
}

function drawFire(ctx: CanvasRenderingContext2D, weapon: WeaponId, tier: WeaponVfxTier, cue: WeaponAccent,
  origin: ScreenPoint, start: ScreenPoint, target: ScreenPoint, progress: number, unit: number, detail: number,
  size: number, color: string): void {
  const { x, y } = origin, dx = target.x - start.x, dy = target.y - start.y;
  const length = Math.hypot(dx, dy);
  if (isRearVfxWeapon(weapon)) {
    if (progress < 0.55) rearLaunch(ctx, weapon, tier, x, y, dx, dy, color, progress / 0.55, unit, detail);
    return;
  }
  if (weapon === 'rail') {
    const pulse = 1 - progress;
    const width = [4.5, 4.5, 5.2, 7, 7.6][tier] * unit;
    const hot = pulse ** 2.8;
    line(ctx, start.x, start.y, target.x, target.y, color, width * (1.4 + hot), 0.38 * pulse);
    line(ctx, start.x, start.y, target.x, target.y, WHITE, width * (0.26 + hot * 0.27), 0.96 * hot);
    if (tier > 0 && tier < 4 && length > 1 && detail > 0.36) {
      const nx = -dy / length * width, ny = dx / length * width;
      line(ctx, start.x, start.y, target.x + nx, target.y + ny, '#7aa8ff', 1.3 * unit, pulse * 0.64);
      if (tier >= 2) line(ctx, start.x, start.y, target.x - nx, target.y - ny, '#c3a8ff', 1.3 * unit, pulse * 0.54);
    }
    diamond(ctx, start.x, start.y, 6 * size, 4 * size, color, 0.77 * pulse, progress * 4);
    return;
  }
  if (weapon === 'arc') {
    const pulse = Math.max(0, 1 - progress * 3.2);
    if (!pulse) return;
    if (length < 1 && tier < 4) { diamond(ctx, x, y, 5 * size, 5 * size, color, pulse); return; }
    const seed = cue.seed + Math.floor(progress * 15);
    const fromY = tier === 4 && length < 13 * unit ? target.y - 45 * unit : start.y;
    lightning(ctx, start.x, fromY, target.x, target.y, tier >= 2 && detail > 0.36 ? 7 : 4,
      22 * size, seed, color, size, pulse ** 2);
    if (tier >= 2 && length > 8 * unit && detail > 0.36) {
      const mx = start.x + dx * 0.62, my = fromY + (target.y - fromY) * 0.62;
      boltPath(ctx, mx, my, mx - dy / length * 21 * size, my + dx / length * 21 * size, 3, 13 * size, seed + 6);
      ctx.strokeStyle = tier === 4 ? '#aabeff' : color; ctx.lineWidth = 1.3 * unit; ctx.globalAlpha = pulse * 0.67; ctx.stroke();
    }
    return;
  }
  const pulse = Math.max(0, 1 - progress * (weapon === 'seeker' ? 4 : 2));
  if (!pulse) return;
  const angle = Math.atan2(dy, dx);
  if (weapon === 'seeker') {
    // The smoke and reticle ride the real rocket and its lock.
    ellipse(ctx, x, y, 3.8 * size, 2.2 * size, color, pulse * 0.58, 0, angle);
    diamond(ctx, x, y, 4.4 * size, 1.7 * size, WHITE, pulse * 0.87, angle);
  } else if (weapon === 'flak') {
    diamond(ctx, x, y, 5 * size, 2.4 * size, '#ffad70', pulse, angle);
  } else if (weapon === 'pods') {
    diamond(ctx, x, y, 4.4 * size, 2.8 * size, color, pulse, angle);
    diamond(ctx, x, y, 2 * size, 1.4 * size, '#e6ffff', pulse, angle);
  } else {
    glow(ctx, x, y, (weapon === 'twin' ? 9.5 : 6.5) * size, color, 0.62 * pulse ** 3, detail);
    diamond(ctx, x, y, 5.7 * size, 2.2 * size, WHITE, pulse ** 2, angle);
  }
}

function drawImpact(ctx: CanvasRenderingContext2D, weapon: WeaponId, tier: WeaponVfxTier, cue: WeaponAccent,
  x: number, y: number, dx: number, dy: number, progress: number, pulse: number, unit: number,
  detail: number, size: number, color: string): void {
  switch (weapon) {
    case 'twin':
      glow(ctx, x, y, 12 * size, color, 0.63 * pulse ** 3, detail);
      circle(ctx, x, y, (3 + 8 * progress) * size, color, unit, pulse * 0.73);
      rays(ctx, x, y, 16 * size, progress, cue.seed, 6 + tier, color, unit, detail);
      if (tier) diamond(ctx, x, y, 7 * size, 1.8 * size, WHITE, pulse ** 3, Math.atan2(dy, dx));
      break;
    case 'pods':
      if (cue.burst === 'intercept') {
        glow(ctx, x, y, 17 * size, color, pulse, detail);
        circle(ctx, x, y, (4 + 5 * progress) * size, '#e8ffff', 2 * unit, pulse);
      }
      for (let i = 0; i < Math.ceil((tier >= 2 ? 4 : 2) * detail); i++) {
        const offset = (i - 1) * 4 * size;
        line(ctx, x - 5 * size + offset, y + 6 * size, x + 3 * size + offset, y - 6 * size,
          i % 2 ? color : '#d7fcff', 1.65 * unit, pulse);
      }
      break;
    case 'seeker': {
      const radius = (cue.burst === 'blast' ? [18, 22, 26, 29, 33][tier] : 10) * unit;
      glow(ctx, x, y, radius * 1.23, color, 0.88 * pulse ** 3, detail);
      rays(ctx, x, y, radius, progress, cue.seed, 7 + tier, color, unit, detail);
      if (cue.burst === 'blast') smoke(ctx, x, y, radius, progress, tier === 4 ? '#795c76' : '#666375', cue.seed, detail);
      break;
    }
    case 'rail': {
      const angle = Math.atan2(dy, dx) + Math.PI / 2;
      diamond(ctx, x, y, (11 + 4 * progress) * size, 2.3 * size, color, pulse * 0.87, angle);
      diamond(ctx, x, y, 7 * size, 1.2 * unit, WHITE, pulse ** 2, angle);
      break;
    }
    case 'flak': {
      const radius = (cue.burst === 'blast' ? [24, 27, 32, 36, 43][tier] : 12) * unit;
      glow(ctx, x, y, radius, color, 0.87 * pulse ** 4, detail);
      if (cue.burst === 'blast') {
        circle(ctx, x, y, radius * (0.24 + 0.76 * (1 - pulse ** 2)), color, 2.3 * unit, pulse * 0.67);
        smoke(ctx, x, y, radius * 0.55, progress, '#63545a', cue.seed, detail);
      }
      const fragments = cue.burst === 'blast' ? [6, 9, 11, 14, 17][tier] : 5;
      rays(ctx, x, y, radius * 1.2, progress, cue.seed, fragments, color, 1.3 * unit, detail);
      break;
    }
    case 'ion':
      diamond(ctx, x, y, 11 * size, 2.6 * size, tier === 4 ? '#bda1ff' : color, pulse, progress * 2);
      rays(ctx, x, y, 17 * size, progress, cue.seed, 5 + tier, color, unit, detail);
      break;
    case 'drones':
      for (let i = 0; i < Math.ceil(4 * detail); i++) {
        const angle = i * Math.PI / 2 + 0.65, r = (4 + 15 * progress) * size;
        box(ctx, x + Math.cos(angle) * r - unit, y + Math.sin(angle) * r - unit, 3 * size, 2 * size,
          i % 2 ? color : WHITE, pulse);
      }
      break;
    case 'phoenix': {
      if (cue.burst === 'decoy') {
        circle(ctx, x, y, (3 + 9 * progress) * unit, '#ffac49', 1.6 * unit, pulse);
        diamond(ctx, x, y, 6 * unit * pulse, 2.4 * unit * pulse, WHITE, pulse, Math.PI / 4);
        rays(ctx, x, y, 17 * unit, progress, cue.seed, 6, '#ff742b', unit, detail);
        break;
      }
      const radius = [12, 17, 21, 26, 29][tier] * unit;
      glow(ctx, x, y, radius * 1.55, '#ff582c', pulse * 0.67, detail);
      burn(ctx, x, y, radius, progress, cue.seed, detail);
      break;
    }
    case 'bomb-bay':
      if (cue.burst === 'blast') bombBurst(ctx, x, y, tier, progress, cue, unit, detail);
      else if (cue.burst === 'clear') {
        circle(ctx, x, y, (3 + 11 * progress) * size, '#f4fbff', 1.5 * unit, pulse);
        diamond(ctx, x, y, 6 * size, 1.8 * size, WHITE, pulse, Math.PI / 4);
      } else rays(ctx, x, y, 12 * size, progress, cue.seed, 5, '#dabc96', unit, detail);
      break;
    case 'arc':
      diamond(ctx, x, y, 5 * size, 6.5 * size, color, pulse, Math.PI / 4);
      if (tier >= 1) circle(ctx, x, y, (5 + progress * 18) * size, color, 1.55 * unit, 0.67 * pulse);
      rays(ctx, x, y, 15 * size, progress, cue.seed, 6 + tier, WHITE, unit, detail);
      break;
  }
}

export function drawSurvivorTracer(ctx: CanvasRenderingContext2D, weapon: WeaponId, tier: WeaponVfxTier,
  tail: ScreenPoint, head: ScreenPoint, unit: number, detail: number, tint?: string): void {
  const { x, y } = head, dx = tail.x - x, dy = tail.y - y;
  const length = Math.max(1, Math.hypot(dx, dy)), color = tint ?? colorFor(weapon, tier);
  const cap = weapon === 'twin' ? [20, 23, 30, 36, 46][tier] : weapon === 'seeker' ? 25 + tier * 3 : 13 + tier * 3;
  const span = Math.min(1, cap * unit / length), tx = x + dx * span, ty = y + dy * span;
  if (weapon === 'seeker') {
    const smokeColor = tier === 4 ? '#92718f' : '#757484';
    for (let i = Math.ceil(4 * detail); i > 0; i--) {
      const t = i * 0.25, radius = (1.3 + t * 3) * unit;
      ellipse(ctx, x + dx * span * t, y + dy * span * t, radius, radius * 0.86, smokeColor, 0.58 - t * 0.31);
    }
    line(ctx, x + dx * span * 0.37, y + dy * span * 0.37, x, y, color, (3.3 + tier * 0.38) * unit, 0.84);
    line(ctx, x + dx * span * 0.19, y + dy * span * 0.19, x, y, WHITE, 1.7 * unit, 0.96);
    return;
  }
  if (weapon === 'twin' && tier === 4 && detail > 0.36) {
    ctx.beginPath(); ctx.moveTo(tx, ty);
    ctx.quadraticCurveTo((tx + x) / 2 + dy / length * 5 * unit, (ty + y) / 2 - dx / length * 5 * unit, x, y);
    ctx.globalAlpha = 0.18; ctx.strokeStyle = color; ctx.lineWidth = 11 * unit; ctx.stroke();
  }
  const width = weapon === 'flak' ? 4.3 : weapon === 'drones' ? 2.9 : 3.2;
  line(ctx, tx, ty, x, y, color, (width + tier * 0.47) * unit, 0.64);
  line(ctx, (tx + x) / 2, (ty + y) / 2, x, y, weapon === 'pods' ? '#d7fcff' : WHITE,
    (1.3 + tier * 0.13) * unit, 0.94);
}

export function drawSurvivorWake(ctx: CanvasRenderingContext2D, from: ScreenPoint, to: ScreenPoint,
  tier: WeaponVfxTier, tick: number, index: number, fade: number, unit: number, detail: number): void {
  const width = [4.5, 5.8, 7, 8, 16][tier] * unit, plasma = tier === 4;
  if (plasma && detail > 0.36) line(ctx, from.x, from.y, to.x, to.y, '#7960d6', width * 1.75, fade * 0.22);
  line(ctx, from.x, from.y, to.x, to.y, colorFor('ion', tier), width, fade * 0.68);
  line(ctx, from.x, from.y, to.x, to.y, '#e0fff9', (plasma ? 2.5 : 1.55) * unit, fade);
  if (index % (detail > 0.58 ? 3 : 6) === 0) {
    const t = (tick / 26 + index * 0.19) % 1;
    const x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t;
    diamond(ctx, x, y, 3.2 * unit, 1.9 * unit, '#d6fff5', fade);
  }
}

export function drawIonDrag(ctx: CanvasRenderingContext2D, at: ScreenPoint, tail: ScreenPoint | null, fade: number,
  unit: number, detail: number): void {
  const { x, y } = at;
  diamond(ctx, x, y, 4.6 * unit, 2.4 * unit, '#bffaff', fade * 0.86);
  if (!tail) return;
  const dx = tail.x - x, dy = tail.y - y, length = Math.hypot(dx, dy);
  if (length < 0.5) return;
  const ux = dx / length, uy = dy / length, reach = clamp(length, 12 * unit, 30 * unit);
  const strands = Math.ceil(3 * detail);
  for (let i = 0; i < strands; i++) {
    const side = (i - (strands - 1) / 2) * 4 * unit;
    const sx = x - uy * side, sy = y + ux * side;
    const span = reach * (1 - Math.abs(side) / (12 * unit));
    line(ctx, sx + ux * 3 * unit, sy + uy * 3 * unit, sx + ux * span, sy + uy * span,
      '#58deef', 2.5 * unit, fade * 0.76);
    line(ctx, sx + ux * 3 * unit, sy + uy * 3 * unit, sx + ux * span * 0.62, sy + uy * span * 0.62,
      '#d7fcff', unit, fade);
  }
}

export function bombStaggerFlash(stagger: NonNullable<Enemy['bombStagger']>, tick: number): number {
  const { bomb } = REAR_ORDNANCE;
  const heavy = Math.hypot(stagger.x, stagger.z) > (bomb.stagger.speed + bomb.shockwave.speed) / 2;
  const age = (heavy ? bomb.shockwave.ticks : bomb.stagger.ticks) - (stagger.until - tick);
  return clamp(1 - age / 7, 0, 1);
}

export function bombClearRadius(effect: Extract<Effect, { kind: 'bomb-blast' }>): number {
  const { bomb } = REAR_ORDNANCE;
  return effect.clearRadius ?? Math.max(bomb.clearRadius, (effect.radius ?? 0) * bomb.clearScale);
}

export function drawBombStagger(ctx: CanvasRenderingContext2D, at: ScreenPoint, flash: number,
  unit: number, reducedMotion: boolean): void {
  const { x, y } = at;
  diamond(ctx, x, y, 9 * unit, 3.8 * unit, '#ffffff', flash * (reducedMotion ? 0.52 : 0.94), -0.38);
  if (!reducedMotion) line(ctx, x - 7 * unit, y + 4 * unit, x + 2 * unit, y + 1.5 * unit, '#e4d9ca', unit, flash);
}

export function drawSurvivorDrone(ctx: CanvasRenderingContext2D, center: ScreenPoint, tip: ScreenPoint,
  tier: WeaponVfxTier, index: number, unit: number, detail: number): void {
  const color = colorFor('drones', tier), radius = Math.max(4 * unit, Math.hypot(tip.x - center.x, tip.y - center.y));
  const angle = Math.atan2(tip.y - center.y, tip.x - center.x);
  const trail = (tier >= 3 && index % 2 ? -1 : 1) * (0.55 + tier * 0.19);
  ctx.beginPath(); ctx.arc(center.x, center.y, radius, angle - trail, angle, trail < 0);
  ctx.strokeStyle = color; ctx.globalAlpha = 0.62; ctx.lineWidth = (2.2 + tier * 0.42) * unit; ctx.stroke();
  if (tier === 4) glow(ctx, tip.x, tip.y, 10 * unit, color, 0.61, detail);
  diamond(ctx, tip.x, tip.y, (3.4 + tier * 0.4) * unit, 2.3 * unit, color, 0.95, angle);
  box(ctx, tip.x - unit, tip.y - unit, 2 * unit, 2 * unit, WHITE);
}

export function drawCollectorPickup(ctx: CanvasRenderingContext2D, drone: ScreenPoint, pickup: ScreenPoint,
  life: number, unit: number, detail: number): void {
  line(ctx, drone.x, drone.y, pickup.x, pickup.y, '#baf581', 1.5 * unit, 0.55 * life);
  glow(ctx, pickup.x, pickup.y, 9 * unit, '#8dff9a', 0.72 * life, detail);
  diamond(ctx, pickup.x, pickup.y, 3 * unit, 3 * unit, '#bcffa6', 0.94 * life);
}

export function drawSurvivorFlare(ctx: CanvasRenderingContext2D, head: ScreenPoint, tail: ScreenPoint,
  tier: WeaponVfxTier, tick: number, unit: number, detail: number): void {
  const { x, y } = head, dx = x - tail.x, dy = y - tail.y;
  const length = Math.hypot(dx, dy);
  const ux = length > 0.1 ? dx / length : 0, uy = length > 0.1 ? dy / length : 1;
  const size = [4.5, 5.6, 6.8, 7.6, 9.3][tier] * unit;
  const span = Math.min(length, (23 + tier * 4) * unit);
  line(ctx, x - ux * span, y - uy * span, x, y, '#ec3b20', size, 0.58);
  line(ctx, x - ux * span * 0.61, y - uy * span * 0.61, x, y, '#ffb047', size * 0.49, 0.86);
  glow(ctx, x, y, size * 2.9, '#ff682d', 0.73, detail);
  if (tier === 4) {
    const flap = (1.25 + 0.46 * Math.sin(tick * 0.32)) * size;
    for (const side of [-1, 1]) {
      const nx = -uy * side, ny = ux * side;
      ctx.globalAlpha = 0.9; ctx.fillStyle = side < 0 ? '#ff7429' : '#ffc04d';
      ctx.beginPath(); ctx.moveTo(x + ux * size, y + uy * size);
      ctx.quadraticCurveTo(x + ux * flap + nx * size, y + uy * flap + ny * size,
        x - ux * size * 0.55 + nx * flap * 1.55, y - uy * size * 0.55 + ny * flap * 1.55);
      ctx.quadraticCurveTo(x - ux * size + nx * size, y - uy * size + ny * size, x - ux * size * 0.72, y - uy * size * 0.72);
      ctx.fill();
    }
  }
  diamond(ctx, x, y, size * 0.94, size * 0.34, WHITE, 0.97, Math.atan2(uy, ux));
  for (let i = 0; i < Math.ceil((3 + tier) * detail); i++) {
    const age = (tick * 0.045 + i * 0.23) % 1;
    const back = age * (span * 0.8 + 7 * unit), side = Math.sin(i * 2.4 + age * 4) * age * size * 1.4;
    diamond(ctx, x - ux * back - uy * side, y - uy * back + ux * side, 1.7 * unit, unit,
      i % 2 ? '#ff6a31' : '#ffd084', 0.87 * (1 - age));
  }
}

export function drawSettledFlare(ctx: CanvasRenderingContext2D, at: ScreenPoint, tier: WeaponVfxTier,
  tick: number, unit: number, detail: number, reducedMotion: boolean): void {
  const { x, y } = at, size = (6 + tier) * unit;
  const pulse = reducedMotion ? 0.55 : 0.55 + 0.45 * Math.sin(tick * 0.11);
  if (!reducedMotion) glow(ctx, x, y, size * 2.4, '#ff5728', 0.4 + pulse * 0.29, detail);
  ellipse(ctx, x, y, size * (1 + pulse * 0.23), size * 0.64, '#ff983b', 0.69 + pulse * 0.24, 1.55 * unit);
  diamond(ctx, x, y, size * 0.64, size * 0.37, '#fff1b2', 0.95);
  if (reducedMotion) return;
  const embers = Math.ceil(4 * detail);
  for (let i = 0; i < embers; i++) {
    const rise = (tick * 0.047 + i / embers) % 1;
    const dx = (noise(i, 3) - 0.5) * size * 1.9;
    diamond(ctx, x + dx, y - rise * size * 1.85, unit, 1.5 * unit, '#ff6b2d', 0.9 * (1 - rise));
  }
}

export function drawDecoyTrail(ctx: CanvasRenderingContext2D, head: ScreenPoint, tail: ScreenPoint,
  flare: ScreenPoint | null, unit: number): void {
  const dx = head.x - tail.x, dy = head.y - tail.y, length = Math.hypot(dx, dy);
  if (length < 0.5) return;
  const ux = dx / length, uy = dy / length, span = clamp(length, 20 * unit, 43 * unit);
  const side = flare ? (flare.y - head.y) * ux - (flare.x - head.x) * uy : 0;
  const bend = clamp(side * 0.48, -span * 0.48, span * 0.48);
  ctx.beginPath();
  ctx.moveTo(head.x - ux * span, head.y - uy * span);
  ctx.quadraticCurveTo(head.x - ux * span * 0.53 + uy * bend, head.y - uy * span * 0.53 - ux * bend,
    head.x, head.y);
  ctx.globalAlpha = 0.8; ctx.strokeStyle = '#bc4d27'; ctx.lineWidth = 4.7 * unit; ctx.stroke();
  ctx.globalAlpha = 0.94; ctx.strokeStyle = '#ffd18b'; ctx.lineWidth = 1.65 * unit; ctx.stroke();
}

export function drawSurvivorBomb(ctx: CanvasRenderingContext2D, head: ScreenPoint | null, shadow: ScreenPoint | null,
  height: number, tier: WeaponVfxTier, unit: number): void {
  const proximity = 1 - clamp(height / 72, 0, 1), size = (4.2 + tier * 0.6) * unit;
  if (shadow) {
    const radius = (4 + 5 * proximity + tier * 0.65) * unit;
    ellipse(ctx, shadow.x, shadow.y, radius, radius * 0.52, '#15161a', 0.4 + proximity * 0.38);
    ellipse(ctx, shadow.x, shadow.y, radius, radius * 0.52, '#e2cbb4', 0.41 + proximity * 0.2, unit);
  }
  if (!head) return;
  const dx = shadow ? shadow.x - head.x : 0, dy = shadow ? shadow.y - head.y : 0;
  const angle = Math.hypot(dx, dy) > 1 ? Math.atan2(dy, dx) : Math.PI / 2;
  const ux = Math.cos(angle), uy = Math.sin(angle);
  if (shadow && Math.hypot(dx, dy) > size * 1.6) {
    line(ctx, head.x, head.y, shadow.x, shadow.y, '#d2bda6', 0.9 * unit, 0.22);
  }
  diamond(ctx, head.x - ux * size * 0.75, head.y - uy * size * 0.75, size * 0.44, size * 0.75,
    '#a09184', 0.94, angle);
  ellipse(ctx, head.x, head.y, size * 1.05, size * 0.46, '#25232a', 0.98, 0, angle);
  ellipse(ctx, head.x, head.y, size * 1.05, size * 0.46, tier === 4 ? '#f3be8b' : '#b2a18f', 0.9, unit, angle);
  line(ctx, head.x - uy * size * 0.36, head.y + ux * size * 0.36, head.x + uy * size * 0.36,
    head.y - ux * size * 0.36, tier === 4 ? '#ffcc75' : '#e0cbb2', 1.2 * unit);
}

export function drawSurvivorBurn(ctx: CanvasRenderingContext2D, at: ScreenPoint, tier: WeaponVfxTier,
  progress: number, seed: number, unit: number, detail: number): void {
  const radius = [13, 18, 24, 29, 33][tier] * unit;
  glow(ctx, at.x, at.y, radius * (0.9 + progress * 0.7), '#ff4b23', 0.55 * (1 - progress), detail);
  burn(ctx, at.x, at.y, radius, progress, seed, detail);
}

export function drawRailCharge(ctx: CanvasRenderingContext2D, at: ScreenPoint, tier: WeaponVfxTier,
  progress: number, tick: number, unit: number, detail: number): void {
  const color = colorFor('rail', tier), radius = (15 + tier * 2.6) * unit, power = 0.2 + progress * 0.75;
  glow(ctx, at.x, at.y, radius * power, color, power, detail);
  for (let i = 0; i < Math.ceil((4 + tier) * detail); i++) {
    const angle = i * 2.4 + tick * 0.045, r = radius * (1.16 - progress);
    const dx = Math.cos(angle) * r, dy = Math.sin(angle) * r;
    line(ctx, at.x + dx, at.y + dy, at.x + dx * 0.57, at.y + dy * 0.57, color, 1.3 * unit, power);
  }
  diamond(ctx, at.x, at.y, (tier === 4 ? 6 : 4) * unit * power, 4 * unit * power,
    '#e8f6ff', power, tier === 4 ? tick * 0.078 : 0);
}

export function drawAegisHalo(ctx: CanvasRenderingContext2D, at: ScreenPoint, radius: number,
  tick: number, unit: number, detail: number): void {
  const panels = detail > 0.58 ? 12 : 6;
  for (let i = 0; i < panels; i++) {
    const angle = tick * 0.018 + i * TAU / panels, shine = 0.42 + 0.23 * Math.sin(tick * 0.085 + i * 0.7);
    ctx.beginPath();
    ctx.ellipse(at.x, at.y, radius, radius * 0.69, 0, angle, angle + TAU / panels * 0.69);
    ctx.strokeStyle = '#57d9f1'; ctx.lineWidth = 5 * unit; ctx.globalAlpha = shine * 0.39; ctx.stroke();
    ctx.strokeStyle = '#d6fcff'; ctx.lineWidth = 1.8 * unit; ctx.globalAlpha = shine; ctx.stroke();
  }
}

export function drawStormCrown(ctx: CanvasRenderingContext2D, at: ScreenPoint, tick: number, unit: number, detail: number): void {
  const motes = Math.max(3, Math.ceil(8 * detail));
  for (let i = 0; i < motes; i++) {
    const angle = tick * 0.056 + i * TAU / motes;
    diamond(ctx, at.x + Math.cos(angle) * 23 * unit, at.y - 4 * unit + Math.sin(angle) * 12 * unit,
      1.8 * unit, (2.8 + Math.sin(angle) * 0.7) * unit, '#ffe68a', 0.78, angle);
  }
}

export function drawRackLock(ctx: CanvasRenderingContext2D, at: ScreenPoint, tick: number, unit: number): void {
  ctx.strokeStyle = '#ff8bd8'; ctx.lineWidth = 1.3 * unit; ctx.globalAlpha = 0.67;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const angle = tick * 0.035 + i * Math.PI / 2, r = 16 * unit;
    ctx.moveTo(at.x + Math.cos(angle) * r, at.y + Math.sin(angle) * r);
    ctx.arc(at.x, at.y, r, angle, angle + 0.71);
  }
  ctx.stroke();
}
