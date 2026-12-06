import type { Ace, Effect, Enemy, Flare, Ground, KillCredit, Point, Position, RearBomb, RearGlimpse, Shot,
  StageState } from './stage-types.ts';
import { ACE } from './data/ace.ts';
import { HANGAR } from './data/meta.ts';
import { phaseAt } from './data/phases.ts';
import { aceAreaContact, aceVentPosition, openWingCounter, VENT_RADIUS } from './wing-combat.ts';
import { wingCue } from './hostile-events.ts';
import { reportDamage } from './combat-feedback.ts';
import { aegisBlocks } from './data/roster.ts';
import { scaleClimb, scaleTravel } from './data/speed.ts';
import { BOOST_SPEED } from './flight.ts';
import { adjacentBand, bandAltitude, BANDS, canCueAltitude, contactBand, playerBand, SKIM, SKIM_BAND, skimAltitude, type FlightBand } from './bands.ts';
import { CLOSE_EVOLUTIONS } from './data/close-evolutions.ts';
import { FLAK_RADIUS, HOSTILE_BOLT_LIFE, HOSTILE_GRAZE_RADIUS, HOSTILE_HIT_RADIUS, HOSTILE_IFRAME_TICKS, hostileShape,
  MINE_RADIUS, SURVIVOR_BOLT_SPEED_SCALE, type HostileSourceKind } from './data/hostile-fire.ts';
import { ROLLS, ROLL_PARRY_XP } from './data/roll.ts';
import { HOSTILE_SHOT_LIMIT, PLAYER_PROJECTILES, PLAYER_SHOT_LIMIT, REAR_ORDNANCE,
  SURVIVOR_BOLT_DAMAGE, SURVIVOR_COLLISION_DAMAGE, SURVIVOR_GRIT, SURVIVOR_PHASE_TEMPO, WEAPON_PROJECTILE_LIMITS } from './data/run-balance.ts';
import { SURVIVOR_ENEMY_STATS, survivorPhaseDamage } from './enemy-kinds.ts';
import { TWIN_VOLLEYS, WEAPONS, type WeaponId } from './data/items.ts';
import { interceptSeconds, playerFlightVelocity, targetFlightVelocity, type TargetMotion } from './hostile-aim.ts';
import { emitWeaponFire, type CombatEvents } from './hostile-events.ts';
import { advanceEchoDeadlines, buffTuning, criticalDamage, familyBonus, hitWindow, targetCaptureAngleScale, weaponCooldown, weaponDamage } from './loadout.ts';
import { nearestBand } from './maneuvers.ts';
import { runStats } from './progression.ts';
import { advanceRangedShot } from './ranged-weapons.ts';
import { rollBoltImmune, rollParryActive } from './roll.ts';
import { distance3d, distanceSquared3d, dot3d, normalize3d, playerSpatialPoint, segmentSphereIntersection3d, spheresOverlap3d, subtract3d } from './spatial.ts';

import { TICKS_PER_SECOND } from './simulation-time.ts';

export { TICKS_PER_SECOND };
export const STEP = 1 / TICKS_PER_SECOND;
export { BANDS } from './bands.ts';
export const HIT_WINDOW = 8;
export const MIN_ALTITUDE = skimAltitude();
export const MAX_ALTITUDE = 230;
export const SORTIE_BOSS_HIT_RADIUS = scaleTravel(14);
export const VERTICAL_SPEED = scaleClimb(40);
export const WIPE_DURATION = 0.15;
export const BOLT_SPEED = PLAYER_PROJECTILES.boltSpeed;
export const SHOT_LIMIT = 192;
export const MINE_LIMIT = 16;
export { BODY_RADIUS, FLAK_RADIUS, HOSTILE_HIT_RADIUS, MINE_RADIUS } from './data/hostile-fire.ts';
export const FLAK_LIFE = 0.65;
export const BOMB_BLAST_RADIUS = scaleTravel(23);
export const FLARE_LIFE_TICKS = 120;
export const FLARE_GRAVITY = scaleClimb(14);
export const REAR_GLIMPSE_TICKS = 84;
const REAR_IMPACT_TICKS = 45;
const FLARE_HIT_RADIUS = 4.5;
const FLARE_BURN_TICKS = 88;
const FLARE_BURN_INTERVAL = 27;
const FLARE_CONFIRM_TICKS = 72;
const BOMB_HOLD_TICKS = 27;
const BOMB_FALL_SPEED = scaleClimb(24);
const LOCK_TICKS = 21;
const HIT_RADIUS = 6;
export const TWIN_CONE = Math.PI / 6;
const TWIN_MUZZLE = 6;
const LEGACY_TWIN_RANGE = scaleTravel(175);
const LEGACY_POD_RANGE = scaleTravel(62);
// The Ace duel keeps its long head-on lock; the swarm bubble uses the compressed twin range.
export const ACE_LOCK_RANGE = scaleTravel(175);
const TWIN_LIFE = { survivors: 0.3, legacy: 0.68 } as const;
const twinRangeFor = (state: StageState): number => state.run ? WEAPONS.twin.tuning.range : LEGACY_TWIN_RANGE;
// Survivors bolts expire just past the compressed range, but still reach a farther aimed target such as the Ace.
const twinLife = (state: StageState, targetDistance: number): number => !state.run ? TWIN_LIFE.legacy
  : clamp((targetDistance + HIT_RADIUS) / BOLT_SPEED, TWIN_LIFE.survivors, TWIN_LIFE.legacy);
const REVERSAL_WINDOW = 120;
const REVERSAL_CADENCE = 4;
const REVERSAL_SPEED = PLAYER_PROJECTILES.reversalSpeed;
const REVERSAL_HITS = 3;
const REVERSAL_STREAK_TICKS = 21;
const REVERSAL_SPREAD = [0, -0.055, 0.055, -0.11, 0.11];
const REVERSAL_MUZZLES = [0, -2.2, 2.2, -4.4, 4.4];
const REVERSAL_CONFIRM = 60;
const STRAFE_CADENCE = 33;
const STRAFE_SPEED = PLAYER_PROJECTILES.strafeSpeed;
const STRAFE_CONE = 38 * Math.PI / 180;
const LEGACY_STRAFE_MIN_RANGE = scaleTravel(28);
const LEGACY_STRAFE_RANGE = scaleTravel(135);
const strafeMinRangeFor = (state: StageState): number => state.run ? PLAYER_PROJECTILES.strafeMinRange : LEGACY_STRAFE_MIN_RANGE;
const strafeRangeFor = (state: StageState): number => state.run ? PLAYER_PROJECTILES.strafeRange : LEGACY_STRAFE_RANGE;
const STRAFE_BAND_WINDOW = 12;
const grazedShots = new WeakSet<Shot>();

export const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));
export const angleTo = (yaw: number, dx: number, dz: number): number => {
  const difference = Math.atan2(dx, dz) - yaw;
  return Math.atan2(Math.sin(difference), Math.cos(difference));
};
export const inBand = (first: number, second: number, window = HIT_WINDOW): boolean =>
  Math.abs(first - second) <= window;

const isGroundAa = (unit: { kind?: string } | null | undefined): boolean => unit?.kind === 'turret';

function aimAngle(player: StageState['player'], target: Position): number {
  const direction = normalize3d(subtract3d(target, playerSpatialPoint(player)));
  const forward = { x: Math.sin(player.yaw) * Math.cos(player.pitch), z: Math.cos(player.yaw) * Math.cos(player.pitch),
    alt: Math.sin(player.pitch) };
  return Math.acos(clamp(dot3d(forward, direction), -1, 1));
}

export function hostileCanHit(altitude: number, state: Pick<StageState, 'player' | 'invulnerability' | 'hull' | 'roll' | 'run'>): boolean {
  return state.hull > 0 && state.invulnerability <= 0 && !rollBoltImmune(state.roll)
    && (!!state.run || inBand(altitude, state.player.altitude));
}

export function hurtPlayer(state: StageState, source?: Position, events?: CombatEvents,
  rawDamage = state.run ? 12 : 2, shot?: Shot): void {
  if (state.invulnerability > 0 || !state.hull) return;
  const p = state.player;
  const damageScale = state.hull <= state.maxHull * SURVIVOR_GRIT.hullRatio ? SURVIVOR_GRIT.damageScale : 1;
  const hit = state.run ? Math.max(1, Math.round((rawDamage - runStats(state.run).def) * damageScale)) : rawDamage;
  const damage = Math.min(state.hull, hit);
  state.hull -= damage;
  state.invulnerability = HOSTILE_IFRAME_TICKS * STEP;
  if (!state.hull && state.run) {
    if (state.hangar.ejector && !state.ejectorUsed) {
      state.ejectorUsed = true;
      state.hull = Math.ceil(state.maxHull * HANGAR.ejector.perLevel);
    } else if (state.tick >= (state.lastStandReadyAt ?? 0)) {
      state.hull = 1;
      state.lastStandReadyAt = state.tick + SURVIVOR_GRIT.cooldownSeconds * TICKS_PER_SECOND;
      state.invulnerability = SURVIVOR_GRIT.invulnerabilitySeconds;
    }
  }
  state.hitsTaken++;
  state.lastHitTick = state.tick;
  state.effects.push({ kind: 'hit', x: p.x, z: p.z, alt: p.altitude, life: 0.36 });
  events?.hit?.(damage, source?.x ?? p.x, source?.z ?? p.z, source?.alt ?? p.altitude, shot);
}

