import { playerFlightVelocity } from './hostile-aim.ts';
import { wingCue, type CombatEvents } from './hostile-events.ts';
import { rollBoltImmune } from './roll.ts';
import { pointSegmentDistanceSquared3d, playerSpatialPoint } from './spatial.ts';
import { hurtPlayer } from './stage-combat.ts';
import { trySpendThreat } from './threat-budget.ts';
import type { Ace, Enemy, Ground, Position, StageState } from './stage-types.ts';

export const WAKE_RADIUS = 18;
export const VENT_RADIUS = 4;
export function aceVentPosition(ace: Ace): Position {
  return { x: ace.x - Math.sin(ace.yaw) * 6, z: ace.z - Math.cos(ace.yaw) * 6, alt: ace.alt + 2 };
}

export function aceAreaContact(state: StageState, ace: Ace, contains: (point: Position) => boolean): Position {
  if (state.tick >= (ace.counterUntil ?? 0)) return ace;
  const vent = aceVentPosition(ace);
  return contains(vent) ? vent : ace;
}

export function recordWingBreak(state: StageState, actor: Enemy): void {
  const beat = state.wingBeat;
  if (beat && beat.second >= 360 && !beat.breached && actor.packId === beat.groupId) {
    beat.breached = true;
    state.swarmBreakUntil = state.tick + 6 * 60;
  }
}

export function openWingCounter(state: StageState, actor: Enemy | Ace, duration: number, events?: CombatEvents): void {
  if (!state.run || actor.hp <= 0 || (actor.counterUntil ?? 0) > state.tick) return;
  actor.counterUntil = state.tick + duration;
  if (actor.kind === 'ace') {
    actor.attackAt = Math.max(actor.attackAt, actor.counterUntil);
    actor.rollReadyAt = Math.max(actor.rollReadyAt, actor.counterUntil);
  } else recordWingBreak(state, actor);
  wingCue(state, 'counter', actor, actor.kind === 'ace' ? aceVentPosition(actor) : actor, events);
}

function commitWarning(state: StageState, actor: Enemy, warning: number, duration: number): boolean {
  return trySpendThreat(state, {
    source: 'regular:' + actor.id, points: 2, tick: state.tick + warning,
    activeFromTick: state.tick, activeUntilTick: state.tick + warning + duration,
    bearing: Math.atan2(actor.x - state.player.x, actor.z - state.player.z),
  });
}

function forecast(state: StageState, seconds: number): Position {
  const { player } = state, velocity = playerFlightVelocity(state);
  return { x: player.x + seconds * velocity.x, z: player.z + seconds * velocity.z, alt: player.altitude };
}

function moveTo(actor: Enemy, target: Position, speed: number, ground: Ground): void {
  const dx = target.x - actor.x, dz = target.z - actor.z;
  const distance = Math.hypot(dx, dz);
  const step = Math.min(speed / 60, distance);
  const nextX = actor.x + (distance ? dx / distance * step : 0);
  const nextZ = actor.z + (distance ? dz / distance * step : 0);
  actor.alt = Math.max(ground(nextX, nextZ) + 22, actor.alt + Math.max(-0.5, Math.min(0.5, target.alt - actor.alt)));
  actor.vx = (nextX - actor.x) * 60;
  actor.vz = (nextZ - actor.z) * 60;
  actor.x = nextX;
  actor.z = nextZ;
  if (distance > 0.001) actor.yaw = Math.atan2(dx, dz);
}

function escapeTarget(actor: Enemy, side: number): Position {
  const yaw = actor.yaw + side * 0.65;
  return { x: actor.x + Math.sin(yaw) * 110, z: actor.z + Math.cos(yaw) * 110, alt: actor.alt };
}

