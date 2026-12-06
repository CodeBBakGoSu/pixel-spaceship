import { scaleTravel } from './speed.ts';

export const LEGACY_BOSS_SECONDS = 105;
export const LEGACY_END_SECONDS = 180;
export const PICKUP_LIMIT = 150;
export const PLAYER_SHOT_LIMIT = 128;
export const HOSTILE_SHOT_LIMIT = 64;
export const REGULAR_SALVAGE_MULTIPLIER = 3;
export const MAGNET_DROP_CHANCE = 0.05;
export const SALVAGE_CAPTURE_TICKS = 36;
export const RUN_BEACON_LEAD_SECONDS = 15;
export const ECHO_RATE_BONUS = 0.35;
export const SURVIVOR_START_HULL = 150;
// Per-hit ceilings after phase scaling: late phases hit more often, not for a third of the hull at once.
export const SURVIVOR_BOLT_DAMAGE = 22;
export const SURVIVOR_COLLISION_DAMAGE = 26;
export const SURVIVOR_GRIT = { hullRatio: 0.25, damageScale: 0.75, cooldownSeconds: 45, invulnerabilitySeconds: 0.75 } as const;
export const SURVIVOR_LEVEL_HULL = { perLevel: 0.025, elitePerLevel: 0.05, cap: 1.6, eliteCap: 2 } as const;
// Regular fire cadence and bolt speed tighten as the sortie advances.
export const SURVIVOR_PHASE_TEMPO = {
  coast: { fireInterval: 1, boltSpeed: 1 }, skirmish: { fireInterval: 0.92, boltSpeed: 1.05 },
  siege: { fireInterval: 0.84, boltSpeed: 1.1 }, storm: { fireInterval: 0.78, boltSpeed: 1.15 }, ace: { fireInterval: 0.78, boltSpeed: 1.15 },
} as const;
export const SURVIVOR_FIRST_SHOT_SCALE = 0.6;
export const REGULAR_FIRE_INTERVAL_SCALE = 0.62;
export const SURVIVOR_XP_SCALE = 2;
export const PHASE_REPAIR_HULL = 45;
export const PHASE_REPAIR_SECONDS = [105, 225, 345, 465] as const;
export const PHASE_CREDIT_BONUS = 25;
export const BILL_CREDIT_BONUS = 25;
export const PHASE_NOTICE_TICKS = 210;
export const WEAPON_FX_LIMIT = 64;

export const PLAYER_PROJECTILES = {
  boltSpeed: scaleTravel(320), reversalSpeed: scaleTravel(485), strafeSpeed: scaleTravel(230),
  strafeMinRange: scaleTravel(16), strafeRange: scaleTravel(70),
} as const;

export const REAR_ORDNANCE = {
  bomb: { proximity: scaleTravel(16), clearRadius: scaleTravel(28), clearScale: 1.22,
    stagger: { ticks: 12, speed: scaleTravel(17) }, shockwave: { ticks: 22, speed: scaleTravel(23) } },
  flare: { aftOffset: scaleTravel(8), kick: scaleTravel(70), fanSpacing: scaleTravel(3.4), lateralSpeed: scaleTravel(10),
    settleTicks: 30, decoyRange: scaleTravel(48) },
} as const;

export const REPLAY_RISK_HULL = 40;
export const REPLAY_DRAFT_PRIORITY = [
  'repair', 'hull-plating', 'twin', 'stat-atk', 'pods', 'band-lens', 'flak', 'seeker', 'rail', 'arc',
  'stat-aspd', 'stat-def', 'capacitor', 'stat-hp', 'magnet-core', 'salvage-beacon', 'stat-spd',
] as const;

export const WEAPON_PROJECTILE_LIMITS = {
  twin: 40,
  pods: 24,
  seeker: 24,
  rail: 0,
  flak: 40,
  ion: 0,
  drones: 16,
  phoenix: 0,
  'bomb-bay': 0,
  arc: 0,
} as const;