export function hurtEnemy(state: StageState, enemy: Enemy, damage: number, credit?: KillCredit, source?: Point, contact: Position = enemy): void {
  if (!enemy.hp || enemy.entry) return;
  if (source && aegisBlocks(enemy, source.x, source.z)) {
    if (state.run) {
      enemy.shieldFlashUntil = state.tick + 12;
      wingCue(state, 'shield', enemy, contact);
    } else state.effects.push({ kind: 'hit', x: contact.x, z: contact.z, alt: contact.alt, life: 0.16 });
    return;
  }
  if (state.player.skim && enemy.kind === 'turret') damage *= SKIM.groundDamageScale;
  if (state.tick < (enemy.counterUntil ?? 0)) damage = Math.round(damage * 1.5);
  wingCue(state, 'hit', enemy, contact);
  const dealt = criticalDamage(state, damage);
  enemy.hp = Math.max(0, enemy.hp - dealt);
  reportDamage(state, enemy.id, dealt, dealt > damage, contact, credit?.weapon);
  enemy.hitUntil = state.tick + 8;
  enemy.shotDown = enemy.hp === 0;
  if (state.run && enemy.shotDown && credit) enemy.killCredit = credit;
  state.effects.push({ kind: 'hit', x: contact.x, z: contact.z, alt: contact.alt, life: 0.16 });
}

type RearWeapon = Extract<KillCredit['weapon'], 'pods' | 'phoenix' | 'bomb-bay'>;

export function rearWeaponCredit(state: StageState, enemy: Enemy, weapon: RearWeapon): KillCredit {
  const { x, z, yaw } = state.player, dx = enemy.x - x, dz = enemy.z - z;
  const aft = dx * Math.sin(yaw) + dz * Math.cos(yaw) < 0;
  const pursuing = enemy.kind === 'hound' || enemy.kind === 'harrier' || dx * enemy.vx + dz * enemy.vz < 0;
  return aft && pursuing ? { weapon, rear: true } : { weapon };
}

function friendlyShotCredit(state: StageState, enemy: Enemy, shot: Shot): KillCredit {
  if (shot.kind === 'pods') return rearWeaponCredit(state, enemy, 'pods');
  const weapon = 'weapon' in shot ? shot.weapon : 'twin';
  return shot.lockId === enemy.id ? { weapon, locked: true } : { weapon };
}

// --- S7e lane ---
export function activeAce(state: Pick<StageState, 'boss'>): Ace | null {
  return state.boss?.hp ? state.boss : null;
}

export function aceVulnerable(ace: Ace): boolean {
  return ace.hp > 0 && !ace.entry && (!ace.roll || ace.roll.elapsed >= ROLLS.barrel.iframeTicks);
}

export function hurtAce(state: StageState, ace: Ace, damage: number, weapon?: WeaponId, contact: Position = ace): void {
  if (!aceVulnerable(ace)) return;
  if (state.run && state.tick < (ace.counterUntil ?? 0) && distance3d(contact, aceVentPosition(ace)) <= VENT_RADIUS + 0.001) {
    damage = Math.round(damage * 2.4);
    ace.ventHits = (ace.ventHits ?? 0) + 1;
  }
  wingCue(state, 'hit', ace, contact);
  const dealt = criticalDamage(state, damage);
  ace.hp = Math.max(0, ace.hp - dealt);
  reportDamage(state, ace.id, dealt, dealt > damage, contact, weapon);
  ace.hits++;
  ace.hitUntil = state.tick + 8;
  state.effects.push({ kind: 'hit', x: contact.x, z: contact.z, alt: contact.alt, life: 0.16 });
}

export function projectileRoom(state: StageState, kind: WeaponId | 'hostile'): number {
  if (!state.run) return Math.max(0, SHOT_LIMIT - state.shots.length);
  let hostile = 0, weapon = 0;
  for (const shot of state.shots) {
    if (shot.kind === 'hostile') hostile++;
    else if (('weapon' in shot ? shot.weapon : shot.kind === 'strafe' ? 'twin' : shot.kind) === kind) weapon++;
  }
  return kind === 'hostile' ? Math.max(0, HOSTILE_SHOT_LIMIT - hostile) :
    Math.max(0, Math.min(PLAYER_SHOT_LIMIT - (state.shots.length - hostile), WEAPON_PROJECTILE_LIMITS[kind] - weapon));
}

export function fireHostile(state: StageState, source: Position & { kind?: HostileSourceKind; survivorShotDamage?: number; id?: number },
  speed: number, spread = 0, events?: CombatEvents, aim?: Position): void {
  if (!projectileRoom(state, 'hostile')) return;
  const p = state.player;
  // Spotters already commit their aim when they start the warning. Skimmers keep their low firing plane.
  const predictive = !!state.run && source.kind !== 'spotter';
  const aimedIn3d = predictive && source.kind !== 'skimmer';
  const tempo = state.run ? SURVIVOR_PHASE_TEMPO[phaseAt(state.tick / TICKS_PER_SECOND).id].boltSpeed : 1;
  const boltSpeed = predictive ? speed * SURVIVOR_BOLT_SPEED_SCALE * tempo : speed;
  let dx = (aim?.x ?? p.x) - source.x, dz = (aim?.z ?? p.z) - source.z;
  let dy = aimedIn3d ? (aim?.alt ?? p.altitude) - source.alt : 0;
  if (!aim && (predictive || source.kind === 'hound' || source.kind === 'harrier')) {
    const velocity = playerFlightVelocity(state);
    const vy = aimedIn3d ? velocity.alt : 0;
    const lead = interceptSeconds(dx, dz, dy, velocity.x, velocity.z, boltSpeed, vy);
    if (lead <= HOSTILE_BOLT_LIFE) {
      dx += velocity.x * lead;
      dz += velocity.z * lead;
      dy += vy * lead;
    }
  }
  const yaw = Math.atan2(dx, dz) + spread;
  const planar = Math.hypot(dx, dz);
  const speedPerMeter = dy ? boltSpeed / Math.hypot(planar, dy) : 0;
  const horizontalSpeed = dy ? planar * speedPerMeter : boltSpeed;
  const rawDamage = state.run ? source.survivorShotDamage
    ?? Math.min(SURVIVOR_BOLT_DAMAGE, survivorPhaseDamage(SURVIVOR_ENEMY_STATS[source.kind ?? 'patrol'].shot, state.tick)) : 2;
  const shot: Shot = {
    x: source.x, z: source.z, alt: source.alt, kind: 'hostile', ...(state.run && source.id !== undefined ? { sourceId: source.id } : {}),
    vx: Math.sin(yaw) * horizontalSpeed, vz: Math.cos(yaw) * horizontalSpeed, ...(dy ? { vy: dy * speedPerMeter } : {}),
    damage: rawDamage, life: HOSTILE_BOLT_LIFE, volley: 0, nearMiss: false, lockId: null,
  };
  state.shots.push(shot);
  events?.muzzle?.(shot, hostileShape(source.kind), source.x, source.z, source.alt);
}

// --- S7e lane ---
export function aceProjectileSpeed(kind: 'gun' | 'missile', survivor: boolean): number {
  return BOOST_SPEED * ACE[kind].speedScale * (survivor ? ACE.survivors.projectileSpeedScale : 1);
}

export function fireAceSalvo(state: StageState, ace: Ace, kind: 'gun' | 'missile', target: Position,
  pattern: readonly number[], events?: CombatEvents): void {
  const guided = kind === 'missile';
  const speed = aceProjectileSpeed(kind, !!state.run);
  const dx = target.x - ace.x, dz = target.z - ace.z;
  const yaw = Math.atan2(dx, dz);
  const pitch = state.run ? Math.atan2(target.alt - ace.alt, Math.hypot(dx, dz)) : 0;
  const spread = state.run && !guided ? ACE.survivors.gunSpread : pattern.map(offset => [offset, 0]);
  let room = projectileRoom(state, 'hostile');
  for (const [yawOffset, pitchOffset] of spread) {
    if (room-- <= 0) break;
    const shotYaw = yaw + yawOffset;
    const shotPitch = pitch + pitchOffset;
    const horizontalSpeed = speed * Math.cos(shotPitch);
    const shot: Shot = {
      kind: 'hostile', x: ace.x, z: ace.z, alt: ace.alt,
      vx: Math.sin(shotYaw) * horizontalSpeed, vz: Math.cos(shotYaw) * horizontalSpeed,
      ...(shotPitch ? { vy: Math.sin(shotPitch) * speed } : {}),
      damage: state.run ? ACE.survivors.shotDamage : 2,
      life: guided ? ACE.missile.life : HOSTILE_BOLT_LIFE, volley: 0, nearMiss: false, lockId: null,
      ...(state.run ? { sourceId: ace.id } : {}),
      hostileKind: guided ? 'ace-missile' : 'ace-gun',
    };
    state.shots.push(shot);
    events?.muzzle?.(shot, guided ? 'diamond' : 'needle', ace.x, ace.z, ace.alt);
  }
}

function steerAceMissile(state: StageState, shot: Shot, player: Position): Flare | undefined {
  let decoy: Flare | undefined;
  if (state.run) {
    let nearest: number = REAR_ORDNANCE.flare.decoyRange ** 2;
    for (const flare of state.flares) {
      if (state.tick - flare.born >= (flare.lifeTicks ?? FLARE_LIFE_TICKS)) continue;
      const distance = distanceSquared3d(shot, flare);
      if (distance >= nearest) continue;
      decoy = flare;
      nearest = distance;
    }
  }
  const target = decoy ?? player;
  const yaw = Math.atan2(shot.vx, shot.vz);
  let horizontalSpeed = Math.hypot(shot.vx, shot.vz);
  const turn = (state.run ? ACE.survivors.missileTurnRate : ACE.missile.turnRate) * STEP;
  let dx = target.x - shot.x, dz = target.z - shot.z;
  if (state.run) {
    // Pursuit of the current position would turn a correctly led missile behind a steady pilot.
    const velocity = decoy ? { x: decoy.vx, z: decoy.vz, alt: decoy.vy } : playerFlightVelocity(state);
    const verticalSpeed = shot.vy ?? 0;
    const speed = Math.hypot(horizontalSpeed, verticalSpeed);
    let dy = target.alt - shot.alt;
    const travel = interceptSeconds(dx, dz, dy, velocity.x, velocity.z, speed, velocity.alt);
    if (travel <= shot.life) {
      dx += velocity.x * travel;
      dz += velocity.z * travel;
      dy += velocity.alt * travel;
    }
    const pitch = Math.atan2(verticalSpeed, horizontalSpeed);
    const targetPitch = Math.atan2(dy, Math.hypot(dx, dz));
    const pitchTurn = ACE.survivors.missilePitchTurnRate * STEP;
    const steeringPitch = pitch + clamp(targetPitch - pitch, -pitchTurn, pitchTurn);
    horizontalSpeed = speed * Math.cos(steeringPitch);
    shot.vy = speed * Math.sin(steeringPitch);
  }
  const steering = yaw + clamp(angleTo(yaw, dx, dz), -turn, turn);
  shot.vx = Math.sin(steering) * horizontalSpeed;
  shot.vz = Math.cos(steering) * horizontalSpeed;
  return decoy;
}

