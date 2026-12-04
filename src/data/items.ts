import { scaleTravel } from './speed.ts';
import { ELITE_SQUADS, SURVIVOR_MINIBOSSES } from './encounters.ts';

export const WEAPON_IDS = ['twin', 'pods', 'seeker', 'rail', 'flak', 'ion', 'drones', 'phoenix', 'bomb-bay', 'arc'] as const;
export const BUFF_IDS = ['overdrive-coil', 'hull-plating', 'magnet-core', 'band-lens', 'vector-thrusters',
  'flare-bay', 'ordnance-rack', 'fire-control', 'capacitor', 'salvage-beacon'] as const;
export const STAT_IDS = ['stat-atk', 'stat-def', 'stat-aspd', 'stat-spd', 'stat-hp'] as const;
export const OVERFLOW_IDS = ['credits', 'repair', 'refuel'] as const;

export type WeaponId = typeof WEAPON_IDS[number];
export type BuffId = typeof BUFF_IDS[number];
export type GearId = WeaponId | BuffId;
export type StatId = typeof STAT_IDS[number];
export type DraftChoiceId = GearId | StatId | typeof OVERFLOW_IDS[number];
export type FamilyId = 'ballistic' | 'ordnance' | 'energy';

export const STAT_UPGRADES = {
  'stat-atk': { perLevel: 0.08, maxLevel: 15 },
  'stat-def': { perLevel: 1, maxLevel: 10 },
  'stat-aspd': { perLevel: 0.06, maxLevel: 11, minimum: 0.35 },
  'stat-spd': { perLevel: 0.06, maxLevel: 6 },
  'stat-hp': { perLevel: 15, maxLevel: 2 },
} as const satisfies Record<StatId, { perLevel: number; maxLevel: number; minimum?: number }>;

type Coverage = 'forward-and-below' | 'same-band' | 'adjacent-homing' | 'vertical-blast'
  | 'climb-curtain' | 'tilted-orbit' | 'falling' | 'adjacent-chain';
type RankScale = readonly [number, number, number, number, number, number, number];
type WeaponDefinition = {
  family: FamilyId;
  coverage: Coverage;
  tuning: Record<string, number | readonly number[]> & { damageScale: RankScale; cooldownScale: RankScale };
};

export const TWIN_VOLLEYS = {
  1: [0],
  2: [-2.2, 2.2],
  3: [-3.4, 0, 3.4],
  4: [-4.2, -1.6, 1.6, 4.2],
  5: [-5.4, -2.7, 0, 2.7, 5.4],
} as const;

