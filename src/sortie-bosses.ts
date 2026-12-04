import { HIT_WINDOW, STEP, TICKS_PER_SECOND, TWIN_CONE, angleTo, clamp, fireHostile } from './stage-combat.ts';
import { SURVIVOR_MINIBOSSES } from './data/encounters.ts';
import { HOSTILE_BOLT_LIFE } from './data/hostile-fire.ts';
import { HEAT_TIERS } from './data/meta.ts';
import { HOSTILE_SHOT_LIMIT } from './data/run-balance.ts';
import { scaleTravel } from './data/speed.ts';
import { flightCeiling } from './maneuvers.ts';
import { survivorLevelScale } from './enemy-kinds.ts';
import { makeEnemy } from './stage-enemies.ts';
import type { CombatEvents } from './hostile-events.ts';
import { THREAT_BUDGET, type ThreatRequest } from './threat-budget.ts';
import type { Enemy, Ground, Position, SortieMiniboss, SortieMinibossCue, StageState } from './stage-types.ts';
import { add3d, distance3d, normalize3d, scale3d, type SpatialPoint, type SpatialVector } from './spatial.ts';

export type ThreatSpendRequest = ThreatRequest;
export type ThreatSpendHook = (state: StageState, request: ThreatSpendRequest) => boolean;

export type SortieBossHooks = {
  consumeMidbossCue(state: StageState): SortieMinibossCue | null;
  finishMidbossEncounter(state: StageState, result: {
    id: SortieMinibossCue['id']; endedAt: number; outcome: 'defeated' | 'escaped';
  }): void;
  trySpendThreat: ThreatSpendHook;
  dropMagnet(state: StageState, request: {
    sourceEventId: number;
    sourceKind: 'elite' | 'midboss';
    position: Position;
  }, events?: CombatEvents): void;
};

const DURATION = {
  transportCross: 6 * TICKS_PER_SECOND,
  turn: 3 * TICKS_PER_SECOND,
  commanderCharge: 3 * TICKS_PER_SECOND,
  commanderRecover: 3 * TICKS_PER_SECOND,
  line: 4 * TICKS_PER_SECOND,
  attackWarning: 34,
  attackCadence: 3 * TICKS_PER_SECOND,
};
const ESCORT_SIDES = [-1, 1, 0] as const;
function playerPoint(state: StageState): SpatialPoint {
  return { x: state.player.x, z: state.player.z, alt: state.player.altitude };
}

function playerVelocity(state: StageState): SpatialVector {
  return {
    x: state.player.vx ?? Math.sin(state.player.yaw) * state.speed,
    z: state.player.vz ?? Math.cos(state.player.yaw) * state.speed,
    alt: 0,
  };
}

function playerInArena(state: StageState): boolean {
  return Math.hypot(state.player.x - state.arena.x, state.player.z - state.arena.z) <= state.arena.radius;
}

function arenaPosition(state: StageState, point: SpatialPoint, previous?: SpatialPoint): SpatialPoint {
  if (!playerInArena(state)) return point;
  const offset = { x: point.x - state.arena.x, z: point.z - state.arena.z, alt: 0 };
  const distance = Math.hypot(offset.x, offset.z);
  const limit = Math.max(0, state.arena.radius - scaleTravel(64));
  if (distance <= limit || distance === 0) return point;
  const bounded = scale3d(normalize3d(offset), limit);
  const boundedPoint = { ...point, x: state.arena.x + bounded.x, z: state.arena.z + bounded.z };
  if (previous) {
    const correction = Math.hypot(point.x - boundedPoint.x, point.z - boundedPoint.z);
    const movement = Math.hypot(point.x - previous.x, point.z - previous.z);
    if (correction > movement + 1e-6) return point;
  }
  return boundedPoint;
}

function playerForward(state: StageState): SpatialVector {
  const velocity = playerVelocity(state);
  const speed = Math.hypot(velocity.x, velocity.z);
  return speed > 0.01 ? { x: velocity.x / speed, z: velocity.z / speed, alt: 0 }
    : { x: Math.sin(state.player.yaw), z: Math.cos(state.player.yaw), alt: 0 };
}

function escortPosition(state: StageState, actor: Enemy, side: number, ground: Ground): Position {
  const forward = { x: Math.sin(actor.yaw), z: Math.cos(actor.yaw), alt: 0 };
  const right = { x: Math.cos(actor.yaw), z: -Math.sin(actor.yaw), alt: 0 };
  const offset = add3d(scale3d(right, scaleTravel(29) * side), scale3d(forward, -scaleTravel(14)));
  const position = arenaPosition(state, add3d(actor, offset), actor);
  const terrain = ground(position.x, position.z), floor = terrain + 22;
  return { ...position, alt: clamp(actor.alt, floor, flightCeiling(terrain, true)) };
}