type Aim = Position & TargetMotion & { id: number };

function friendlyInterceptTime(origin: Position, target: Aim, velocity: Point, projectileSpeed: number): number {
  const dx = target.x - origin.x, dy = target.alt - origin.alt, dz = target.z - origin.z;
  const { x: vx, z: vz } = velocity;
  const a = vx * vx + vz * vz - projectileSpeed * projectileSpeed;
  const b = 2 * (dx * vx + dz * vz);
  const c = dx * dx + dy * dy + dz * dz;
  const discriminant = b * b - 4 * a * c;
  if (Math.abs(a) < 1e-9 || discriminant < 0) return Math.sqrt(c) / projectileSpeed;
  const root = Math.sqrt(discriminant);
  const times = [(-b - root) / (2 * a), (-b + root) / (2 * a)].filter(time => time > 0);
  return times.length ? Math.min(...times) : Math.sqrt(c) / projectileSpeed;
}

function fireFriendly(
  state: StageState, kind: 'twin' | 'pods', offsets: readonly number[], target: Aim | null, lockId: number | null,
): void {
  const p = state.player;
  const forwardX = Math.sin(p.yaw), forwardZ = Math.cos(p.yaw);
  const velocity = target ? targetFlightVelocity(state, target) : { x: 0, z: 0 };
  const horizontalDistance = target ? Math.hypot(target.x - p.x, target.z - p.z) : 0;
  const verticalDistance = target && (state.run || isGroundAa(target)) ? target.alt - p.altitude : 0;
  const distance = state.run && target ? Math.hypot(horizontalDistance, verticalDistance) : horizontalDistance;
  const lead = distance / BOLT_SPEED;
  const volley = ++state.nextVolley;
  const level = state.run?.weaponLevels[kind] ?? 1;
  const damage = weaponDamage(state, kind, state.run ? WEAPONS[kind].tuning.damage
    : kind === 'twin' ? state.twinDamage : state.podDamage);
  const pierce = (lockId === null ? WEAPONS[kind].tuning.pierce[level - 1] : 0)
    + (familyBonus(state, kind)?.pierce ?? 0);
  const aurora = kind === 'twin' && !!state.run?.evolutions.twin;
  const fan = kind === 'twin' ? WEAPONS.twin.tuning.fanDegrees[level - 1] * Math.PI / 180 : 0;
  const tracerScale = kind === 'twin' ? WEAPONS.twin.tuning.tracerScale[level - 1] : 1;
  const maxOffset = Math.max(...offsets.map(Math.abs));
  const podLife = kind === 'pods' && state.run
    ? Math.max(0.27, (WEAPONS.pods.tuning.range[level - 1] + HIT_RADIUS) / BOLT_SPEED) : 0.27;
  let room = projectileRoom(state, kind);
  for (let i = 0; i < offsets.length; i++) {
    if (room-- <= 0) break;
    const side = offsets[i];
    const fanned = fan > 0 && (i === 0 || i === offsets.length - 1);
    const muzzle = kind === 'twin' ? TWIN_MUZZLE : 0;
    const x = p.x + forwardX * muzzle + forwardZ * side;
    const z = p.z + forwardZ * muzzle - forwardX * side;
    const aimOrigin = { x: fanned ? p.x + forwardX * muzzle : x, z: fanned ? p.z + forwardZ * muzzle : z,
      alt: p.altitude };
    const intercept = state.run && target ? friendlyInterceptTime(aimOrigin, target, velocity, BOLT_SPEED) : lead;
    const aimX = target ? target.x + velocity.x * intercept - aimOrigin.x : 0;
    const aimZ = target ? target.z + velocity.z * intercept - aimOrigin.z : 0;
    const aimDistance = state.run && target ? Math.hypot(aimX, verticalDistance, aimZ) : distance;
    const vy = target && (state.run || isGroundAa(target)) && intercept > 0 ? verticalDistance / intercept : 0;
    const horizontalSpeed = state.run && target && aimDistance > 0
      ? BOLT_SPEED * Math.hypot(aimX, aimZ) / aimDistance : BOLT_SPEED;
    const aim = target
      ? Math.atan2(aimX, aimZ)
      : p.yaw;
    const wingSpread = fanned ? side / maxOffset * fan : 0;
    const yaw = aim + wingSpread + (aurora && (fanned || !fan) ? side * CLOSE_EVOLUTIONS.aurora.fan : 0);
    state.shots.push({
      x, z, alt: p.altitude, kind, vx: Math.sin(yaw) * horizontalSpeed, vz: Math.cos(yaw) * horizontalSpeed,
      damage,
      life: kind === 'twin' ? twinLife(state, target ? aimDistance : 0) : podLife, volley, nearMiss: false, lockId,
      ...(vy ? { vy } : {}),
      ...(tracerScale !== 1 ? { tracerScale } : {}),
      ...(pierce ? { pierce: { remaining: pierce + 1, hits: [] } } : {}),
      ...(aurora ? { aurora: true } : {}),
    });
  }
}

function podOffsets(count: number, center: number): number[] {
  return Array.from({ length: count }, (_, i) => center + (i - (count - 1) / 2) * 3.5);
}

type RankedTarget = { enemy: Enemy; range: number };

function fireOverdrive(state: StageState, pass: NonNullable<StageState['reversal']>, targets: RankedTarget[]): void {
  const room = projectileRoom(state, 'twin');
  if (!targets.length || !room) return;
  const p = state.player;
  const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  const volley = ++state.nextVolley;
  const aurora = !!state.run?.evolutions.twin;
  const damage = weaponDamage(state, 'twin', state.run ? WEAPONS.twin.tuning.damage : state.twinDamage);
  const pierce = familyBonus(state, 'twin')?.pierce ?? 0;
  targets.sort((a, b) => a.range - b.range);
  for (let i = 0; i < Math.min(room, REVERSAL_SPREAD.length); i++) {
    const { enemy, range } = targets[i % targets.length];
    const side = REVERSAL_MUZZLES[i];
    const x = p.x + fx * TWIN_MUZZLE + fz * side;
    const z = p.z + fz * TWIN_MUZZLE - fx * side;
    const lead = range / REVERSAL_SPEED;
    const targetX = enemy.x + enemy.vx * lead, targetZ = enemy.z + enemy.vz * lead;
    const dx = targetX - x, dz = targetZ - z;
    const dy = state.run ? enemy.alt - p.altitude : 0;
    const distance = Math.hypot(dx, dz, dy);
    const horizontalSpeed = state.run && distance > 0 ? REVERSAL_SPEED * Math.hypot(dx, dz) / distance : REVERSAL_SPEED;
    const vy = state.run && lead > 0 ? dy / lead : 0;
    const aim = Math.atan2(dx, dz);
    const yaw = aim + (i < targets.length ? 0 : REVERSAL_SPREAD[i]);
    state.shots.push({
      x, z, alt: p.altitude, kind: 'twin',
      vx: Math.sin(yaw) * horizontalSpeed, vz: Math.cos(yaw) * horizontalSpeed,
      damage, life: 0.44, volley, nearMiss: false, lockId: null,
      ...(vy ? { vy } : {}),
      reversal: { remaining: REVERSAL_HITS + pierce, hits: [] }, reversalTick: pass.startTick,
      ...(aurora ? { aurora: true } : {}),
    });
  }
  pass.nextShotAt = state.tick + weaponCooldown(state, 'twin', REVERSAL_CADENCE);
}

export function openReversal(state: StageState, pursuers: readonly number[]): void {
  state.reversal = {
    startTick: state.tick, until: state.tick + REVERSAL_WINDOW + (buffTuning(state, 'overdrive-coil')?.bonusTicks ?? 0),
    pursuers: [...pursuers],
    kills: 0, killTicks: [], streak: 0, nextShotAt: state.tick, shownUntil: state.tick,
  };
  advanceEchoDeadlines(state);
}

// --- S7d lane ---
function strafeBandMatches(enemy: Enemy | Ace, band: FlightBand, altitude: number, window: number): boolean {
  if (isGroundAa(enemy)) return inBand(enemy.alt, altitude, window);
  return (band === SKIM_BAND) === (contactBand(enemy) === SKIM_BAND) && inBand(enemy.alt, altitude, window);
}

function fireStrafe(state: StageState, target: Enemy, targetBand: FlightBand, aurora: boolean): void {
  const p = state.player;
  const x = p.x + Math.sin(p.yaw) * TWIN_MUZZLE;
  const z = p.z + Math.cos(p.yaw) * TWIN_MUZZLE;
  const dx = target.x - x, dz = target.z - z, dy = target.alt - p.altitude;
  const lead = interceptSeconds(dx, dz, dy, target.vx, target.vz, STRAFE_SPEED);
  if (lead === Infinity) return;
  const vy = dy / lead;
  if (!vy && !state.run) return;
  const window = hitWindow(state, STRAFE_BAND_WINDOW);
  const groundAa = isGroundAa(target);
  const targetAltitude = state.run || groundAa || targetBand === SKIM_BAND ? target.alt : bandAltitude(targetBand);
  const life = state.run ? Math.max(lead + 0.8, 0.3)
    : vy < 0 ? (p.altitude - targetAltitude + window) / -vy : (targetAltitude + window - p.altitude) / vy;
  if (life <= 0) return;
  const pierce = familyBonus(state, 'twin')?.pierce ?? 0;
  state.shots.push({
    x, z, alt: p.altitude, kind: 'strafe', targetBand: groundAa ? SKIM_BAND : targetBand,
    ...(state.run || groundAa || targetBand === SKIM_BAND ? { targetAltitude } : {}),
    vx: dx / lead + target.vx, vz: dz / lead + target.vz, vy,
    damage: weaponDamage(state, 'twin', state.run ? WEAPONS.twin.tuning.damage : 1), life,
    volley: ++state.nextVolley, nearMiss: false, lockId: null,
    ...(pierce ? { pierce: { remaining: pierce + 1, hits: [] } } : {}),
    ...(aurora ? { aurora: true } : {}),
  });
  state.strafeAt = state.tick + weaponCooldown(state, 'twin', aurora ? CLOSE_EVOLUTIONS.aurora.adjacentCadence : STRAFE_CADENCE);
}