export const WEAPONS = {
  twin: {
    family: 'ballistic', coverage: 'forward-and-below',
    tuning: { cooldownTicks: 30, barrels: [1, 1, 2, 2, 3, 4, 5], damage: 12, range: scaleTravel(80),
      damageScale: [1, 1.25, 1.25, 1.25, 1.45, 1.45, 1.7], cooldownScale: [1, 1, 1, 0.88, 0.88, 0.88, 0.82],
      pierce: [0, 0, 0, 1, 1, 1, 2], tracerScale: [1, 1, 1, 1, 1.3, 1.3, 1.3], fanDegrees: [0, 0, 0, 0, 0, 6, 6] },
  },
  pods: {
    family: 'ballistic', coverage: 'same-band',
    tuning: { cooldownTicks: 43, range: [45, 45, 55, 55, 55, 55, 65].map(scaleTravel), damage: 8,
      damageScale: [1, 1, 1.25, 1.25, 1.25, 1.5, 1.5], cooldownScale: [1, 1, 1, 1, 1, 1, 1],
      flank: [1, 2, 2, 2, 3, 3, 3], rear: [0, 0, 0, 1, 1, 1, 2], pierce: [0, 0, 0, 0, 0, 1, 1] },
  },
  seeker: {
    family: 'ordnance', coverage: 'adjacent-homing',
    tuning: { cooldownTicks: 180, count: [3, 4, 4, 5, 6, 6, 8],
      damageScale: [1, 1, 1.25, 1.25, 1.25, 1.5, 1.5], cooldownScale: [1, 1, 1, 1, 1, 0.9, 0.9],
      damage: 8, range: scaleTravel(95), speed: scaleTravel(86), verticalSpeed: 34, turnRate: 4.6,
      radius: [9, 9, 11.5, 11.5, 11.5, 14, 14].map(scaleTravel),
      lifeSeconds: 1.8, spread: 0.14 },
  },
  rail: {
    family: 'energy', coverage: 'same-band',
    tuning: { chargeTicks: 54, cooldownTicks: 144, range: [130, 130, 130, 160, 160, 160, 160].map(scaleTravel),
      damageScale: [1, 1, 1.35, 1.35, 1.75, 1.75, 2], cooldownScale: [1, 1, 1, 1, 1, 0.9, 0.85],
      damage: 24, window: 3, width: [3, 4.5, 4.5, 4.5, 4.5, 4.5, 6].map(scaleTravel),
      lowerBandAt: 3, upperBandAt: 5, repeatAt: 6, repeatTicks: 18,
      lingerAt: 7, lingerTicks: 30, lingerDamageScale: 0.25 },
  },
  flak: {
    family: 'ballistic', coverage: 'vertical-blast',
    tuning: { cooldownTicks: 144, radius: [16, 18.5, 18.5, 18.5, 21, 21, 21].map(scaleTravel),
      damageScale: [1, 1.2, 1.2, 1.2, 1.4, 1.4, 1.6], cooldownScale: [1, 1, 1, 1, 1, 1, 1],
      range: scaleTravel(60), speed: scaleTravel(150), damage: 18, halfHeight: 28,
      count: [1, 1, 2, 2, 2, 3, 3], fragments: [0, 0, 0, 6, 6, 6, 12], spread: 0.16,
      fragmentDamage: 7, fragmentSpeed: scaleTravel(110), fragmentLifeSeconds: 0.22 },
  },
  ion: {
    family: 'energy', coverage: 'climb-curtain',
    tuning: { lifeTicks: [180, 240, 240, 240, 240, 240, 240], width: [4.5, 4.5, 5.8, 5.8, 5.8, 7, 7].map(scaleTravel),
      damageScale: [1, 1, 1.25, 1.25, 1.5, 1.5, 1.75], cooldownScale: [1, 1, 1, 1, 1, 0.9, 0.9],
      count: [1, 1, 1, 2, 2, 2, 3], laneOffset: scaleTravel(6), sampleTicks: 8,
      trailOffset: scaleTravel(9), hitCooldownTicks: 30, damage: 9, salvageAt: 5 },
  },
  drones: {
    family: 'energy', coverage: 'tilted-orbit',
    tuning: { count: [2, 3, 3, 4, 4, 5, 6], radius: [14, 14, 18, 18, 18, 18, 18].map(scaleTravel),
      damageScale: [1, 1, 1.25, 1.25, 1.5, 1.5, 1.75], cooldownScale: [1, 1, 1, 1, 1, 0.92, 0.92],
      doubleOrbitAt: 7, innerScale: 0.72,
      tilt: 10, periodTicks: 145, damage: 10, hitRadius: 5, hitCooldownTicks: 24, fireAt: 5, fireCooldownTicks: 72,
      fireRange: scaleTravel(42.5), fireSpeed: scaleTravel(220), fireDamage: 8 },
  },
  phoenix: {
    family: 'ordnance', coverage: 'falling',
    tuning: { cooldownTicks: 240, damage: 10, lifeBonusTicks: [0, 60, 60, 60, 60, 60, 60],
      damageScale: [1, 1, 1, 1.25, 1.25, 1.5, 1.65], cooldownScale: [1, 1, 1, 1, 1, 1, 1],
      count: [1, 1, 2, 2, 3, 3, 4], burnRadius: [0, 0, 0, 10, 10, 15, 15].map(scaleTravel) },
  },
  'bomb-bay': {
    family: 'ordnance', coverage: 'falling',
    tuning: { cooldownTicks: 360, damage: 24, radius: [23, 27, 27, 31, 31, 31, 31].map(scaleTravel),
      damageScale: [1, 1.25, 1.25, 1.5, 1.5, 1.75, 1.75], cooldownScale: [1, 1, 1, 1, 1, 1, 1],
      volley: [1, 1, 2, 2, 3, 3, 4], followUpTicks: 12, fireAt: 6, fireTicks: 90, fireDamageScale: 0.25 },
  },
  arc: {
    family: 'energy', coverage: 'adjacent-chain',
    tuning: { cooldownTicks: 132, damage: 14, range: scaleTravel(42.5), jumpRange: scaleTravel(32),
      damageScale: [1, 1, 1, 1.25, 1.25, 1.5, 1.6], cooldownScale: [1, 1, 1, 1, 1, 1, 1],
      jumps: [2, 3, 4, 4, 5, 5, 7], branchesAt: 6, adjacentScale: 0.6,
      explosionAt: 4, explosionRadius: scaleTravel(12), explosionScale: 0.6 },
  },
} as const satisfies Record<WeaponId, WeaponDefinition>;