function createEscorts(state: StageState, boss: SortieMiniboss, actor: Enemy, ground: Ground): number[] {
  const tuning = SURVIVOR_MINIBOSSES[boss.cue.id];
  const sides = HEAT_TIERS[state.heat].carrierEscort ? ESCORT_SIDES : ESCORT_SIDES.slice(0, 2);
  const escortHp = Math.round(tuning.escortHp * survivorLevelScale(state.level, true));
  return sides.map(side => {
    const position = escortPosition(state, actor, side, ground);
    const escort = makeEnemy(state, position.x, position.z, 2, 'interceptor');
    Object.assign(escort, position, {
      hp: escortHp, maxHp: escortHp, survivorShotDamage: tuning.escortShotDamage,
      vx: actor.vx, vz: actor.vz, yaw: actor.yaw,
      shotAt: Number.MAX_SAFE_INTEGER, maneuverAt: Number.MAX_SAFE_INTEGER,
      sortieBoss: { eventId: boss.cue.id, id: boss.cue.id, startTick: boss.cue.startTick, role: 'escort' as const },
    });
    state.enemies.push(escort);
    return escort.id;
  });
}

function moveEscorts(state: StageState, boss: SortieMiniboss, actor: Enemy, ground: Ground): void {
  for (const [index, id] of boss.escortIds.entries()) {
    const escort = state.enemies.find(enemy => enemy.id === id && enemy.hp > 0);
    if (!escort) continue;
    const previous = { x: escort.x, z: escort.z };
    const target = escortPosition(state, actor, ESCORT_SIDES[index], ground);
    const dx = target.x - escort.x, dz = target.z - escort.z;
    const distance = Math.hypot(dx, dz);
    const correction = Math.min(scaleTravel(65), distance * 1.4);
    const wanted = {
      x: actor.vx + (distance > 0.001 ? dx / distance * correction : 0),
      z: actor.vz + (distance > 0.001 ? dz / distance * correction : 0),
    };
    const acceleration = scaleTravel(70) * STEP;
    escort.vx += clamp(wanted.x - escort.vx, -acceleration, acceleration);
    escort.vz += clamp(wanted.z - escort.vz, -acceleration, acceleration);
    const bounded = arenaPosition(state, {
      x: escort.x + escort.vx * STEP, z: escort.z + escort.vz * STEP, alt: escort.alt,
    }, escort);
    escort.x = bounded.x;
    escort.z = bounded.z;
    escort.vx = (escort.x - previous.x) / STEP;
    escort.vz = (escort.z - previous.z) / STEP;
    const terrain = ground(escort.x, escort.z), floor = terrain + 22;
    const ceiling = flightCeiling(terrain, true), desiredAlt = clamp(state.player.altitude, floor, ceiling);
    escort.alt = clamp(escort.alt + clamp(desiredAlt - escort.alt, -scaleTravel(40) * STEP, scaleTravel(40) * STEP),
      floor, ceiling);
    escort.yaw = Math.atan2(state.player.x - escort.x, state.player.z - escort.z);
  }
}

export function startSortieMiniboss(state: StageState, ground: Ground, hooks: SortieBossHooks): void {
  if (!state.run) return;
  const cue = hooks.consumeMidbossCue(state);
  if (!cue || cue.kind !== 'midboss') return;
  const p = state.player;
  const forward = { x: Math.sin(p.yaw), z: Math.cos(p.yaw), alt: 0 };
  const right = { x: Math.cos(p.yaw), z: -Math.sin(p.yaw), alt: 0 };
  const side: -1 | 1 = cue.id === 'armored-transport' ? -1 : 1;
  const lateral = cue.id === 'armored-transport' ? -scaleTravel(150) : scaleTravel(140);
  const ahead = cue.id === 'armored-transport' ? scaleTravel(95) : scaleTravel(120);
  const position = arenaPosition(state, add3d(playerPoint(state), add3d(scale3d(forward, ahead), scale3d(right, lateral))));
  const terrain = ground(position.x, position.z), floor = terrain + 22;
  const actor = makeEnemy(state, position.x, position.z, 2, 'bomber');
  actor.alt = clamp(p.altitude, floor, flightCeiling(terrain, true));
  const tuning = SURVIVOR_MINIBOSSES[cue.id];
  actor.hp = actor.maxHp = Math.round(tuning.hp * survivorLevelScale(state.level, true));
  actor.carrier = tuning.chest;
  actor.survivorShotDamage = tuning.shotDamage;
  actor.sortieBoss = { eventId: cue.id, id: cue.id, startTick: cue.startTick, role: 'leader' };
  actor.shotAt = Number.MAX_SAFE_INTEGER;
  actor.maneuverAt = Number.MAX_SAFE_INTEGER;
  actor.yaw = p.yaw;
  actor.vx = actor.vz = 0;
  state.enemies.push(actor);
  const runtime: SortieMiniboss = {
    cue, actorId: actor.id, phase: cue.id === 'armored-transport' ? 'cross' : 'charge',
    phaseStartedAt: state.tick, side, lineUntil: null, nextThreatAt: cue.startTick
      + (cue.id === 'armored-transport' ? DURATION.transportCross : TICKS_PER_SECOND),
    escortIds: [], endTick: null, outcome: null,
  };
  state.sortieBoss = runtime;
  runtime.escortIds = createEscorts(state, runtime, actor, ground);
}