export function acquireAndFire(state: StageState, events?: CombatEvents): void {
  const p = state.player;
  const twinLevel = state.run?.weaponLevels.twin;
  const podLevel = state.run?.weaponLevels.pods;
  const hasTwin = !state.run || !!twinLevel;
  const aurora = !!state.run?.evolutions.twin;
  const hasPods = !state.run || (!!podLevel && !state.run.evolutions.pods);
  const weaponWindow = hitWindow(state);
  const ace = activeAce(state);
  const aceRange = ace ? state.run ? distance3d(ace, { x: p.x, z: p.z, alt: p.altitude })
    : Math.hypot(ace.x - p.x, ace.z - p.z) : Infinity;
  const aceAngle = ace ? state.run ? aimAngle(p, ace) : Math.abs(angleTo(p.yaw, ace.x - p.x, ace.z - p.z)) : Infinity;
  const lockTicks = Math.round(LOCK_TICKS * (buffTuning(state, 'fire-control')?.lockScale ?? 1));
  const captureCone = TWIN_CONE * targetCaptureAngleScale(state);
  const forwardRange = twinRangeFor(state);
  const aceVisible = ace !== null && !ace.entry && aceRange <= (state.run ? ACE_LOCK_RANGE : forwardRange) && aceAngle <= captureCone;
  const aceAligned = aceVisible && (state.run || inBand(p.altitude, ace.alt, weaponWindow));
  if (aceAligned && aceAngle <= Math.PI / 15) {
    const previous = state.lock?.id === ace.id ? state.lock.progress : 0;
    const ticks = Math.min(lockTicks, Math.round(previous * lockTicks) + 1);
    state.lock = { id: ace.id, progress: ticks / lockTicks, ready: ticks === lockTicks };
  } else {
    state.lock = null;
  }

  const locked = !!state.lock?.ready;
  const ventOpen = ace !== null && state.tick < (ace.counterUntil ?? 0);
  let twin: Aim | null = aceAligned ? ace : null;
  if (aceAligned && ventOpen) twin = { ...ace, ...aceVentPosition(ace) };
  let counterFocused = !!(ventOpen && aceAligned);
  let wrong: Aim | null = aceVisible && !aceAligned && canCueAltitude(p, ace.alt) ? ace : null;
  let twinRange: number = twin ? aceRange : forwardRange, wrongRange: number = wrong ? aceRange : forwardRange;
  let left: Enemy | null = null, right: Enemy | null = null, rear: Enemy | null = null;
  let leftRange = state.run ? WEAPONS.pods.tuning.range[podLevel ? podLevel - 1 : 0] : LEGACY_POD_RANGE;
  let rightRange = leftRange, rearRange = leftRange;
  const reversal = state.reversal;
  const overdrive = reversal && state.tick < reversal.until ? reversal : null;
  const reversalReady = overdrive && state.tick >= overdrive.nextShotAt;
  const overdriveTargets: RankedTarget[] = [];
  const eligibleBand = playerBand(p);
  const strafeReady = hasTwin && state.tick >= state.strafeAt;
  const lowerBand = !strafeReady ? null : state.run ? playerBand(p) : p.skim ? SKIM_BAND
    : aurora || inBand(p.altitude, bandAltitude(eligibleBand)) ? adjacentBand(eligibleBand, -1) : null;
  const upperBand = strafeReady && aurora && !state.run ? adjacentBand(eligibleBand, 1) : null;
  const lowerTargets: RankedTarget[] = [], upperTargets: RankedTarget[] = [];
  const strafeWindow = hitWindow(state, STRAFE_BAND_WINDOW);
  for (const enemy of state.enemies) {
    if (!enemy.hp) continue;
    const dx = enemy.x - p.x, dz = enemy.z - p.z;
    const bearing = angleTo(p.yaw, dx, dz);
    const range = state.run ? distance3d(enemy, { x: p.x, z: p.z, alt: p.altitude }) : Math.hypot(dx, dz);
    const sameBand = state.run || inBand(p.altitude, enemy.alt, weaponWindow);
    const angle = state.run ? aimAngle(p, enemy) : Math.abs(bearing);
    const horizontalAngle = Math.abs(bearing);
    const groundAa = isGroundAa(enemy);
    const twinIsGround = isGroundAa(twin);
    if (angle <= captureCone) {
      const counter = state.tick < (enemy.counterUntil ?? 0);
      if (sameBand && !locked && (!counterFocused || counter)
        && range <= (twinIsGround || counter && !counterFocused ? forwardRange : twinRange)) {
        counterFocused = counter;
        twin = enemy;
        twinRange = range;
      } else if (groundAa && !locked && !counterFocused && hasTwin && range <= forwardRange && range <= twinRange && (!twin || twinIsGround)) {
        twin = enemy;
        twinRange = range;
      } else if (!state.run && !sameBand && range < wrongRange && canCueAltitude(p, enemy.alt)
        && !(groundAa && range <= forwardRange)) {
        wrong = enemy;
        wrongRange = range;
      }
      if (hasTwin && sameBand && reversalReady && range <= forwardRange) overdriveTargets.push({ enemy, range });
    } else if (hasPods && sameBand && horizontalAngle >= Math.PI * 0.2) {
      if (bearing < 0 && range < leftRange) {
        left = enemy;
        leftRange = range;
      } else if (bearing > 0 && range < rightRange) {
        right = enemy;
        rightRange = range;
      }
      if (podLevel && WEAPONS.pods.tuning.rear[podLevel - 1] && horizontalAngle >= Math.PI * 0.65 && range < rearRange) {
        rear = enemy;
        rearRange = range;
      }
    }
    if (range < strafeMinRangeFor(state) || range > strafeRangeFor(state) || angle > STRAFE_CONE * targetCaptureAngleScale(state)) continue;
    if (state.run && strafeReady) lowerTargets.push({ enemy, range });
    else if (groundAa && strafeReady) lowerTargets.push({ enemy, range });
    else if (lowerBand !== null && strafeBandMatches(enemy, lowerBand, lowerBand === SKIM_BAND ? enemy.alt : BANDS[lowerBand], strafeWindow)
      && !p.skim) lowerTargets.push({ enemy, range });
    if (upperBand !== null && strafeBandMatches(enemy, upperBand, bandAltitude(upperBand), strafeWindow)) upperTargets.push({ enemy, range });
  }

  if (!twin && wrong) {
    if (state.wrongLayer?.id !== wrong.id) state.wrongLayer = { id: wrong.id, since: state.tick };
    state.altitudeHint = state.tick - state.wrongLayer.since >= 14 ? { delta: wrong.alt - p.altitude } : null;
  } else {
    state.wrongLayer = null;
    state.altitudeHint = null;
  }

  const beforeTwin = state.shots.length;
  const primary = hasTwin && state.tick >= state.twinAt && (!overdrive || locked) ? twin : null;
  if (primary) {
    const barrels = twinLevel ? WEAPONS.twin.tuning.barrels[twinLevel - 1] : state.twinRank === 3 ? 4 : 2;
    fireFriendly(state, 'twin', TWIN_VOLLEYS[barrels], primary, locked && ace ? ace.id : null);
    const cadence = twinLevel ? WEAPONS.twin.tuning.cooldownTicks : state.twinRank === 1 ? 21 : 13;
    state.twinAt = state.tick + weaponCooldown(state, 'twin', cadence);
  }
  if (overdrive && reversalReady) fireOverdrive(state, overdrive, overdriveTargets);
  const beforePods = state.shots.length;
  if (state.tick >= state.podsAt && (left || right || rear)) {
    const flank = WEAPONS.pods.tuning.flank[Math.max(1, podLevel ?? 1) - 1];
    if (left) fireFriendly(state, 'pods', podOffsets(flank, -6), left, null);
    if (right) fireFriendly(state, 'pods', podOffsets(flank, 6), right, null);
    if (rear && podLevel) fireFriendly(state, 'pods', podOffsets(WEAPONS.pods.tuning.rear[podLevel - 1], 0), rear, null);
    const cadence = podLevel ? WEAPONS.pods.tuning.cooldownTicks : state.podRank === 1 ? 43 : 25;
    state.podsAt = state.tick + weaponCooldown(state, 'pods', cadence);
  }
  const beforeStrafe = state.shots.length;
  // A regular forward volley and a strafe serve separate contacts until the weapon evolves.
  const strafes = state.run && !aurora && twin && !isGroundAa(twin)
    ? lowerTargets.filter(({ enemy }) => enemy.id !== twin.id) : lowerTargets;
  fireStrafes(state, strafes, lowerBand ?? (strafes.length ? SKIM_BAND : null), aurora);
  fireStrafes(state, upperTargets, upperBand, aurora);
  if (beforePods > beforeTwin || state.shots.length > beforeStrafe) emitWeaponFire(state, events, 'twin');
  if (beforeStrafe > beforePods) emitWeaponFire(state, events, 'pods');
}

function fireStrafes(state: StageState, targets: RankedTarget[], band: FlightBand | null, aurora: boolean): void {
  if (band === null || !targets.length) return;
  targets.sort((a, b) => Number(isGroundAa(b.enemy)) - Number(isGroundAa(a.enemy)) || a.range - b.range);
  const room = projectileRoom(state, 'twin');
  for (let i = 0; i < Math.min(2, targets.length, room); i++) fireStrafe(state, targets[i].enemy, band, aurora);
}