type BuffDefinition = { levels: readonly [Record<string, number>, Record<string, number>, Record<string, number>] };

export const BUFFS = {
  'overdrive-coil': { levels: [
    { bonusTicks: 30, echoBonus: 0.15 }, { bonusTicks: 60, echoBonus: 0.25 }, { bonusTicks: 90, echoBonus: 0.35 },
  ] },
  'hull-plating': { levels: [{ maxHull: 15 }, { maxHull: 30 }, { maxHull: 45 }] },
  'magnet-core': { levels: [
    { radiusScale: 1.2, extraWindow: 2 }, { radiusScale: 1.4, extraWindow: 4 }, { radiusScale: 1.6, extraWindow: 6 },
  ] },
  'band-lens': { levels: [
    { extraWindow: 1, railExtraWindow: 0.7, captureAngleScale: 1.15, railWidthScale: 1.15 },
    { extraWindow: 2, railExtraWindow: 1.4, captureAngleScale: 1.3, railWidthScale: 1.35 },
    { extraWindow: 3, railExtraWindow: 2.1, captureAngleScale: 1.45, railWidthScale: 1.55 },
  ] },
  'vector-thrusters': { levels: [{ agilityScale: 1.08 }, { agilityScale: 1.16 }, { agilityScale: 1.25 }] },
  'flare-bay': { levels: [
    { cooldownScale: 0.85, burnBonusTicks: 18 }, { cooldownScale: 0.75, burnBonusTicks: 36 },
    { cooldownScale: 0.65, burnBonusTicks: 54 },
  ] },
  'ordnance-rack': { levels: [
    { cooldownScale: 0.85, radiusScale: 1.1 }, { cooldownScale: 0.75, radiusScale: 1.2 },
    { cooldownScale: 0.65, radiusScale: 1.3 },
  ] },
  'fire-control': { levels: [
    { lockScale: 0.85, criticalChance: 0.05 }, { lockScale: 0.7, criticalChance: 0.10 }, { lockScale: 0.55, criticalChance: 0.15 },
  ] },
  capacitor: { levels: [{ cooldownScale: 0.94 }, { cooldownScale: 0.88 }, { cooldownScale: 0.82 }] },
  'salvage-beacon': { levels: [
    { xpScale: 1.1, creditScale: 1.1, luck: 0.04 }, { xpScale: 1.2, creditScale: 1.2, luck: 0.08 },
    { xpScale: 1.3, creditScale: 1.3, luck: 0.12 },
  ] },
} as const satisfies Record<BuffId, BuffDefinition>;

export const EVOLUTIONS = {
  twin: { id: 'aurora-gatling', buff: 'overdrive-coil', damageScale: 1.5, cooldownScale: 0.8 },
  pods: { id: 'aegis-halo', buff: 'hull-plating', damageScale: 1.4, cooldownScale: 0.9 },
  seeker: { id: 'swarm-rack', buff: 'fire-control', damageScale: 1.4, cooldownScale: 0.9 },
  rail: { id: 'prism-lance', buff: 'band-lens', damageScale: 1.45, cooldownScale: 0.9 },
  flak: { id: 'skybreaker', buff: 'capacitor', damageScale: 1.45, cooldownScale: 0.85 },
  ion: { id: 'plasma-ribbon', buff: 'vector-thrusters', damageScale: 1.45, cooldownScale: 0.9 },
  drones: { id: 'collector-swarm', buff: 'magnet-core', damageScale: 1.4, cooldownScale: 0.85 },
  phoenix: { id: 'phoenix-rising', buff: 'flare-bay', damageScale: 1.45, cooldownScale: 0.65 },
  'bomb-bay': { id: 'carpet-annihilator', buff: 'ordnance-rack', damageScale: 1.4, cooldownScale: 0.85 },
  arc: { id: 'storm-crown', buff: 'salvage-beacon', damageScale: 1.4, cooldownScale: 0.85 },
} as const satisfies Record<WeaponId, { id: string; buff: BuffId; damageScale: number; cooldownScale: number }>;
export type EvolutionId = typeof EVOLUTIONS[WeaponId]['id'];