function desiredVelocity(state: StageState, boss: SortieMiniboss, actor: Enemy): SpatialVector {
  const base = playerVelocity(state);
  const forward = playerForward(state);
  const right = { x: forward.z, z: -forward.x, alt: 0 };
  if (boss.cue.id === 'armored-transport') {
    if (boss.phase === 'cross') return add3d(base, scale3d(right, scaleTravel(42)));
    if (boss.phase === 'turn') {
      const target = arenaPosition(state, add3d(playerPoint(state), scale3d(forward, ACE_RETURN_DISTANCE)));
      const delta = { x: target.x - actor.x, z: target.z - actor.z, alt: 0 };
      const distance = Math.hypot(delta.x, delta.z);
      const speed = Math.max(scaleTravel(120), Math.hypot(base.x, base.z) + scaleTravel(16));
      return distance > 0.001 ? scale3d(normalize3d(delta), speed) : base;
    }
    return base;
  }
  if (boss.phase === 'charge') return add3d(base, scale3d(right, -boss.side * scaleTravel(120)));
  if (boss.phase === 'recover') {
    const target = arenaPosition(state, add3d(playerPoint(state), scale3d(forward, ACE_RETURN_DISTANCE)));
    const delta = { x: target.x - actor.x, z: target.z - actor.z, alt: 0 };
    const distance = Math.hypot(delta.x, delta.z);
    return distance > 0.001 ? scale3d(normalize3d(delta), scaleTravel(120)) : { x: 0, z: 0, alt: 0 };
  }
  return base;
}

const ACE_RETURN_DISTANCE = scaleTravel(75);

function moveActor(state: StageState, boss: SortieMiniboss, actor: Enemy, ground: Ground): void {
  const wanted = desiredVelocity(state, boss, actor);
  const acceleration = scaleTravel(boss.phase === 'recover'
    || (boss.cue.id === 'armored-transport' && boss.phase === 'turn') ? 180 : 45) * STEP;
  const previous = { x: actor.x, z: actor.z };
  actor.vx += clamp(wanted.x - actor.vx, -acceleration, acceleration);
  actor.vz += clamp(wanted.z - actor.vz, -acceleration, acceleration);
  const bounded = arenaPosition(state, {
    x: actor.x + actor.vx * STEP,
    z: actor.z + actor.vz * STEP,
    alt: actor.alt,
  }, actor);
  actor.x = bounded.x;
  actor.z = bounded.z;
  const groundHeight = ground(actor.x, actor.z);
  const floor = groundHeight + 22, ceiling = flightCeiling(groundHeight, true);
  const desiredAlt = clamp(state.player.altitude, floor, ceiling);
  actor.alt = clamp(actor.alt + clamp(desiredAlt - actor.alt, -scaleTravel(40) * STEP, scaleTravel(40) * STEP),
    floor, ceiling);
  const vx = actor.x - previous.x, vz = actor.z - previous.z;
  if (Math.hypot(vx, vz) > 0) actor.yaw = Math.atan2(vx, vz);
  actor.bank = clamp((actor.vx - wanted.x) / Math.max(1, scaleTravel(45)), -0.5, 0.5);
}

function enterLine(state: StageState, boss: SortieMiniboss): void {
  boss.phase = 'line';
  boss.phaseStartedAt = state.tick;
  boss.lineUntil = state.tick + DURATION.line;
}