function showRearLaunch(state: StageState, kind: RearGlimpse['kind']): void {
  const glimpse = state.rearGlimpse;
  const until = Math.max(glimpse?.until ?? 0, state.tick + REAR_GLIMPSE_TICKS);
  if (glimpse?.kind === kind) glimpse.until = until;
  else state.rearGlimpse = { kind, since: glimpse?.since ?? state.tick, until };
}

function showRearImpact(state: StageState, kind: RearGlimpse['kind'], { x, z, alt }: Position): void {
  state.rearGlimpse = {
    kind, target: { x, z, alt }, since: state.rearGlimpse?.since ?? state.tick,
    until: Math.max(state.rearGlimpse?.until ?? 0, state.tick + REAR_IMPACT_TICKS),
  };
}

function nearBomb(bomb: RearBomb, target: Position, radius: number): boolean {
  return Math.hypot(target.x - bomb.x, target.z - bomb.z) <= radius;
}

function blast(state: StageState, bomb: RearBomb): void {
  const familyScale = bomb.weapon ? familyBonus(state, bomb.weapon)?.radiusScale ?? 1 : 1;
  const radius = (bomb.radius ?? BOMB_BLAST_RADIUS) * (buffTuning(state, 'ordnance-rack')?.radiusScale ?? 1) * familyScale;
  const damage = bomb.damage ?? (state.run ? weaponDamage(state, 'bomb-bay', WEAPONS['bomb-bay'].tuning.damage) : 4);
  const tuning = REAR_ORDNANCE.bomb;
  const clearRadius = Math.max(tuning.clearRadius, radius * (state.run ? tuning.clearScale : 1));
  const stagger = state.run ? bomb.shockwave ? tuning.shockwave : tuning.stagger : null;
  const window = hitWindow(state);
  const belowLaunchBand = (target: Position): boolean => target.alt <= (bomb.ceiling ?? Infinity);
  const inside = (target: Position, reach = radius): boolean => state.run
    ? distanceSquared3d(target, bomb) <= reach * reach
    : belowLaunchBand(target) && nearBomb(bomb, target, reach) && inBand(target.alt, bomb.alt, window);
  state.effects.push({ kind: 'bomb-blast', x: bomb.x, z: bomb.z, alt: bomb.alt, life: 0.8, radius,
    ...(stagger ? { clearRadius, staggerTicks: stagger.ticks } : {}) });
  showRearImpact(state, 'bomb', bomb);
  state.shots = state.shots.filter(shot => shot.kind !== 'hostile' || !inside(shot, clearRadius));
  state.enemyMines = state.enemyMines.filter(mine => !inside(mine, clearRadius));
  for (const enemy of state.enemies) {
    if (enemy.hp && !enemy.entry && inside(enemy)) {
      hurtEnemy(state, enemy, damage, rearWeaponCredit(state, enemy, 'bomb-bay'));
      if (stagger && enemy.hp && !enemy.sortieBoss) {
        const yaw = Math.atan2(enemy.x - bomb.x, enemy.z - bomb.z);
        enemy.bombStagger = { x: Math.sin(yaw) * stagger.speed, z: Math.cos(yaw) * stagger.speed,
          until: Math.max(enemy.bombStagger?.until ?? 0, state.tick + stagger.ticks) };
      }
    }
  }
  const ace = activeAce(state);
  if (ace && inside(ace)) {
    hurtAce(state, ace, damage, bomb.weapon ?? 'bomb-bay', aceAreaContact(state, ace, inside));
  }
}

function launchFlares(state: StageState, vx: number, vz: number, fan: readonly number[], phoenixLevel: number): void {
  const p = state.player;
  const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  // Keep boosted flares close enough to catch a tail while still inheriting launch momentum.
  const { aftOffset, kick: minimumKick, fanSpacing, lateralSpeed } = REAR_ORDNANCE.flare;
  const kick = Math.max(minimumKick, (vx * fx + vz * fz) * 0.89);
  const vy = clamp(state.climbRate * 0.2 - scaleClimb(7), -scaleClimb(12), -scaleClimb(6));
  const tuning = WEAPONS.phoenix.tuning;
  const bonus = tuning.lifeBonusTicks[phoenixLevel - 1];
  const firebird = state.run?.evolutions.phoenix;
  const evolution = CLOSE_EVOLUTIONS.phoenix;
  const ordnance = {
    weapon: 'phoenix' as const,
    lifeTicks: firebird ? evolution.lifeTicks : FLARE_LIFE_TICKS + bonus,
    burnTicks: Math.round((FLARE_BURN_TICKS + bonus) * (firebird ? evolution.burnScale : 1)),
    damage: weaponDamage(state, 'phoenix', tuning.damage),
    spread: tuning.burnRadius[phoenixLevel - 1] * (familyBonus(state, 'phoenix')?.radiusScale ?? 1) || undefined,
    ...(firebird ? { phoenix: true as const, sourceBand: playerBand(p) } : {}),
  };
  for (const side of fan) {
    state.flares.push({
      x: p.x - fx * aftOffset + fz * side * fanSpacing, z: p.z - fz * aftOffset - fx * side * fanSpacing, alt: p.altitude - 1,
      vx: vx - fx * kick + fz * side * lateralSpeed,
      vz: vz - fz * kick - fx * side * lateralSpeed,
      vy, born: state.tick, ...ordnance,
    });
  }
}

function phoenixDamage(state: StageState): number {
  return state.run ? weaponDamage(state, 'phoenix', WEAPONS.phoenix.tuning.damage) : 1;
}

function setBurn(state: StageState, target: Enemy | Ace, interval: number, flare: Flare, credit?: KillCredit): void {
  if (!target.hp) return;
  if (state.tick >= (target.burnUntil ?? 0)) target.burnNextAt = state.tick + interval;
  const bonus = buffTuning(state, 'flare-bay')?.burnBonusTicks ?? 0;
  const until = state.tick + (flare.burnTicks ?? FLARE_BURN_TICKS) + bonus;
  target.burnUntil = Math.max(target.burnUntil ?? 0, until);
  const damage = flare.damage ?? phoenixDamage(state);
  if (state.run && credit && 'shotDown' in target && damage >= (target.burnDamage ?? 0)) target.burnCredit = credit;
  if (state.run || flare.damage !== undefined) target.burnDamage = Math.max(target.burnDamage ?? 1, damage);
}

function ignite(state: StageState, target: Enemy | Ace, interval: number, flare: Flare, credit?: KillCredit): void {
  setBurn(state, target, interval, flare, credit);
  if (flare.spread) {
    state.weaponFx.push({ kind: 'flare-spread', from: { x: target.x, z: target.z, alt: target.alt },
      radius: flare.spread, until: state.tick + 24 });
    const window = hitWindow(state);
    for (const enemy of state.enemies) {
      if (!enemy.hp || enemy.entry || enemy.id === target.id) continue;
      const within = state.run ? distanceSquared3d(target, enemy) <= flare.spread ** 2
        : inBand(target.alt, enemy.alt, window) && Math.hypot(enemy.x - target.x, enemy.z - target.z) <= flare.spread;
      if (within) {
        setBurn(state, enemy, FLARE_BURN_INTERVAL, flare, rearWeaponCredit(state, enemy, 'phoenix'));
      }
    }
  }
  // Keep the camera on the first impact while the rest of the volley arrives.
  const prior = state.rearGlimpse;
  const recent = (state.flareHit?.until ?? 0) > state.tick + FLARE_CONFIRM_TICKS - 12;
  showRearImpact(state, 'flare', prior?.kind === 'flare' && prior.target && recent ? prior.target : target);
  state.flareHit = { until: state.tick + FLARE_CONFIRM_TICKS };
}

function burnTick(target: Enemy | Ace, tick: number, interval: number): boolean {
  if (!target.hp || target.burnNextAt === undefined || target.burnUntil === undefined) return false;
  if (tick >= target.burnUntil) {
    delete target.burnUntil;
    delete target.burnNextAt;
    delete target.burnDamage;
    if ('shotDown' in target) delete target.burnCredit;
    return false;
  }
  if (tick < target.burnNextAt) return false;
  target.burnNextAt += interval;
  return true;
}

function steerFirebird(state: StageState, flare: Flare, ace: Ace | null): boolean {
  const tuning = CLOSE_EVOLUTIONS.phoenix;
  const sourceBand = flare.sourceBand ?? nearestBand(flare.alt);
  const lowerBand = adjacentBand(sourceBand, -1);
  let aim: Enemy | Ace | null = null;
  let best: number = tuning.range ** 2;
  const targetDistance = (candidate: Enemy | Ace): number => {
    if (!candidate.hp) return Infinity;
    if (state.run) return distanceSquared3d(candidate, flare);
    const band = contactBand(candidate);
    return band === sourceBand || band === lowerBand
      ? (candidate.x - flare.x) ** 2 + (candidate.z - flare.z) ** 2 : Infinity;
  };
  if (ace && targetDistance(ace) < best) {
    aim = ace;
    best = targetDistance(ace);
  }
  for (const enemy of state.enemies) {
    if (enemy.entry) continue;
    const distance = targetDistance(enemy);
    if (distance < best) {
      best = distance;
      aim = enemy;
    }
  }
  if (!aim) return false;
  const lead = Math.min(0.65, Math.sqrt(best) / tuning.speed);
  const velocity = targetFlightVelocity(state, aim);
  const dx = aim.x + velocity.x * lead - flare.x, dz = aim.z + velocity.z * lead - flare.z;
  const heading = Math.atan2(flare.vx, flare.vz);
  const yaw = heading + clamp(angleTo(heading, dx, dz), -tuning.turnRate * STEP, tuning.turnRate * STEP);
  flare.vx = Math.sin(yaw) * tuning.speed;
  flare.vz = Math.cos(yaw) * tuning.speed;
  flare.vy = clamp((aim.alt - flare.alt) * 6, -tuning.verticalSpeed, tuning.verticalSpeed);
  return true;
}