type FamilyTier = {
  count: 2 | 3 | 4;
  damageScale: number;
  pierce?: number;
  radiusScale?: number;
  cooldownScale?: number;
};
export const FAMILIES = {
  ballistic: [{ count: 2, damageScale: 1.1 }, { count: 3, damageScale: 1.2, pierce: 1 }],
  ordnance: [{ count: 2, damageScale: 1.1 }, { count: 3, damageScale: 1.2, radiusScale: 1.2 }],
  energy: [{ count: 2, damageScale: 1.1 }, { count: 3, damageScale: 1.2, cooldownScale: 0.9 },
    { count: 4, damageScale: 1.3, cooldownScale: 0.9 }],
} as const satisfies Record<FamilyId, readonly FamilyTier[]>;

export type ChestDefinition = { id: string; second: number; carrierXp: number; heal: number } & (
  { kind: 'supply'; rewards: readonly { count: 1 | 3 | 5; weight: number }[] } |
  { kind: 'evolution'; bonus: readonly [number, number]; fallback: number }
);
export const CHESTS = [
  { id: 'coast-supply', second: ELITE_SQUADS['coast-elite-squad'].second, carrierXp: 30, heal: 15, kind: 'supply',
    rewards: [{ count: 1, weight: 70 }, { count: 3, weight: 25 }, { count: 5, weight: 5 }] },
  { id: 'first-evolution', second: SURVIVOR_MINIBOSSES['armored-transport'].second, carrierXp: 30, heal: 0,
    kind: 'evolution', bonus: [1, 2], fallback: 3 },
  { id: 'siege-supply', second: ELITE_SQUADS['siege-elite-ambush'].second, carrierXp: 30, heal: 15, kind: 'supply',
    rewards: [{ count: 1, weight: 40 }, { count: 3, weight: 45 }, { count: 5, weight: 15 }] },
  { id: 'second-evolution', second: SURVIVOR_MINIBOSSES['escort-commander'].second, carrierXp: 30, heal: 15,
    kind: 'evolution', bonus: [1, 2], fallback: 3 },
] as const satisfies readonly ChestDefinition[];
export type ChestId = typeof CHESTS[number]['id'];

export type BillDefinition = { id: string; second: number; duration: number; demand: BillDemand; reward: BillReward };
type BillDemand =
  | { kind: 'front-kills' | 'ace-wipe' | 'pursuer-kills' | 'any-salvage'; count: number }
  | { kind: 'full-repayment'; kills: number; unharmedSeconds: number };
type BillReward = { upgrades?: number; rerolls?: number; chestPicks?: number; repair?: number | 'full' };
export const BILL_UNPAID_XP_SCALE = 0.75;
export const BILLS = [
  { id: 'first-levy', second: 60, duration: 40, demand: { kind: 'front-kills', count: 3 }, reward: { upgrades: 1 } },
  { id: 'ace-duty', second: 150, duration: 30, demand: { kind: 'ace-wipe', count: 3 }, reward: { rerolls: 1 } },
  { id: 'rear-guard', second: 255, duration: 30, demand: { kind: 'pursuer-kills', count: 3 }, reward: { chestPicks: 3 } },
  { id: 'high-recovery', second: 345, duration: 30, demand: { kind: 'any-salvage', count: 10 }, reward: { repair: 15, upgrades: 1 } },
  { id: 'full-repayment', second: 450, duration: 20, demand: { kind: 'full-repayment', kills: 25, unharmedSeconds: 20 },
    reward: { repair: 'full', upgrades: 2 } },
] as const satisfies readonly BillDefinition[];

export const STARTER_SHIP = { id: 'hawk', weapon: 'twin' } as const satisfies { id: string; weapon: WeaponId };
export const DRAFT_RULES = {
  cardCount: 3, baseSlots: 3, maxSlots: 4, weaponUnlockTick: 4 * 60 * 60, buffUnlockRank: 3,
  maxWeaponLevel: 7, maxBuffLevel: 3, rerolls: 1, maxRerolls: 3, maxBanishes: 2, maxSkips: 2,
  evolutionBuffPriorityLevel: 4,
  overchargedChance: 0, riskyChance: 0, riskHull: 10, repairHull: 15,
  creditReward: 25,
  xpBase: 4, xpPerLevel: 5, xpLateStartLevel: 10, xpLatePerLevel: 14,
} as const;
