import type { RegularEnemyKind } from '../enemy-kinds.ts';
import type { Band } from '../stage-types.ts';
import { ROSTER } from './roster.ts';
import { scaleClimb, scaleTravel } from './speed.ts';

export const PHASE_SECONDS = 120;
export const MINUTE_SECONDS = 60;
export const RUN_BOSS_SECONDS = 4 * PHASE_SECONDS;
export const RUN_END_SECONDS = RUN_BOSS_SECONDS + PHASE_SECONDS;
export const SWARM_CAPS = { mobile: 120, desktop: 200 } as const;
export const GNAT = {
  hp: 1, xp: 1, speed: scaleTravel(34), lifeSeconds: 12, range: scaleTravel(92), clearance: 22, spacing: scaleTravel(8),
  climbSpeed: scaleClimb(14),
  armored: { hp: 3, survivorHp: 70, xp: 3 }, sting: { contactDamage: 1, survivorContactDamage: 15 },
} as const;

export type GnatVariant = 'armored' | 'sting';

export type SwarmEventKind = 'ring';
export type SwarmEvent = { kind: SwarmEventKind; start: number; duration: number };
export const SWARM_EVENTS: readonly SwarmEvent[] = [
  { kind: 'ring', start: 110, duration: 15 }, { kind: 'ring', start: 315, duration: 10 },
];
export const SWARM_EVENT = {
  restSeconds: 15, ringSize: 72, legacyMagnetTicks: 90,
  ringRadius: scaleTravel(96), ringExitRadius: scaleTravel(12),
} as const;

export function swarmWindowAt(seconds: number): SwarmEvent | undefined {
  return SWARM_EVENTS.find(event => seconds >= event.start && seconds < event.start + event.duration + SWARM_EVENT.restSeconds);
}

export type SwarmFormation = 'ring' | 'line' | 'vee' | 'encircle';
export type RegularSpawn = {
  kind: RegularEnemyKind;
  band: Band | 'flank';
  bearing: number;
  range: number;
  weight: number;
};
export type RunPhase = {
  id: 'coast' | 'skirmish' | 'siege' | 'storm' | 'ace';
  starts: number;
  ends: number;
  lull: number;
  hpScale: number;
  regularCap: number;
  regularPerMinute: number;
  enemies: readonly RegularSpawn[];
  gnatsPerMinute: number;
  gnatsPerMinuteMobile: number;
  gnatFloor: number;
  gnatFloorMobile: number;
  eliteShare: number;
  gnatShare: Readonly<Record<GnatVariant, number>>;
  gnatStart: number;
  packSize: number;
  formations: readonly SwarmFormation[];
  bands: readonly Band[];
  splitBands: boolean;
};

const patrol: RegularSpawn = { kind: 'patrol', band: 1, bearing: 9, range: scaleTravel(92), weight: 6 };
const skimmer: RegularSpawn = { kind: 'skimmer', band: 0, bearing: -17, range: scaleTravel(95), weight: 3 };
const turret: RegularSpawn = { kind: 'turret', band: 1, bearing: 0, range: scaleTravel(99), weight: 2 };
const interceptor: RegularSpawn = { kind: 'interceptor', band: 2, bearing: 25, range: scaleTravel(103), weight: 3 };
const spotter: RegularSpawn = { kind: 'spotter', band: 2, bearing: 14, range: scaleTravel(119), weight: 2 };
const hound: RegularSpawn = { kind: 'hound', band: 1, bearing: 180, range: scaleTravel(80), weight: 2 };
const diver: RegularSpawn = { kind: 'diver', band: 2, bearing: -5, range: scaleTravel(113), weight: 3 };
const flanker: RegularSpawn = { kind: 'flanker', band: 'flank', bearing: 48, range: scaleTravel(104), weight: 2 };
const bomber: RegularSpawn = { kind: 'bomber', band: 1, bearing: 5, range: scaleTravel(117), weight: 1 };
const harrier: RegularSpawn = { kind: 'harrier', band: 1, bearing: -157, range: scaleTravel(73), weight: 2 };
const aegis: RegularSpawn = { kind: 'aegis', band: ROSTER.bands.mid, bearing: -34, range: scaleTravel(108), weight: 1 };
// Aegis uses the elite share; no other phase pool can randomly spawn a new type.
const coast = [{ ...patrol, weight: patrol.weight - aegis.weight }, aegis, skimmer, turret];
// Minute two brings the first pursuers forward so the opening escalates instead of repeating.
const pressure = [...coast, interceptor, hound];
const skirmish = [...coast, interceptor, spotter, hound];
const siege = [...skirmish, diver, flanker, bomber];
const elites = (pool: readonly RegularSpawn[], share: number): RegularSpawn[] => {
  const others = pool.filter(entry => entry.kind !== 'aegis');
  const total = others.reduce((sum, entry) => sum + entry.weight, 0);
  return [...others, { ...aegis, weight: total * share / (1 - share) }];
};
const storm = [...siege, harrier];