export function advanceFlares(state: StageState, ground: Ground): void {
  if (state.flareHit && state.tick >= state.flareHit.until) state.flareHit = null;
  // Burns already active on a returning craft keep aging during fly-in.
  for (const enemy of state.enemies) {
    if (burnTick(enemy, state.tick, FLARE_BURN_INTERVAL) && !enemy.entry) {
      hurtEnemy(state, enemy, enemy.burnDamage ?? phoenixDamage(state), enemy.burnCredit);
    }
  }
  const ace = activeAce(state);
  if (ace && burnTick(ace, state.tick, ACE.burnInterval)) hurtAce(state, ace, ace.burnDamage ?? phoenixDamage(state), 'phoenix');

  let alive = 0;
  const window = hitWindow(state);
  for (const flare of state.flares) {
    const age = state.tick - flare.born;
    if (age >= (flare.lifeTicks ?? FLARE_LIFE_TICKS)) continue;
    if (state.run && !flare.phoenix && age >= REAR_ORDNANCE.flare.settleTicks) {
      flare.vx = flare.vz = flare.vy = 0;
      flare.settled = true;
    } else if (!flare.phoenix || !steerFirebird(state, flare, ace && !ace.entry ? ace : null)) {
      flare.vy -= FLARE_GRAVITY * STEP;
    }
    const dx = flare.vx * STEP, dz = flare.vz * STEP, dy = flare.vy * STEP;
    const terrain = groundImpact(flare, dx, dz, ground, dy);

    let hit: Enemy | null = null;
    let first = terrain;
    for (const enemy of state.enemies) {
      if (!enemy.hp || enemy.entry) continue;
      const time = altitudeImpactTime(state, flare, dx, dz, dy, enemy, FLARE_HIT_RADIUS, window);
      if (time < first) {
        first = time;
        hit = enemy;
      }
    }
    if (ace && aceVulnerable(ace) && altitudeImpactTime(state, flare, dx, dz, dy, ace, ACE.hitRadius, window) < first) {
      if (!state.run) hurtAce(state, ace, flare.damage ?? phoenixDamage(state), flare.weapon ?? 'phoenix');
      ignite(state, ace, ACE.burnInterval, flare);
    } else if (hit) {
      const credit = rearWeaponCredit(state, hit, 'phoenix');
      if (!state.run) hurtEnemy(state, hit, flare.damage ?? phoenixDamage(state), credit);
      ignite(state, hit, FLARE_BURN_INTERVAL, flare, credit);
    } else if (terrain === Infinity) {
      flare.x += dx;
      flare.z += dz;
      flare.alt += dy;
      state.flares[alive++] = flare;
    }
  }
  state.flares.length = alive;
}

export function advanceEnemyHazards(state: StageState, ground: Ground, events?: CombatEvents): void {
  const p = state.player;
  let alive = 0;
  for (const mine of state.enemyMines) {
    mine.alt = Math.max(state.run ? ground(mine.x, mine.z) + 1 : BANDS[0], mine.alt - scaleClimb(14) * STEP);
    if (state.tick - mine.born >= 6 * TICKS_PER_SECOND || mine.alt <= ground(mine.x, mine.z)) continue;
    const playerPoint = playerSpatialPoint(p);
    const contact = state.run ? spheresOverlap3d(playerPoint, 0, mine, MINE_RADIUS)
      : inBand(mine.alt, p.altitude) && Math.hypot(mine.x - p.x, mine.z - p.z) <= MINE_RADIUS;
    if (contact) {
      hurtPlayer(state, mine, events, state.run
        ? Math.min(SURVIVOR_COLLISION_DAMAGE, survivorPhaseDamage(SURVIVOR_ENEMY_STATS.bomber.contact, state.tick)) : 2);
      state.effects.push({ kind: 'burst', x: mine.x, z: mine.z, alt: mine.alt, life: 0.52 });
    } else state.enemyMines[alive++] = mine;
  }
  state.enemyMines.length = alive;
  for (const puff of state.effects) {
    if (puff.kind !== 'flak') continue;
    const contact = state.run ? spheresOverlap3d(playerSpatialPoint(p), 0, puff, FLAK_RADIUS)
      : inBand(puff.alt, p.altitude) && Math.hypot(puff.x - p.x, puff.z - p.z) <= FLAK_RADIUS;
    if (contact) hurtPlayer(state, puff, events, state.run
      ? Math.min(SURVIVOR_BOLT_DAMAGE, survivorPhaseDamage(SURVIVOR_ENEMY_STATS.turret.shot, state.tick)) : 2);
  }
}

export function advanceRearBombs(state: StageState, ground: Ground): void {
  if (!state.rearBombs.length) return;
  state.rearBombs = state.rearBombs.filter(bomb => {
    const age = state.tick - bomb.born;
    const drift = Math.max(0, 1 - age / BOMB_HOLD_TICKS) * STEP;
    bomb.x += bomb.vx * drift;
    bomb.z += bomb.vz * drift;
    const impactHeight = ground(bomb.x, bomb.z) + 1;
    if (age > BOMB_HOLD_TICKS) bomb.alt = Math.max(impactHeight, bomb.alt - BOMB_FALL_SPEED * STEP);
    const ace = activeAce(state);
    const close = (target: Position): boolean => state.run
      ? distanceSquared3d(target, bomb) <= REAR_ORDNANCE.bomb.proximity ** 2
      : target.alt <= (bomb.ceiling ?? Infinity) && inBand(target.alt, bomb.alt, hitWindow(state))
        && nearBomb(bomb, target, REAR_ORDNANCE.bomb.proximity);
    if (bomb.alt > impactHeight && !state.enemies.some(enemy => enemy.hp && !enemy.entry && close(enemy))
      && !(ace && aceVulnerable(ace) && close(ace))) return true;
    blast(state, bomb);
    return false;
  });
}

export function advanceAutoOrdnance(state: StageState, reversed: boolean, events?: CombatEvents): void {
  const run = state.run;
  if (!run) return;
  const phoenix = run.weaponLevels.phoenix ?? 0;
  if (phoenix && (reversed || state.tick >= (state.weaponFireAt.phoenix ?? 0))) {
    const tuning = WEAPONS.phoenix.tuning;
    const count = run.evolutions.phoenix ? 1 : tuning.count[phoenix - 1];
    const fan = Array.from({ length: count }, (_, i) => i - (count - 1) / 2);
    launchFlares(state, state.player.vx ?? 0, state.player.vz ?? 0, fan, phoenix);
    showRearLaunch(state, 'flare');
    state.weaponFireAt.phoenix = state.tick + weaponCooldown(state, 'phoenix', tuning.cooldownTicks);
    emitWeaponFire(state, events, 'phoenix');
  }
  const bay = run.weaponLevels['bomb-bay'] ?? 0;
  if (!bay) return;
  if (state.tick < (state.weaponFireAt['bomb-bay'] ?? 0)) return;
  const carpet = !!run.evolutions['bomb-bay'];
  const tuning = WEAPONS['bomb-bay'].tuning;
  const { count, spacing, damageScale } = CLOSE_EVOLUTIONS.carpet;
  if (carpet && state.rearBombs.filter(bomb => bomb.weapon === 'bomb-bay').length > count) return;
  const { x, z, altitude: alt, yaw } = state.player;
  const bombs = carpet ? count : 1;
  const dx = carpet ? Math.sin(yaw) * spacing : 0, dz = carpet ? Math.cos(yaw) * spacing : 0;
  const damage = weaponDamage(state, 'bomb-bay', tuning.damage) * (carpet ? damageScale : 1);
  for (let i = 0; i < bombs; i++) {
    state.rearBombs.push({ x: x - dx * i, z: z - dz * i, alt, vx: 0, vz: 0, born: state.tick, weapon: 'bomb-bay',
      radius: tuning.radius[bay - 1], damage, ...(carpet ? { carpet: true } : {}),
      ...(bay >= tuning.shockwaveAt ? { shockwave: true } : {}) });
  }
  state.metrics.bombsDropped += bombs;
  showRearLaunch(state, 'bomb');
  state.weaponFireAt['bomb-bay'] = state.tick + weaponCooldown(state, 'bomb-bay', tuning.cooldownTicks);
  emitWeaponFire(state, events, 'bomb-bay');
}

// Sweep the thin per-tick segment so fast bolts cannot skip a contact.
export function impactTime(origin: Point, dx: number, dz: number, target: Point, radius: number, from = 0, to = 1): number {
  const reach = radius + 1e-7;
  const startX = origin.x + dx * from, endX = origin.x + dx * to;
  const startZ = origin.z + dz * from, endZ = origin.z + dz * to;
  if (target.x < Math.min(startX, endX) - reach || target.x > Math.max(startX, endX) + reach
    || target.z < Math.min(startZ, endZ) - reach || target.z > Math.max(startZ, endZ) + reach) return Infinity;
  const x = origin.x - target.x + dx * from, z = origin.z - target.z + dz * from;
  const c = x * x + z * z - radius * radius;
  if (c <= 0) return from;
  const a = dx * dx + dz * dz;
  const b = x * dx + z * dz;
  if (!a || b >= 0) return Infinity;
  const squaredApproach = b * b;
  const discriminant = squaredApproach - a * c;
  // A terrain-clipped beam can round slightly below zero when tangent to a target.
  if (discriminant < -4 * Number.EPSILON * squaredApproach) return Infinity;
  const time = (-b - Math.sqrt(Math.max(0, discriminant))) / a;
  return time <= to - from ? from + time : Infinity;
}

export function impactTime3d(origin: Position, dx: number, dz: number, dy: number, target: Position, radius: number): number {
  return segmentSphereIntersection3d(origin, { x: origin.x + dx, z: origin.z + dz, alt: origin.alt + dy }, target, radius) ?? Infinity;
}

