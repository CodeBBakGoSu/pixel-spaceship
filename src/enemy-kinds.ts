import { HEAT_TIERS } from './data/meta.ts';
import { GNAT, phaseAt, SWARM_CAPS, type GnatVariant, type RunPhase } from './data/phases.ts';
import { ROSTER } from './data/roster.ts';
import { SURVIVOR_COLLISION_DAMAGE, SURVIVOR_LEVEL_HULL } from './data/run-balance.ts';
import { scaleTravel } from './data/speed.ts';
import { TICKS_PER_SECOND } from './simulation-time.ts';
import type { Enemy } from './stage-types.ts';

export const ENEMY_KINDS = {
  patrol: { hp: 2, xp: 1, cap: 24, firstShot: 86, speed: scaleTravel(22), pursuit: scaleTravel(32), boltSpeed: scaleTravel(58) },
  interceptor: { hp: 4, xp: 2, cap: 24, firstShot: 95, speed: scaleTravel(31), pursuit: scaleTravel(42), boltSpeed: scaleTravel(75) },
  skimmer: { hp: 2, xp: 1, cap: 4, firstShot: 91, speed: scaleTravel(32), boltSpeed: scaleTravel(85) },
  spotter: { hp: 4, xp: 2, cap: 2, firstShot: 95, speed: scaleTravel(18), boltSpeed: scaleTravel(102) },
  hound: { hp: 3, xp: 1, cap: 3, firstShot: 100, speed: scaleTravel(60), boltSpeed: scaleTravel(74) },
  'twin-chaser': { hp: 3, xp: 1, cap: 4, firstShot: 100, speed: scaleTravel(60), boltSpeed: scaleTravel(74) },
  flanker: { hp: 3, xp: 1, cap: 2, firstShot: 96, speed: scaleTravel(62), boltSpeed: scaleTravel(69) },
  crosswing: { hp: 3, xp: 1, cap: 2, firstShot: 96, speed: scaleTravel(52), boltSpeed: scaleTravel(69) },
  harrier: { hp: 4, xp: 2, cap: 1, firstShot: 100, speed: scaleTravel(58), boltSpeed: scaleTravel(72) },
  diver: { hp: 4, xp: 2, cap: 2, firstShot: 110, speed: scaleTravel(30), boltSpeed: scaleTravel(76) },
  manta: { hp: 4, xp: 2, cap: 2, firstShot: 110, speed: scaleTravel(30), boltSpeed: scaleTravel(76) },
  mender: { hp: 3, xp: 2, cap: 2, firstShot: 110, speed: scaleTravel(20), boltSpeed: scaleTravel(58) },
  electrode: { hp: 4, xp: 2, cap: 2, firstShot: 78, speed: scaleTravel(26) },
  afterimage: { hp: 4, xp: 2, cap: 1, firstShot: 60, speed: scaleTravel(64) },
  bomber: { hp: 10, xp: 3, cap: 6, firstShot: 100, speed: scaleTravel(16), boltSpeed: scaleTravel(58) },
  turret: { hp: 4, xp: 1, cap: 12, firstShot: 105 },
  aegis: ROSTER.aegis,
  gnat: { hp: GNAT.hp, xp: GNAT.xp, cap: SWARM_CAPS.desktop, firstShot: 0, speed: GNAT.speed },
} as const;

export type EnemyKind = keyof typeof ENEMY_KINDS;

export const SURVIVOR_ENEMY_STATS = {
  gnat: { hp: 26, shot: 8, contact: 8 },
  patrol: { hp: 60, shot: 12, contact: 15 },
  skimmer: { hp: 60, shot: 12, contact: 15 },
  interceptor: { hp: 115, shot: 14, contact: 16 },
  spotter: { hp: 115, shot: 16, contact: 16 },
  hound: { hp: 85, shot: 14, contact: 16 },
  'twin-chaser': { hp: 85, shot: 14, contact: 16 },
  flanker: { hp: 85, shot: 15, contact: 17 },
  crosswing: { hp: 85, shot: 15, contact: 17 },
  harrier: { hp: 115, shot: 18, contact: 18 },
  diver: { hp: 115, shot: 16, contact: 18 },
  manta: { hp: 115, shot: 16, contact: 18 },
  mender: { hp: 85, shot: 12, contact: 14 },
  electrode: { hp: 150, shot: 13, contact: 16 },
  afterimage: { hp: 145, shot: 17, contact: 16 },
  bomber: { hp: 280, shot: 17, contact: 18 },
  turret: { hp: 115, shot: 15, contact: 17 },
  aegis: { hp: 150, shot: 16, contact: 18 },
} as const satisfies Record<EnemyKind, { hp: number; shot: number; contact: number }>;

const PHASE_DAMAGE_SCALE: Record<RunPhase['id'], number> = {
  coast: 1, skirmish: 1.15, siege: 1.3, storm: 1.4, ace: 1.5,
};

export function survivorPhaseDamage(damage: number, tick: number): number {
  return Math.round(damage * PHASE_DAMAGE_SCALE[phaseAt(tick / TICKS_PER_SECOND).id]);
}

/** Spawn-time pilot level bonus (Vampire Survivors scales HP with player level); capped so it trails the build. */
export function survivorLevelScale(level: number, elite = false): number {
  const { perLevel, elitePerLevel, cap, eliteCap } = SURVIVOR_LEVEL_HULL;
  return Math.min(elite ? eliteCap : cap, 1 + Math.max(0, level - 1) * (elite ? elitePerLevel : perLevel));
}

export function survivorEnemyHull(kind: EnemyKind, seconds: number, heat: number, variant?: GnatVariant, level = 1): number {
  const baseHp = kind === 'gnat' && variant === 'armored' ? GNAT.armored.survivorHp : SURVIVOR_ENEMY_STATS[kind].hp;
  const phaseScale = phaseAt(seconds).hpScale;
  const hpScale = kind === 'gnat' ? 1 + (phaseScale - 1) * 0.55 : phaseScale;
  return Math.round(baseHp * hpScale * HEAT_TIERS[heat].armorScale * survivorLevelScale(level));
}

export const isBodyHazard = (enemy: Enemy, survivors = false): boolean =>
  survivors || enemy.kind !== 'gnat' || enemy.gnatVariant === 'sting';

export function enemyContactDamage(enemy: Enemy, survivors: boolean, tick: number): number {
  const sting = enemy.gnatVariant === 'sting';
  if (!survivors) return sting ? GNAT.sting.contactDamage : 2;
  const damage = sting ? GNAT.sting.survivorContactDamage : SURVIVOR_ENEMY_STATS[enemy.kind].contact;
  return Math.min(SURVIVOR_COLLISION_DAMAGE, survivorPhaseDamage(damage, tick));
}
export type RegularEnemyKind = Exclude<EnemyKind, 'gnat'>;
export type NewEnemyKind = Exclude<RegularEnemyKind, 'patrol' | 'interceptor' | 'aegis'>;

export function isNewEnemyKind(value: string | null): value is NewEnemyKind {
  return value !== null && value !== 'patrol' && value !== 'interceptor' && value !== 'gnat' && value !== 'aegis'
    && Object.prototype.hasOwnProperty.call(ENEMY_KINDS, value);
}

export const NEW_ENEMY_KINDS = Object.keys(ENEMY_KINDS).filter(isNewEnemyKind);