function advancePhase(state: StageState, boss: SortieMiniboss, actor: Enemy): void {
  const elapsed = state.tick - boss.phaseStartedAt;
  if (boss.cue.id === 'armored-transport') {
    if (boss.phase === 'cross' && state.tick - boss.cue.startTick >= DURATION.transportCross) {
      boss.phase = 'turn';
      boss.phaseStartedAt = state.tick;
    } else if (boss.phase === 'turn' && elapsed >= DURATION.turn
      && distance3d(actor, playerPoint(state)) <= scaleTravel(WEAPON_RANGE)
      && Math.abs(angleTo(state.player.yaw, actor.x - state.player.x, actor.z - state.player.z)) <= TWIN_CONE
      && Math.abs(actor.alt - state.player.altitude) <= HIT_WINDOW) enterLine(state, boss);
    else if (boss.phase === 'line' && boss.lineUntil !== null && state.tick >= boss.lineUntil) {
      boss.phase = 'turn';
      boss.phaseStartedAt = state.tick;
      boss.lineUntil = null;
    }
    return;
  }
  if (boss.phase === 'charge' && elapsed >= DURATION.commanderCharge) {
    boss.phase = 'recover';
    boss.phaseStartedAt = state.tick;
  } else if (boss.phase === 'recover' && elapsed >= DURATION.commanderRecover
    && distance3d(actor, playerPoint(state)) <= WEAPON_RANGE) enterLine(state, boss);
  else if (boss.phase === 'line' && boss.lineUntil !== null && state.tick >= boss.lineUntil) {
    boss.phase = 'charge';
    boss.phaseStartedAt = state.tick;
    boss.lineUntil = null;
    boss.side = boss.side === 1 ? -1 : 1;
  }
}

const WEAPON_RANGE = 175;

function advanceSortieVolley(state: StageState, boss: SortieMiniboss, actor: Enemy, hooks: SortieBossHooks,
  events?: CombatEvents): void {
  const escorts = state.enemies.filter(enemy => enemy.hp > 0 && boss.escortIds.includes(enemy.id));
  if (actor.tell?.kind === 'gun') {
    if (state.tick < actor.tell.until) return;
    for (const source of [actor, ...escorts]) {
      delete source.tell;
      fireHostile(state, source, scaleTravel(90), 0, events);
    }
    boss.nextThreatAt = state.tick + DURATION.attackCadence;
    return;
  }
  const sources = [actor, ...escorts];
  const fireAt = state.tick + DURATION.attackWarning;
  const bearing = Math.atan2(actor.x - state.player.x, actor.z - state.player.z);
  if (state.shots.filter(shot => shot.kind === 'hostile').length + sources.length > HOSTILE_SHOT_LIMIT
    || !hooks.trySpendThreat(state, { tick: fireAt, source: boss.cue.threatSource, points: escorts.length ? 2 : 1, bearing,
      activeFromTick: state.tick, activeUntilTick: fireAt + Math.ceil(HOSTILE_BOLT_LIFE * TICKS_PER_SECOND) })) {
    boss.nextThreatAt = state.tick + THREAT_BUDGET.spacingTicks;
    return;
  }
  for (const source of sources) {
    source.tell = { kind: 'gun', started: state.tick, until: fireAt };
    events?.tell?.('gun', source.x, source.z, source.alt);
  }
}

export function advanceSortieMiniboss(state: StageState, ground: Ground, hooks: SortieBossHooks,
  events?: CombatEvents): void {
  const boss = state.sortieBoss;
  if (!boss || boss.outcome) return;
  const actor = state.enemies.find(enemy => enemy.id === boss.actorId);
  if (!actor || actor.hp <= 0 || state.tick >= boss.cue.startTick + boss.cue.maxDurationTicks) return;
  advancePhase(state, boss, actor);
  moveActor(state, boss, actor, ground);
  moveEscorts(state, boss, actor, ground);
  if (state.tick >= boss.nextThreatAt) advanceSortieVolley(state, boss, actor, hooks, events);
}

export function settleSortieMiniboss(state: StageState, actor: Enemy, hooks: SortieBossHooks,
  events?: CombatEvents): void {
  const boss = state.sortieBoss;
  if (!boss || boss.actorId !== actor.id || boss.outcome) return;
  if (actor.shotDown && actor.hp <= 0) {
    boss.outcome = 'defeated';
    boss.endTick = state.tick;
    hooks.finishMidbossEncounter(state, {
      id: boss.cue.id, endedAt: state.tick, outcome: 'defeated',
    });
    hooks.dropMagnet(state, {
      sourceEventId: actor.id,
      sourceKind: 'midboss',
      position: { x: actor.x, z: actor.z, alt: actor.alt },
    }, events);
    const escorts = new Set(boss.escortIds);
    state.enemies = state.enemies.filter(enemy => !escorts.has(enemy.id));
  } else if (state.tick >= boss.cue.startTick + boss.cue.maxDurationTicks) {
    boss.outcome = 'retreated';
    boss.endTick = state.tick;
    hooks.finishMidbossEncounter(state, {
      id: boss.cue.id, endedAt: state.tick, outcome: 'escaped',
    });
    actor.hp = 0;
    actor.shotDown = false;
    const escorts = new Set(boss.escortIds);
    state.enemies = state.enemies.filter(enemy => !escorts.has(enemy.id));
  }
}