function altitudeImpactTime(state: StageState, origin: Position, dx: number, dz: number, dy: number, target: Position,
  radius: number, window = HIT_WINDOW): number {
  if (state.run) return impactTime3d(origin, dx, dz, dy, target, radius);
  const height = origin.alt - target.alt;
  if (!dy) return Math.abs(height) <= window ? impactTime(origin, dx, dz, target, radius) : Infinity;
  const elevation = dy < 0 ? height : -height;
  const from = Math.max(0, (elevation - window) / Math.abs(dy));
  const to = Math.min(1, (elevation + window) / Math.abs(dy));
  // Use only the part of the segment that passes through the contact's altitude window.
  return from <= to ? impactTime(origin, dx, dz, target, radius, from, to) : Infinity;
}

function enemyImpactTime(state: StageState, origin: Position, dx: number, dz: number, dy: number, target: Enemy, window: number): number {
  if (target.sortieBoss) {
    return impactTime3d(origin, dx, dz, dy, target, SORTIE_BOSS_HIT_RADIUS);
  }
  const radius = state.run && target.kind === 'aegis' && aegisBlocks(target, origin.x, origin.z) ? 9 : HIT_RADIUS;
  return altitudeImpactTime(state, origin, dx, dz, dy, target, radius, window);
}

function impactPoint(shot: Position, dx: number, dz: number, dy: number, fraction: number): Position {
  return { x: shot.x + dx * fraction, z: shot.z + dz * fraction, alt: shot.alt + dy * fraction };
}

function aceImpactTime(state: StageState, shot: Position, dx: number, dz: number, dy: number, ace: Ace, window: number): number {
  const hull = altitudeImpactTime(state, shot, dx, dz, dy, ace, ACE.hitRadius, window);
  if (state.tick >= (ace.counterUntil ?? 0)) return hull;
  return Math.min(hull, impactTime3d(shot, dx, dz, dy, aceVentPosition(ace), VENT_RADIUS));
}

export function groundImpact(origin: Position, dx: number, dz: number, ground: Ground, dy = 0): number {
  if (ground(origin.x, origin.z) >= origin.alt) return 0;
  let first = ground(origin.x + dx / 2, origin.z + dz / 2) >= origin.alt + dy / 2 ? 0.5 : 1;
  if (first === 1 && ground(origin.x + dx, origin.z + dz) < origin.alt + dy) return Infinity;
  let last = first - 0.5;
  for (let i = 0; i < 5; i++) {
    const middle = (last + first) / 2;
    if (ground(origin.x + dx * middle, origin.z + dz * middle) >= origin.alt + dy * middle) first = middle;
    else last = middle;
  }
  return first;
}

function advanceStrafe(state: StageState, shot: Extract<Shot, { kind: 'strafe' }>, ground: Ground): void {
  const targetAltitude = shot.targetAltitude ?? bandAltitude(shot.targetBand);
  const bandWindow = hitWindow(state, STRAFE_BAND_WINDOW);
  const boundary = targetAltitude + Math.sign(shot.vy) * bandWindow;
  const travel = state.run ? STEP : shot.vy ? Math.min(STEP, (boundary - shot.alt) / shot.vy) : 0;
  if (travel <= 0) {
    shot.life = 0;
    return;
  }
  const dx = shot.vx * travel, dz = shot.vz * travel, dy = shot.vy * travel;
  const obstacle = groundImpact(shot, dx, dz, ground, dy);
  const window = hitWindow(state);
  if (shot.pierce) {
    advancePiercingShot(state, shot, shot.pierce, dx, dz, obstacle, window, dy, bandWindow);
  } else {
    let first = obstacle;
    let hit: Enemy | null = null;
    const ace = activeAce(state);
    for (const enemy of state.enemies) {
      if (!enemy.hp || enemy.entry || (!enemy.sortieBoss && !state.run
        && !strafeBandMatches(enemy, shot.targetBand, targetAltitude, bandWindow))) continue;
      const time = enemyImpactTime(state, shot, dx, dz, dy, enemy, window);
      if (time < first) {
        first = time;
        hit = enemy;
      }
    }
    const bossTime = ace && aceVulnerable(ace) && (state.run || strafeBandMatches(ace, shot.targetBand, targetAltitude, bandWindow))
      ? aceImpactTime(state, shot, dx, dz, dy, ace, window) : Infinity;
    if (ace && bossTime < first) {
      hurtAce(state, ace, shot.damage, 'twin', impactPoint(shot, dx, dz, dy, bossTime));
      shot.life = 0;
    } else if (hit) {
      hurtEnemy(state, hit, shot.damage, { weapon: 'twin' }, shot, impactPoint(shot, dx, dz, dy, first));
      shot.life = 0;
    }
  }
  shot.x += dx;
  shot.z += dz;
  shot.alt += dy;
  const crossed = !state.run && (shot.vy < 0 ? shot.alt <= boundary : shot.alt >= boundary);
  shot.life = shot.life <= 0 || obstacle < Infinity || crossed || (!state.run && travel < STEP) ? 0 : shot.life - STEP;
}

function advancePiercingShot(
  state: StageState, shot: Shot, bolt: NonNullable<Shot['reversal']>, dx: number, dz: number, terrain: number, window: number,
  dy = 0, strafeWindow = STRAFE_BAND_WINDOW,
): boolean {
  const pass = state.reversal?.startTick === shot.reversalTick ? state.reversal : null;
  const ace = activeAce(state);
  const altitude = shot.kind === 'strafe' ? shot.targetAltitude ?? bandAltitude(shot.targetBand) : shot.alt;
  const bandWindow = shot.kind === 'strafe' ? strafeWindow : window;
  const aceInBand = ace && (state.run || (shot.kind === 'strafe'
    ? strafeBandMatches(ace, shot.targetBand, altitude, bandWindow) : dy || inBand(altitude, ace.alt, bandWindow)));
  let hit = false;
  while (bolt.remaining > 0) {
    let target: Enemy | null = null, first = terrain;
    for (const enemy of state.enemies) {
      if (!enemy.hp || enemy.entry || bolt.hits.includes(enemy.id)) continue;
      if (shot.kind === 'strafe') {
        if (!enemy.sortieBoss && !state.run && !strafeBandMatches(enemy, shot.targetBand, altitude, bandWindow)) continue;
      } else if (!enemy.sortieBoss && !state.run && !dy
        && !inBand(altitude, enemy.alt, isGroundAa(enemy) ? hitWindow(state, STRAFE_BAND_WINDOW) : bandWindow)) {
        continue;
      }
      const time = enemyImpactTime(state, shot, dx, dz, dy, enemy,
        isGroundAa(enemy) ? hitWindow(state, STRAFE_BAND_WINDOW) : window);
      if (time < first) {
        target = enemy;
        first = time;
      }
    }
    const bossTime = ace && aceInBand && aceVulnerable(ace) && !bolt.hits.includes(ace.id)
      ? aceImpactTime(state, shot, dx, dz, dy, ace, window) : Infinity;
    if (ace && bossTime < first) {
      bolt.hits.push(ace.id);
      bolt.remaining--;
      hurtAce(state, ace, shot.damage, 'weapon' in shot ? shot.weapon : 'twin', impactPoint(shot, dx, dz, dy, bossTime));
      hit = true;
      continue;
    }
    if (!target) break;
    hit = true;
    bolt.hits.push(target.id);
    if (state.run && aegisBlocks(target, shot.x, shot.z)) bolt.remaining = 0;
    else bolt.remaining--;
    hurtEnemy(state, target, shot.damage * (pass?.pursuers.includes(target.id) ? 2 : 1), friendlyShotCredit(state, target, shot), shot, impactPoint(shot, dx, dz, dy, first));
    if (target.shotDown && pass) {
      target.reversalKill = true;
      pass.kills++;
      const previous = pass.killTicks.filter(tick => state.tick - tick <= REVERSAL_STREAK_TICKS);
      pass.killTicks = [...previous, state.tick];
      const count = pass.killTicks.length;
      if (count === 3) pass.burstAt = state.tick;
      const visible = state.tick < pass.shownUntil ? pass.streak : 0;
      pass.streak = Math.max(visible, count);
      pass.shownUntil = state.tick + REVERSAL_CONFIRM;
    }
  }
  if (!bolt.remaining) shot.life = 0;
  return hit;
}

function aegisInterceptTime(state: StageState, shot: Position, dx: number, dz: number, dy: number, player: Position, window: number): number {
  if (!state.run && !inBand(shot.alt, player.alt, window)) return Infinity;
  const { radius, halfWidth } = CLOSE_EVOLUTIONS.aegis;
  const inner = radius - halfWidth;
  if (state.run) {
    const outer = radius + halfWidth;
    const startDistance = Math.hypot(shot.x - player.x, shot.z - player.z);
    const end = { x: shot.x + dx, z: shot.z + dz, alt: shot.alt + dy };
    const outerEntry = impactTime(shot, dx, dz, player, outer);
    if (!Number.isFinite(outerEntry)) return Infinity;
    const outerExit = 1 - impactTime(end, -dx, -dz, player, outer);
    if (startDistance < inner && Math.hypot(end.x - player.x, end.z - player.z) < inner) return Infinity;
    const innerExit = startDistance < inner ? 1 - impactTime(end, -dx, -dz, player, inner) : outerEntry;
    let verticalStart = 0, verticalEnd = 1;
    if (!dy) {
      if (Math.abs(shot.alt - player.alt) > halfWidth) return Infinity;
    } else {
      const a = (player.alt - halfWidth - shot.alt) / dy, b = (player.alt + halfWidth - shot.alt) / dy;
      verticalStart = Math.max(0, Math.min(a, b));
      verticalEnd = Math.min(1, Math.max(a, b));
    }
    const entry = Math.max(innerExit, verticalStart);
    return verticalStart <= verticalEnd && entry <= Math.min(outerExit, verticalEnd) ? entry : Infinity;
  }
  const distance = Math.hypot(shot.x - player.x, shot.z - player.z);
  if (distance >= inner) return impactTime(shot, dx, dz, player, radius + halfWidth);
  // A shot launched inside the halo still has to cross the rim to be absorbed.
  const end = { x: shot.x + dx, z: shot.z + dz, alt: shot.alt + dy };
  const endDistance = state.run ? Math.sqrt(distanceSquared3d(end, player)) : Math.hypot(end.x - player.x, end.z - player.z);
  if (endDistance < inner) return Infinity;
  const back = state.run ? impactTime3d(end, -dx, -dz, -dy, player, inner) : impactTime(end, -dx, -dz, player, inner);
  return back < Infinity ? 1 - back : Infinity;
}