export function advanceElectrode(state: StageState, actor: Enemy, ground: Ground, events?: CombatEvents): void {
  const attack = actor.wingAttack;
  if (!attack) return;
  const mate = state.enemies.find(other => other.id === attack.mateId && other.hp > 0);
  if (!mate && attack.phase !== 'recover') {
    openWingCounter(state, actor, 144, events);
    Object.assign(attack, { phase: 'recover', started: state.tick, until: state.tick + 144, target: escapeTarget(actor, 1) });
  }
  if (attack.phase === 'recover') {
    moveTo(actor, attack.target, 58, ground);
    return;
  }
  if (!mate || mate.entry) return;
  // The two poles hold a fixed plane. Changing altitude or killing either end opens the lane.
  if (attack.phase === 'approach') {
    if (state.tick < attack.until || actor.id !== attack.groupId) return;
    if (!commitWarning(state, actor, 78, 100)) return;
    for (const pole of [actor, mate]) {
      if (!pole.wingAttack) continue;
      Object.assign(pole.wingAttack, { phase: 'warning', started: state.tick, until: state.tick + 78 });
    }
    wingCue(state, 'barrier-warning', actor, actor, events);
    return;
  }
  if (attack.phase === 'warning') {
    if (state.tick < attack.until || actor.id !== attack.groupId) return;
    for (const pole of [actor, mate]) {
      Object.assign(pole.wingAttack!, { phase: 'active', started: state.tick, until: state.tick + 100 });
    }
  }
  if (actor.id !== attack.groupId) return;
  const distance = pointSegmentDistanceSquared3d(playerSpatialPoint(state.player), actor, mate);
  if (distance <= 7 ** 2 && !rollBoltImmune(state.roll)) hurtPlayer(state, actor, events, 18);
  const along = (state.player.x - actor.x) * (actor.z - mate.z) + (state.player.z - actor.z) * (mate.x - actor.x);
  const passed = along > 0 && distance <= 36 ** 2 && (distance > 7 ** 2 || rollBoltImmune(state.roll)) && state.lastHitTick < attack.started;
  if (passed || state.tick >= attack.until) {
    for (const pole of [actor, mate]) {
      const rig = pole.wingAttack!;
      if (passed && pole === actor) openWingCounter(state, actor, 138, events);
      if (passed && pole === mate) pole.counterUntil = actor.counterUntil;
      Object.assign(rig, { phase: 'recover', started: state.tick, until: state.tick + 138, target: escapeTarget(pole, pole.id === actor.id ? -1 : 1) });
    }
  }
}

export function advanceAfterimage(state: StageState, actor: Enemy, ground: Ground, events?: CombatEvents): void {
  const attack = actor.wingAttack;
  if (!attack) return;
  if (attack.phase === 'approach') {
    if (state.tick < attack.until || !commitWarning(state, actor, 66, 172)) return;
    // The fixed track cuts back onto the pilot's projected path. The trace remains after the craft has left it.
    const end = forecast(state, 3.3);
    const yaw = Math.atan2(end.x - actor.x, end.z - actor.z);
    actor.yaw = yaw;
    Object.assign(attack, { phase: 'warning', started: state.tick, until: state.tick + 66, target: end });
    wingCue(state, 'wake-warning', actor, actor, events);
    return;
  }
  if (attack.phase === 'warning') {
    if (state.tick < attack.until) return;
    Object.assign(attack, { phase: 'active', started: state.tick, until: state.tick + 100 });
  }
  if (attack.phase === 'active') {
    moveTo(actor, attack.target, 157, ground);
    if ((state.tick - attack.started) % 18 === 0) {
      const { x, z, alt } = actor;
      (state.echoWakes ??= []).push({ sourceId: actor.id, position: { x, z, alt }, detonateAt: state.tick + 72, until: state.tick + 90 });
    }
    if (state.tick >= attack.until || Math.hypot(actor.x - attack.target.x, actor.z - attack.target.z) < 2) {
      Object.assign(attack, { phase: 'recover', started: state.tick, until: state.tick + 180, target: escapeTarget(actor, actor.id % 2 ? -1 : 1) });
    }
  } else {
    moveTo(actor, attack.target, 36, ground);
  }
}

export function advanceEchoWakes(state: StageState, events?: CombatEvents): void {
  if (!state.echoWakes?.length) return;
  const p = state.player;
  for (const wake of state.echoWakes) {
    if (state.tick !== wake.detonateAt) continue;
    const pos = wake.position;
    const distance = Math.hypot(p.x - pos.x, p.z - pos.z, p.altitude - pos.alt);
    if (distance <= WAKE_RADIUS && !rollBoltImmune(state.roll)) hurtPlayer(state, pos, events, 20);
    else if (distance <= WAKE_RADIUS + 28 && state.lastHitTick < wake.detonateAt - 72) {
      const source = state.enemies.find(enemy => enemy.id === wake.sourceId && enemy.hp > 0);
      if (source) openWingCounter(state, source, 144, events);
    }
  }
  state.echoWakes = state.echoWakes.filter(wake => state.tick < wake.until);
}