export const PHASES: readonly RunPhase[] = [
  {
    id: 'coast', starts: 0, ends: MINUTE_SECONDS, lull: 0, hpScale: 1,
    regularCap: 9, regularPerMinute: 14, enemies: elites(coast, 0.005), eliteShare: 0.005, gnatFloor: 14, gnatFloorMobile: 10,
    gnatShare: { armored: 0, sting: 0 },
    gnatsPerMinute: 42, gnatsPerMinuteMobile: 30, gnatStart: 20, packSize: 6,
    formations: ['vee', 'line'], bands: [1, 1, 0, 2], splitBands: false,
  },
  {
    id: 'coast', starts: MINUTE_SECONDS, ends: 2 * MINUTE_SECONDS, lull: 0, hpScale: 1.15,
    regularCap: 12, regularPerMinute: 18, enemies: elites(pressure, 0.01), eliteShare: 0.01, gnatFloor: 18, gnatFloorMobile: 13,
    gnatShare: { armored: 0, sting: 0.05 },
    gnatsPerMinute: 62, gnatsPerMinuteMobile: 46, gnatStart: 0, packSize: 8,
    formations: ['vee', 'line'], bands: [1, 1, 0, 2], splitBands: false,
  },
  {
    id: 'skirmish', starts: 2 * MINUTE_SECONDS, ends: 3 * MINUTE_SECONDS, lull: 0, hpScale: 1.3,
    regularCap: 15, regularPerMinute: 16, enemies: elites(skirmish, 0.02), eliteShare: 0.02, gnatFloor: 28, gnatFloorMobile: 22,
    gnatShare: { armored: 0.05, sting: 0.12 },
    gnatsPerMinute: 100, gnatsPerMinuteMobile: 90, gnatStart: 0, packSize: 14,
    formations: ['ring', 'line'], bands: [0, 1, 2], splitBands: false,
  },
  {
    id: 'skirmish', starts: 3 * MINUTE_SECONDS, ends: 4 * MINUTE_SECONDS, lull: 0, hpScale: 1.55,
    regularCap: 16, regularPerMinute: 16, enemies: elites(skirmish, 0.03), eliteShare: 0.03, gnatFloor: 38, gnatFloorMobile: 30,
    gnatShare: { armored: 0.08, sting: 0.12 },
    gnatsPerMinute: 135, gnatsPerMinuteMobile: 120, gnatStart: 0, packSize: 16,
    formations: ['ring', 'line'], bands: [0, 1, 2], splitBands: false,
  },
  {
    id: 'siege', starts: 4 * MINUTE_SECONDS, ends: 5 * MINUTE_SECONDS, lull: 0, hpScale: 1.9,
    regularCap: 22, regularPerMinute: 19, enemies: elites(siege, 0.04), eliteShare: 0.04, gnatFloor: 50, gnatFloorMobile: 40,
    gnatShare: { armored: 0.2, sting: 0.14 },
    gnatsPerMinute: 190, gnatsPerMinuteMobile: 170, gnatStart: 0, packSize: 20,
    formations: ['line', 'vee', 'ring', 'encircle'], bands: [0, 1, 2], splitBands: true,
  },
  {
    id: 'siege', starts: 5 * MINUTE_SECONDS, ends: 6 * MINUTE_SECONDS, lull: 0, hpScale: 2.3,
    regularCap: 24, regularPerMinute: 19, enemies: elites(siege, 0.05), eliteShare: 0.05, gnatFloor: 62, gnatFloorMobile: 50,
    gnatShare: { armored: 0.2, sting: 0.14 },
    gnatsPerMinute: 230, gnatsPerMinuteMobile: 200, gnatStart: 0, packSize: 24,
    formations: ['line', 'vee', 'ring', 'encircle'], bands: [0, 1, 2], splitBands: true,
  },
  {
    id: 'storm', starts: 6 * MINUTE_SECONDS, ends: 7 * MINUTE_SECONDS, lull: 0, hpScale: 2.8,
    regularCap: 28, regularPerMinute: 22, enemies: elites(storm, 0.09), eliteShare: 0.09, gnatFloor: 80, gnatFloorMobile: 64,
    gnatShare: { armored: 0.3, sting: 0.2 },
    gnatsPerMinute: 300, gnatsPerMinuteMobile: 260, gnatStart: 0, packSize: 28,
    formations: ['ring', 'vee', 'line', 'encircle'], bands: [0, 1, 2], splitBands: true,
  },
  {
    id: 'storm', starts: 7 * MINUTE_SECONDS, ends: 8 * MINUTE_SECONDS, lull: 0, hpScale: 3.4,
    regularCap: 28, regularPerMinute: 22, enemies: elites(storm, 0.12), eliteShare: 0.12, gnatFloor: 95, gnatFloorMobile: 74,
    gnatShare: { armored: 0.3, sting: 0.2 },
    gnatsPerMinute: 350, gnatsPerMinuteMobile: 300, gnatStart: 0, packSize: 32,
    formations: ['ring', 'vee', 'line', 'encircle'], bands: [0, 1, 2], splitBands: true,
  },
  {
    id: 'ace', starts: RUN_BOSS_SECONDS, ends: 9 * MINUTE_SECONDS, lull: 0, hpScale: 3.8,
    regularCap: 12, regularPerMinute: 6, enemies: [patrol, skimmer, interceptor], eliteShare: 0, gnatFloor: 18, gnatFloorMobile: 13,
    gnatShare: { armored: 0.25, sting: 0.20 },
    gnatsPerMinute: 60, gnatsPerMinuteMobile: 50, gnatStart: 0, packSize: 10,
    formations: ['vee', 'ring', 'encircle'], bands: [0, 1, 2], splitBands: true,
  },
  {
    id: 'ace', starts: 9 * MINUTE_SECONDS, ends: RUN_END_SECONDS, lull: 0, hpScale: 3.8,
    regularCap: 12, regularPerMinute: 6, enemies: [patrol, skimmer, interceptor], eliteShare: 0, gnatFloor: 18, gnatFloorMobile: 13,
    gnatShare: { armored: 0.25, sting: 0.20 },
    gnatsPerMinute: 60, gnatsPerMinuteMobile: 50, gnatStart: 0, packSize: 10,
    formations: ['vee', 'ring', 'encircle'], bands: [0, 1, 2], splitBands: true,
  },
];

export function phaseAt(seconds: number): RunPhase {
  const index = Math.floor(seconds / MINUTE_SECONDS);
  return PHASES[Math.min(PHASES.length - 1, Math.max(0, index))];
}

export function gnatVariantAt(phase: RunPhase, roll: number): GnatVariant | undefined {
  const { sting, armored } = phase.gnatShare;
  return roll < sting ? 'sting' : roll < sting + armored ? 'armored' : undefined;
}