function reportGraze(state: StageState, shot: Shot, player: Position, dx: number, dy: number, dz: number,
  terrain: number, graze?: CombatEvents['graze']): boolean {
  if (grazedShots.has(shot) || shot.counterClaimed) return false;
  const vertical = shot.alt - player.alt;
  const travelY = state.run ? dy : 0;
  const rangeSq = dx * dx + dz * dz + travelY * travelY;
  if (!rangeSq) return false;
  const x = shot.x - player.x, z = shot.z - player.z;
  const closest = Math.max(0, -(x * dx + z * dz + vertical * travelY) / rangeSq);
  // Wait for the closest point rather than firing when a head-on bullet enters the outer radius.
  const verticalAtClosest = state.run ? vertical + travelY * closest : 0;
  if (closest > 1 || closest >= terrain
    || (x + dx * closest) ** 2 + (z + dz * closest) ** 2 + verticalAtClosest ** 2 > HOSTILE_GRAZE_RADIUS ** 2) return false;
  grazedShots.add(shot);
  graze?.(shot, shot.x + dx * closest, shot.z + dz * closest, state.run ? shot.alt + dy * closest : shot.alt);
  return true;
}

export function advanceShots(state: StageState, ground: Ground, events?: CombatEvents): void {
  const p = state.player;
  const player = { x: p.x, z: p.z, alt: p.altitude };
  const reversal = state.reversal;
  const resolved = new Set<number>();
  const misses = new Map<number, Effect>();
  const weaponWindow = hitWindow(state);
  const aegis = !!state.run?.evolutions.pods;
  const parryActive = rollParryActive(state.roll);
  const count = state.shots.length;
  for (let i = 0; i < count; i++) {
    const shot = state.shots[i];
    if (shot.kind === 'strafe') {
      advanceStrafe(state, shot, ground);
      continue;
    }
    if (shot.kind === 'seeker' || shot.kind === 'flak-shell' || shot.kind === 'flak-shard') {
      advanceRangedShot(state, shot, ground);
      continue;
    }
    let decoy: Flare | undefined;
    if (shot.kind === 'hostile' && shot.hostileKind === 'ace-missile') {
      decoy = steerAceMissile(state, shot, player);
      if (decoy) shot.decoyed = true;
      else if (shot.decoyed) delete shot.decoyed;
    }
    const dx = shot.vx * STEP, dz = shot.vz * STEP;
    const dy = (shot.vy ?? 0) * STEP;
    const terrain = groundImpact(shot, dx, dz, ground, dy);
    if (shot.kind === 'hostile') {
      const decoyHit = decoy ? impactTime3d(shot, dx, dz, dy, decoy, FLARE_HIT_RADIUS) : Infinity;
      const blocked = Math.min(terrain, decoyHit);
      const parry = parryActive && state.hull > 0 && (state.run || inBand(shot.alt, player.alt));
      const dangerous = !parry && hostileCanHit(shot.alt, state);
      const playerHit = parry || dangerous ? state.run ? impactTime3d(shot, dx, dz, dy, player, HOSTILE_HIT_RADIUS)
        : impactTime(shot, dx, dz, player, HOSTILE_HIT_RADIUS) : Infinity;
      const interception = aegis ? aegisInterceptTime(state, shot, dx, dz, dy, player, weaponWindow) : Infinity;
      const first = Math.min(blocked, playerHit);
      let stopped = blocked;
      let flareContact = false;
      if (interception < first) {
        state.effects.push({ kind: 'hit', x: shot.x + dx * interception, z: shot.z + dz * interception, alt: shot.alt, life: 0.16 });
        shot.life = 0;
        stopped = interception;
        emitWeaponFire(state, events, 'pods');
      } else {
        let droneHit = first;
        for (const drone of state.orbitDrones) {
          if (state.run || inBand(shot.alt, drone.alt, weaponWindow)) {
            const hit = state.run ? impactTime3d(shot, dx, dz, dy, drone, WEAPONS.drones.tuning.hitRadius)
              : impactTime(shot, dx, dz, drone, WEAPONS.drones.tuning.hitRadius);
            droneHit = Math.min(droneHit, hit);
          }
        }
        if (droneHit < first) {
          shot.life = 0;
          stopped = droneHit;
          emitWeaponFire(state, events, 'drones');
        } else if (playerHit < blocked) {
          if (parry) {
            const x = shot.x + dx * playerHit, z = shot.z + dz * playerHit;
            // Keep the nearby reward at the front of the salvage pool so it is collected even at the pickup cap.
            const pickup = { id: ++state.nextId, x, z, alt: shot.alt, xp: ROLL_PARRY_XP, born: state.tick };
            state.pickups.unshift(pickup);
            events?.pickupDropped?.({ pickupId: pickup.id, kind: 'salvage', position: { x, z, alt: shot.alt },
              tick: state.tick, sourceEventId: shot.volley });
            events?.parry?.(shot, x, z, shot.alt);
            if (shot.sourceId !== undefined) {
              const source = state.boss?.id === shot.sourceId ? state.boss : state.enemies.find(e => e.id === shot.sourceId);
              if (source) openWingCounter(state, source, source.kind === 'ace' ? 165 : 100, events);
            }
          } else {
            // Use a point back along the trajectory even when the previous pose is already inside the hit radius.
            const travel = 12;
            const source = events?.hit ? {
              x: shot.x - dx * travel, z: shot.z - dz * travel, alt: state.run ? shot.alt - dy * travel : shot.alt,
            } : undefined;
            hurtPlayer(state, source, events, state.run ? shot.damage : 2, shot);
          }
          shot.life = 0;
          stopped = playerHit;
        } else if (decoyHit < terrain) {
          shot.life = 0;
          flareContact = true;
        } else if (dangerous && (events?.graze || shot.sourceId !== undefined)) {
          if (reportGraze(state, shot, player, dx, dy, dz, blocked, events?.graze) && shot.sourceId !== undefined) {
            shot.counterClaimed = true;
            const source = state.boss?.id === shot.sourceId ? state.boss : state.enemies.find(e => e.id === shot.sourceId);
            if (source) openWingCounter(state, source, source.kind === 'ace' ? 165 : 100, events);
          }
        }
      }
      if (events?.impact && (stopped < Infinity || shot.life <= STEP)) {
        const at = Math.min(1, stopped);
        const x = shot.x + dx * at, z = shot.z + dz * at;
        if (flareContact) events.impact(shot, x, z, shot.alt + dy * at, 'flare-decoy');
        else events.impact(shot, x, z, shot.alt);
      }
    } else if (shot.reversal || shot.pierce) {
      if (advancePiercingShot(state, shot, (shot.reversal ?? shot.pierce)!, dx, dz, terrain, weaponWindow, dy)) resolved.add(shot.volley);
    } else {
      let enemyHit: Enemy | null = null;
      let bossHit = false;
      let first = terrain;
      let miss = terrain, delta = 0;
      const contactWindow = (target: { kind?: string; alt: number }): number =>
        isGroundAa(target) ? hitWindow(state, STRAFE_BAND_WINDOW) : weaponWindow;
      for (const enemy of state.enemies) {
        if (!enemy.hp || enemy.entry) continue;
        const window = contactWindow(enemy);
        const time = enemyImpactTime(state, shot, dx, dz, dy, enemy, window);
        if (time < first) {
          first = time;
          enemyHit = enemy;
        } else if (time === Infinity) {
          const bypass = impactTime(shot, dx, dz, enemy, HIT_RADIUS);
          if (bypass < miss) {
            miss = bypass;
            delta = enemy.alt - shot.alt;
          }
        }
      }
      const ace = activeAce(state);
      if (ace && aceVulnerable(ace)) {
        const time = aceImpactTime(state, shot, dx, dz, dy, ace, contactWindow(ace));
        if (time < first) {
          bossHit = true;
          first = time;
        } else if (time === Infinity) {
          const bypass = impactTime(shot, dx, dz, ace, ACE.hitRadius);
          if (bypass < miss) {
            miss = bypass;
            delta = ace.alt - shot.alt;
          }
        }
      }
      if (bossHit && ace) {
        hurtAce(state, ace, shot.damage, 'weapon' in shot ? shot.weapon : 'twin', impactPoint(shot, dx, dz, dy, first));
        shot.life = 0;
        resolved.add(shot.volley);
      } else if (enemyHit) {
        hurtEnemy(state, enemyHit, shot.damage, friendlyShotCredit(state, enemyHit, shot), shot, impactPoint(shot, dx, dz, dy, first));
        shot.life = 0;
        resolved.add(shot.volley);
      } else if (miss < terrain && !shot.nearMiss && !misses.has(shot.volley)) {
        misses.set(shot.volley, {
          kind: 'miss', x: shot.x + dx * miss, z: shot.z + dz * miss, alt: shot.alt,
          vx: shot.vx, vz: shot.vz, delta, life: 0.55,
        });
      }
    }
    shot.x += dx;
    shot.z += dz;
    shot.alt += dy;
    shot.life = terrain < Infinity ? 0 : shot.life - STEP;
  }
  // A hit wins when both bolts in a volley cross overlapping contacts on this tick.
  for (const [volley, effect] of misses) {
    if (!resolved.has(volley)) state.effects.push(effect);
    resolved.add(volley);
  }
  state.shots = state.shots.filter(shot => {
    if (resolved.has(shot.volley)) shot.nearMiss = true;
    return shot.life > 0;
  });
  if (reversal && state.tick >= Math.max(reversal.until, reversal.shownUntil)
    && !state.shots.some(shot => shot.reversalTick === reversal.startTick)) state.reversal = null;
}
