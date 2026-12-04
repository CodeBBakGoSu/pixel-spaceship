import { openWingCounter } from './wing-combat.ts';
import { ACE, ACE_PHASES } from './data/ace.ts';
import { adjacentBand, bandAltitude, bandDistance, fixedBand, playerBand, SKIM, SKIM_BAND, type FlightBand } from './bands.ts';
import { HEAT_TIERS } from './data/meta.ts';
import { ROLLS } from './data/roll.ts';
import { WORLD_SITES, WORLD_TERRAIN } from './data/world.ts';
import { ENEMY_KINDS, survivorLevelScale } from './enemy-kinds.ts';
import { advanceBank, advanceBankDrive, advanceBankDrop, bankThrustFactor, bankYawRate, BOOST_SPEED, CRUISE_SPEED } from './flight.ts';
import { flightCeiling } from './maneuvers.ts';
import { planFlyIn, sampleFlyIn } from './fly-in.ts';
import { interceptSeconds, playerFlightVelocity } from './hostile-aim.ts';
import type { CombatEvents } from './hostile-events.ts';
import { findRally } from './reach.ts';
import { rollAltitude, rollLateralStep } from './roll.ts';
import { enemyLimit } from './spawn-director.ts';
import { ACE_LOCK_RANGE, aceProjectileSpeed, angleTo, clamp, fireAceSalvo, HIT_WINDOW, impactTime, inBand, MAX_ALTITUDE, STEP, TWIN_CONE,
  VERTICAL_SPEED } from './stage-combat.ts';
import { add3d, playerSpatialPoint, scale3d } from './spatial.ts';
import { makeEnemy, spawnEscortGnats } from './stage-enemies.ts';
import { random, rngStream } from './stage-random.ts';
import { TICKS_PER_SECOND } from './simulation-time.ts';
import { HOSTILE_BOLT_LIFE } from './data/hostile-fire.ts';
import { THREAT_BUDGET, trySpendThreat } from './threat-budget.ts';
import type { Ace, AceTell, Ground, Position, StageState } from './stage-types.ts';
import type { ThreatSpendHook } from './sortie-bosses.ts';
import type { SwarmObserver } from './swarm.ts';

function flightAltitude(band: FlightBand, floor: number): number {
  return band === SKIM_BAND ? bandAltitude(band, floor) : Math.max(bandAltitude(band, floor), floor + ACE.flight.clearance);
}

function aceFireTicks(state: StageState, tuning: (typeof ACE_PHASES)[keyof typeof ACE_PHASES]): number {
  if (!state.run) return tuning.fireTicks;
  return Math.max(1, Math.round(tuning.fireTicks * ACE.survivors.fireIntervalScale * HEAT_TIERS[state.heat].shotIntervalScale));
}

function aceIntercept(origin: Position, kind: 'gun' | 'missile', course: NonNullable<AceTell['course']>, delay: number): Position {
  const { position, velocity } = course;
  const target = add3d(position, scale3d(velocity, delay));
  const speed = aceProjectileSpeed(kind, true);
  const travel = interceptSeconds(target.x - origin.x, target.z - origin.z, target.alt - origin.alt,
    velocity.x, velocity.z, speed, velocity.alt);
  const life = kind === 'gun' ? HOSTILE_BOLT_LIFE : ACE.missile.life;
  return travel <= life ? add3d(target, scale3d(velocity, travel)) : target;
}

function aceAimPoint(state: StageState, ace: Ace, kind: 'gun' | 'missile', warningTicks: number = ACE[kind].warningTicks):
  Position & Pick<AceTell, 'course'> {
  const { player } = state;
  if (!state.run) {
    const lead = ACE.attack.leadSeconds;
    return { x: player.x + (player.vx ?? 0) * lead, z: player.z + (player.vz ?? 0) * lead, alt: ace.alt };
  }
  const course = { tick: state.tick, position: playerSpatialPoint(player), velocity: playerFlightVelocity(state) };
  const warning = warningTicks * STEP;
  const launch = add3d(ace, scale3d({ x: ace.vx, z: ace.vz, alt: 0 }, warning));
  const target = aceIntercept(launch, kind, course, warning);
  return { x: target.x, z: target.z, alt: ace.alt, course };
}

export function aceHull(state: Pick<StageState, 'run' | 'heat'> & { level?: number }): number {
  if (!state.run) return ACE.hull.legacy;
  const armor = HEAT_TIERS[state.heat].extraAceArmor ? ACE.hull.heatArmorScale : 1;
  return Math.round(ACE.hull.survivors * armor * survivorLevelScale(state.level ?? 1, true));
}

export function makeAce(state: StageState, x: number, z: number, ground?: Ground): Ace {
  const rng = rngStream(state.seed, 'ace');
  const side = random(rng) < 0.5 ? -1 : 1;
  const band = playerBand(state.player);
  const alt = flightAltitude(band, ground?.(x, z) ?? WORLD_TERRAIN.seaLevel);
  const hp = aceHull(state);
  return {
    id: ++state.nextId, kind: 'ace', x, z, alt, yaw: Math.atan2(state.player.x - x, state.player.z - z),
    vx: 0, vz: 0, bank: 0, bankDrive: 0, bankDrop: 0, pitch: 0, hp, maxHp: hp, hits: 0, hitUntil: 0,
    phase: 1, band, bandAt: state.tick + ACE_PHASES[1].bandTicks, bandSide: side, side, boosting: false,
    tail: false, tailReadyAt: state.tick, breakUntil: 0, tell: null, attacks: 0,
    attackAt: state.tick + ACE.attack.startDelay, roll: null, rollReadyAt: state.tick + ACE.attack.startDelay,
    reengageAt: undefined,
    defeatedAt: null, crashed: false,
  };
}

export function deployAce(state: StageState, ground: Ground, existing?: Ace): Ace {
  const p = state.player, rally = state.rally;
  state.rally = rally && Math.hypot(rally.x - p.x, rally.z - p.z) <= WORLD_SITES.rallyNear ? rally : findRally(state, ground);
  const speed = Math.hypot(p.vx ?? 0, p.vz ?? 0) || state.speed || CRUISE_SPEED;
  const forward = playerForward(state);
  const approach = state.run ? ACE.reengagement.lineDistance + speed * ACE.entry.ticks / TICKS_PER_SECOND : 0;
  const entryTarget = { x: p.x + forward.x * approach, z: p.z + forward.z * approach };
  const target = state.run ? playerInArena(state) ? boundToArena(state, entryTarget.x, entryTarget.z) : entryTarget : state.rally;
  const { x, z } = target;
  const ace = existing ?? makeAce(state, x, z, ground);
  const alt = flightAltitude(ace.band, ground(x, z));
  ace.entry = planFlyIn(state, p, { x, z, alt }, { ...ACE.entry, exitSpeed: CRUISE_SPEED, clearance: ACE.flight.clearance });
  if (state.run) {
    const run = speed * ACE.entry.ticks / TICKS_PER_SECOND;
    const origin = boundToArena(state, p.x - forward.x * run, p.z - forward.z * run);
    ace.entry.origin = { ...ace.entry.origin, ...origin };
  }
  Object.assign(ace, sampleFlyIn(ace.entry, state.tick, ground));
  return ace;
}

function nextBand(ace: Ace, state: StageState): void {
  const wanted = playerBand(state.player);
  if (wanted !== ace.band) {
    const higher = adjacentBand(ace.band, 1);
    ace.band = higher !== null && bandDistance(higher, wanted) < bandDistance(ace.band, wanted)
      ? higher : adjacentBand(ace.band, -1) ?? ace.band;
  } else if (!ace.tail) {
    const next = adjacentBand(ace.band, ace.bandSide);
    if (next === null) ace.bandSide = ace.bandSide === 1 ? -1 : 1;
    ace.band = next ?? adjacentBand(ace.band, ace.bandSide) ?? ace.band;
  }
  ace.bandAt = state.tick + ACE_PHASES[ace.phase].bandTicks;
}

function callCover(state: StageState, ace: Ace, ground: Ground, events?: CombatEvents, observe?: SwarmObserver): void {
  const fx = Math.sin(ace.yaw), fz = Math.cos(ace.yaw);
  const { distance, side } = ACE.cover;
  const regulars = state.enemies.filter(enemy => enemy.kind !== 'gnat' && enemy.hp > 0);
  const band = fixedBand(ace.alt);
  const escorts = regulars.filter(enemy => enemy.kind === 'interceptor').length;
  for (let i = 0; i < 2 && regulars.length + i < enemyLimit(state) && escorts + i < ENEMY_KINDS.interceptor.cap; i++) {
    const lateral = i === 0 ? -side : side;
    const position = { x: ace.x - fx * distance + fz * lateral, z: ace.z - fz * distance - fx * lateral };
    const enemy = makeEnemy(state, position.x, position.z, band, 'interceptor');
    enemy.alt = Math.max(enemy.alt, ground(enemy.x, enemy.z) + ACE.flight.clearance);
    enemy.yaw = ace.yaw;
    enemy.course = {
      target: { x: state.player.x, z: state.player.z },
      speed: ENEMY_KINDS.interceptor.speed, until: state.tick + ACE.cover.formationTicks,
    };
    state.enemies.push(enemy);
  }
  spawnEscortGnats(state, { x: ace.x, z: ace.z, alt: ace.alt, band }, ground, ACE.cover.gnats, observe);
  events?.tell?.('carrier', ace.x, ace.z, ace.alt);
}

function updatePhase(state: StageState, ace: Ace, ground: Ground, events?: CombatEvents, observe?: SwarmObserver): void {
  const health = ace.hp / ace.maxHp;
  const phase = health <= ACE.phaseHealth.desperate ? 3 : health <= ACE.phaseHealth.cover ? 2 : 1;
  if (phase === ace.phase) return;
  if (ace.phase === 1 && phase >= 2 && state.run) callCover(state, ace, ground, events, observe);
  ace.phase = phase;
  const tuning = ACE_PHASES[phase];
  ace.bandAt = Math.min(ace.bandAt, state.tick + ACE.flight.bandStepDelay);
  ace.attackAt = Math.min(ace.attackAt, state.tick + aceFireTicks(state, tuning));
  ace.rollReadyAt = Math.min(ace.rollReadyAt, state.tick + tuning.rollTicks);
}

function markTail(state: StageState, ace: Ace, range: number, forward: number, heading: number, events?: CombatEvents): void {
  const { tailCos, tailRange, warningCooldown } = ACE.flight;
  const tailing = range <= tailRange && -forward >= range * tailCos && Math.abs(heading) < ACE.attack.cone
    && inBand(ace.alt, state.player.altitude, ACE.attack.bandWindow);
  if (tailing && !ace.tail && state.tick >= ace.tailReadyAt) {
    ace.tailReadyAt = state.tick + warningCooldown;
    events?.tell?.('tail', ace.x, ace.z, ace.alt);
  }
  ace.tail = tailing;
}

function playerForward(state: StageState): { x: number; z: number } {
  const vx = state.player.vx ?? 0, vz = state.player.vz ?? 0;
  const speed = Math.hypot(vx, vz);
  return speed > 0.01 ? { x: vx / speed, z: vz / speed }
    : { x: Math.sin(state.player.yaw), z: Math.cos(state.player.yaw) };
}

function boundToArena(state: StageState, x: number, z: number): { x: number; z: number } {
  const dx = x - state.arena.x, dz = z - state.arena.z;
  const distance = Math.hypot(dx, dz);
  const limit = Math.max(0, state.arena.radius - ACE.hitRadius);
  if (distance <= limit || distance === 0) return { x, z };
  const scale = limit / distance;
  return { x: state.arena.x + dx * scale, z: state.arena.z + dz * scale };
}

function playerInArena(state: StageState): boolean {
  return Math.hypot(state.player.x - state.arena.x, state.player.z - state.arena.z) <= state.arena.radius;
}

function keepReengagementInBounds(state: StageState, ace: Ace, previous: { x: number; z: number }): void {
  const previousDistance = Math.hypot(previous.x - state.arena.x, previous.z - state.arena.z);
  if (!playerInArena(state) || previousDistance > state.arena.radius) {
    ace.vx = (ace.x - previous.x) / STEP;
    ace.vz = (ace.z - previous.z) / STEP;
    return;
  }
  const bounded = boundToArena(state, ace.x, ace.z);
  ace.x = bounded.x;
  ace.z = bounded.z;
  ace.vx = (ace.x - previous.x) / STEP;
  ace.vz = (ace.z - previous.z) / STEP;
  const dx = ace.x - state.arena.x, dz = ace.z - state.arena.z;
  const distance = Math.hypot(dx, dz);
  if (distance >= state.arena.radius - ACE.hitRadius - 1e-6 && distance > 0) {
    const nx = dx / distance, nz = dz / distance;
    const outward = ace.vx * nx + ace.vz * nz;
    if (outward > 0) {
      ace.vx -= outward * nx;
      ace.vz -= outward * nz;
    }
  }
}

function missileAttackAltitude(ace: Ace, floor: number, ceiling: number): number | null {
  const tell = ace.tell;
  if (tell?.kind !== 'missile' || !tell.line || !tell.course) return null;
  const offset = ACE.survivors.missileAltitudeOffset;
  // The approach can shoot through the opening above or below a level defensive halo.
  const above = ceiling - tell.alt, below = tell.alt - floor;
  const direction = above >= offset || above >= below ? 1 : -1;
  return clamp(tell.alt + direction * offset, floor, ceiling);
}

function updateFlight(state: StageState, ace: Ace, ground: Ground): void {
  const { player: p, tick } = state;
  const tuning = ACE_PHASES[ace.phase], data = ACE.flight;
  const reengagement = state.run ? ace.reengagement : undefined;
  if (reengagement?.phase === 'line') {
    const forward = playerForward(state);
    const targetVx = p.vx ?? forward.x * state.speed;
    const targetVz = p.vz ?? forward.z * state.speed;
    const acceleration = ACE.reengagement.matchAcceleration * STEP;
    const x = ace.x, z = ace.z;
    ace.vx += clamp(targetVx - ace.vx, -acceleration, acceleration);
    ace.vz += clamp(targetVz - ace.vz, -acceleration, acceleration);
    ace.x += ace.vx * STEP;
    ace.z += ace.vz * STEP;
    keepReengagementInBounds(state, ace, { x, z });
    ace.yaw += clamp(angleTo(ace.yaw, forward.x, forward.z),
      -ACE.reengagement.turnRate * STEP, ACE.reengagement.turnRate * STEP);
    ace.bankDrive = advanceBankDrive(ace.bankDrive, 0, STEP);
    ace.bank = advanceBank(ace.bank, 0, STEP, ace.bankDrive);
    ace.boosting = false;
    const ceiling = state.run ? flightCeiling(ground(ace.x, ace.z), true) : MAX_ALTITUDE;
    const floor = Math.min(ceiling, ground(ace.x, ace.z) + data.clearance);
    const attackAltitude = missileAttackAltitude(ace, floor, ceiling);
    const desired = attackAltitude ?? clamp(p.altitude, floor, ceiling);
    const rate = attackAltitude === null ? VERTICAL_SPEED : ACE.survivors.missileClimbSpeed;
    const change = clamp(desired - ace.alt, -rate * STEP, rate * STEP);
    ace.alt = clamp(ace.alt + change, floor, ceiling);
    ace.pitch = change / (rate * STEP) * data.pitchScale;
    ace.bankDrop = 0;
    return;
  }
  const dx = p.x - ace.x, dz = p.z - ace.z, range = Math.hypot(dx, dz);
  const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  const forward = -(dx * fx + dz * fz);
  const targetLead = data.interceptSeconds;
  const forwardPath = playerForward(state);
  const ahead = reengagement ? ACE.reengagement.lineDistance : 0;
  const sideStep = reengagement?.phase === 'evade' ? ACE.reengagement.sideStep * reengagement.side
    : reengagement?.phase === 'approach' ? ACE.reengagement.sideStep * reengagement.side * 0.25 : 0;
  const targetX = reengagement ? p.x + forwardPath.x * ahead + forwardPath.z * sideStep
    : p.x + (p.vx ?? 0) * targetLead;
  const targetZ = reengagement ? p.z + forwardPath.z * ahead - forwardPath.x * sideStep
    : p.z + (p.vz ?? 0) * targetLead;
  const target = reengagement && playerInArena(state)
    ? boundToArena(state, targetX, targetZ) : { x: targetX, z: targetZ };
  const acceleratingRejoin = reengagement?.phase === 'approach'
    && (target.x - ace.x) * forwardPath.x + (target.z - ace.z) * forwardPath.z > 0;

  if (!reengagement && !ace.tell && !ace.roll && range < data.closeRange && tick >= ace.breakUntil) ace.breakUntil = tick + data.breakTicks;
  const extending = !reengagement && tick < ace.breakUntil;
  const towardTail = !reengagement && !ace.tell && forward > 0 && range > data.tailDistance;
  const aft = towardTail ? data.tailDistance : 0;
  const side = towardTail ? ace.side * data.tailDistance * 0.55 : 0;
  const moveX = target.x - fx * aft + fz * side - ace.x, moveZ = target.z - fz * aft - fx * side - ace.z;
  const course = extending ? data.breakTurn * ace.side : angleTo(ace.yaw, moveX, moveZ);
  const turn = ace.roll ? 0 : clamp(course * data.turnGain, -1, 1);
  ace.boosting = !ace.roll && (acceleratingRejoin
    || tuning.afterburner && (extending || range > ACE.attack.range) && Math.abs(course) < ACE.attack.cone);
  ace.bankDrive = advanceBankDrive(ace.bankDrive, turn, STEP);
  ace.bank = advanceBank(ace.bank, turn, STEP, ace.bankDrive);
  ace.yaw += bankYawRate(ace.bank, turn, ace.boosting) * STEP;
  const thrust = (ace.boosting ? BOOST_SPEED : CRUISE_SPEED) * tuning.speedScale;
  const speed = thrust * bankThrustFactor(ace.bank, turn, data.deepTurnDrag);
  const sin = Math.sin(ace.yaw), cos = Math.cos(ace.yaw);
  const lateral = ace.roll ? rollLateralStep(ace.roll) : 0;
  const x = ace.x, z = ace.z;
  ace.x += sin * speed * STEP + cos * lateral;
  ace.z += cos * speed * STEP - sin * lateral;
  if (reengagement) keepReengagementInBounds(state, ace, { x, z });
  else {
    ace.vx = (ace.x - x) / STEP;
    ace.vz = (ace.z - z) / STEP;
  }

  const groundHeight = ground(ace.x, ace.z);
  const lockedAltitude = ace.tell && ace.tell.kind !== 'roll' ? ace.tell.alt + ace.bankDrop : null;
  const ceiling = state.run ? flightCeiling(groundHeight, true) : MAX_ALTITUDE;
  const floor = Math.min(ceiling, groundHeight + (ace.band === SKIM_BAND ? SKIM.minClearance : data.clearance));
  const attackAltitude = missileAttackAltitude(ace, floor, ceiling);
  const desired = attackAltitude ?? lockedAltitude ?? (reengagement
    ? clamp(p.altitude, floor, ceiling) : flightAltitude(ace.band, groundHeight));
  const rate = attackAltitude === null ? VERTICAL_SPEED * data.verticalScale : ACE.survivors.missileClimbSpeed;
  const change = clamp(desired - ace.alt - ace.bankDrop, -rate * STEP, rate * STEP);
  ace.pitch = ace.roll ? 0 : change / (rate * STEP) * data.pitchScale;
  if (!reengagement && ace.band === SKIM_BAND
    && inBand(ace.alt, bandAltitude(SKIM_BAND, ground(x, z)), SKIM.maxClearance - SKIM.clearance)) {
    const rollLift = ace.roll ? rollAltitude(ace.roll) - ace.roll.altitude : 0;
    ace.alt = clamp(desired + rollLift, groundHeight + SKIM.minClearance, groundHeight + SKIM.maxClearance);
    ace.bankDrop = 0;
    return;
  }
  const level = ace.alt + ace.bankDrop + change;
  const drop = ace.roll ? 0 : advanceBankDrop(ace.bankDrop, ace.bank, STEP);
  const nextAlt = ace.roll ? rollAltitude(ace.roll) : level - drop;
  ace.alt = reengagement ? clamp(nextAlt, floor, ceiling) : Math.max(floor, nextAlt);
  ace.bankDrop = ace.roll ? 0 : clamp(level - ace.alt, 0, drop);
}

function incomingFire(state: StageState, ace: Ace): boolean {
  const radius = ACE.hitRadius + ACE.roll.threatMargin;
  for (const shot of state.shots) {
    if (shot.kind === 'hostile' || !inBand(shot.alt, ace.alt, HIT_WINDOW)) continue;
    if (impactTime(shot, shot.vx - ace.vx, shot.vz - ace.vz, ace, radius, 0, ACE.roll.threatSeconds) < Infinity) return true;
  }
  return false;
}

export function setAceTell(state: StageState, ace: Ace, kind: AceTell['kind'], target: Position & Pick<AceTell, 'course'>, events?: CombatEvents,
  spendThreat: ThreatSpendHook = trySpendThreat): boolean {
  if (state.run && kind !== 'roll' && !spendThreat(state, {
    tick: state.tick + ACE[kind].warningTicks,
    activeFromTick: state.tick,
    activeUntilTick: state.tick + ACE[kind].warningTicks + Math.ceil(
      (kind === 'gun' ? HOSTILE_BOLT_LIFE : ACE.missile.life) * TICKS_PER_SECOND,
    ),
    source: 'ace',
    points: 2,
    bearing: Math.atan2(ace.x - state.player.x, ace.z - state.player.z),
  })) {
    ace.attackAt = state.tick + THREAT_BUDGET.spacingTicks;
    return false;
  }
  ace.tell = { kind, ...target, since: state.tick, until: state.tick + ACE[kind].warningTicks,
    ...(kind !== 'roll' && reengagementLineLock(state, ace) ? { line: true as const } : {}) };
  events?.tell?.(kind, ace.x, ace.z, ace.alt);
  return true;
}

export function aceReengagementCadence(tick: number): number {
  const seconds = tick >= ACE.reengagement.lateAtSeconds * TICKS_PER_SECOND
    ? ACE.reengagement.lateCadenceSeconds : ACE.reengagement.cadenceSeconds;
  return seconds * TICKS_PER_SECOND;
}

function advanceReengagement(state: StageState, ace: Ace): void {
  if (!state.run) return;
  const plan = ace.reengagement;
  if (plan?.phase === 'evade' && state.tick - plan.startedAt >= ACE.reengagement.evadeSeconds * TICKS_PER_SECOND) {
    plan.phase = 'approach';
  } else if (plan?.phase === 'approach') {
    const dx = ace.x - state.player.x, dz = ace.z - state.player.z;
    const range = Math.hypot(dx, dz);
    const inTwinAim = range <= ACE_LOCK_RANGE
      && Math.abs(angleTo(state.player.yaw, dx, dz)) <= TWIN_CONE
      && inBand(ace.alt, state.player.altitude, HIT_WINDOW);
    if ((plan.scheduledLineAt === undefined || state.tick >= plan.scheduledLineAt) && inTwinAim) {
      plan.phase = 'line';
      plan.lineStartedAt = state.tick;
      plan.lineUntil = state.tick + ACE.reengagement.lineSeconds * TICKS_PER_SECOND;
    }
  } else if (plan?.phase === 'line' && plan.lineUntil !== undefined && state.tick >= plan.lineUntil) {
    const nextLineAt = (plan.lineStartedAt ?? state.tick) + aceReengagementCadence(state.tick);
    ace.reengageAt = undefined;
    ace.reengagement = {
      phase: 'evade', startedAt: state.tick, side: ace.side,
      scheduledLineAt: nextLineAt,
    };
  }
  if (!ace.reengagement && ace.reengageAt !== undefined && state.tick >= ace.reengageAt) {
    const preparationTicks = (ACE.reengagement.evadeSeconds + ACE.reengagement.approachSeconds) * TICKS_PER_SECOND;
    ace.reengagement = {
      phase: 'evade', startedAt: state.tick, side: ace.side,
      scheduledLineAt: ace.reengageAt + preparationTicks,
    };
  }
}

export function aceDodgeWindow(tell: AceTell, tick: number): boolean {
  return tell.kind !== 'roll' && tick >= tell.until - ACE.lock.dodgeTicks && tick <= tell.until;
}

function reengagementLineLock(state: StageState, ace: Ace): boolean {
  return !!state.run && ace.reengagement?.phase === 'line';
}

function lostAttackLock(state: StageState, ace: Ace, tell: AceTell): boolean {
  const { player: p, tick } = state;
  const dx = p.x - ace.x, dz = p.z - ace.z;
  const { course } = tell;
  const trackedAltitude = course ? course.position.alt + course.velocity.alt * (tick - course.tick) * STEP : tell.alt;
  if (!inBand(p.altitude, trackedAltitude, ACE.attack.bandWindow) || Math.hypot(dx, dz) > ACE.attack.range
    || !tell.line && !reengagementLineLock(state, ace) && Math.abs(angleTo(ace.yaw, dx, dz)) > ACE.lock.releaseCone) return true;
  // Only an accepted maneuver's first tick counts, not its whole animation or a held input.
  const dodgeWindow = aceDodgeWindow(tell, tick)
    || tell.dodgeGraceUntil !== undefined && tick <= tell.dodgeGraceUntil;
  return dodgeWindow && (state.roll?.elapsed === 0 || state.maneuverTrail?.startTick === tick);
}

function updateTell(state: StageState, ace: Ace, events?: CombatEvents,
  pendingSpace?: { active: boolean; graceTicks: number }, spendThreat: ThreatSpendHook = trySpendThreat): void {
  const { tick, player: p } = state;
  const tuning = ACE_PHASES[ace.phase];
  const tell = ace.tell;
  if (tell) {
    const lost = tell.kind !== 'roll' && lostAttackLock(state, ace, tell);
    if (!lost && tick < tell.until) {
      // Track through the warning and hold the course once the visible dodge window opens.
      if (tell.kind !== 'roll' && tell.course && !aceDodgeWindow(tell, tick)) {
        const { x, z, course } = aceAimPoint(state, ace, tell.kind, tell.until - tick);
        Object.assign(tell, { x, z, course });
      }
      return;
    }
    if (!lost && tell.kind !== 'roll' && tick === tell.until && aceDodgeWindow(tell, tick)
      && pendingSpace?.graceTicks) {
      tell.dodgeGraceUntil = tick + pendingSpace.graceTicks;
      return;
    }
    if (!lost && tell.kind !== 'roll' && tell.dodgeGraceUntil !== undefined
      && tick < tell.dodgeGraceUntil && pendingSpace?.active) return;
    ace.tell = null;
    if (tell.kind === 'roll') {
      ace.roll = { kind: 'barrel', side: ace.side, elapsed: 0, altitude: ace.alt };
      ace.side = ace.side === 1 ? -1 : 1;
      ace.rollReadyAt = tick + Math.max(tuning.rollTicks, ROLLS.barrel.ticks + ACE.roll.recoverTicks);
      ace.attackAt = Math.max(ace.attackAt, tick + ROLLS.barrel.ticks);
    } else {
      const fireTicks = aceFireTicks(state, tuning);
      if (!lost) {
        events?.aceTellFired?.(tell);
        // Correct for the Ace's actual launch position while keeping the pilot's warned flight path locked.
        const target = tell.course ? aceIntercept(ace, tell.kind, tell.course, (tick - tell.course.tick) * STEP) : tell;
        fireAceSalvo(state, ace, tell.kind, target, tuning[tell.kind], events);
        ace.attackAt = Math.max(tell.until, tick) + fireTicks;
      } else {
        ace.attackAt = tell.until + fireTicks;
        const trackedAlt = tell.course ? tell.course.position.alt + tell.course.velocity.alt * (tick - tell.course.tick) * STEP : tell.alt;
        if (state.run && (Math.abs(p.altitude - trackedAlt) > ACE.attack.bandWindow
          || state.roll?.elapsed === 0 || state.maneuverTrail?.startTick === tick)) openWingCounter(state, ace, 165, events);
      }
    }
    return;
  }
  if (ace.roll) return;
  const promisedLine = state.run && ace.reengagement?.phase === 'line';
  if (!promisedLine && tick >= ace.rollReadyAt && incomingFire(state, ace)) {
    setAceTell(state, ace, 'roll', { x: ace.x, z: ace.z, alt: ace.alt }, events);
    return;
  }
  const dx = p.x - ace.x, dz = p.z - ace.z, range = Math.hypot(dx, dz);
  const heading = angleTo(ace.yaw, dx, dz);
  if (tick < ace.attackAt || range > ACE.attack.range
    || !reengagementLineLock(state, ace) && Math.abs(heading) > ACE.attack.cone
    || !inBand(ace.alt, p.altitude, ACE.attack.bandWindow)) return;
  const nextAttack = ace.attacks + 1;
  const kind = nextAttack % tuning.missileEvery === 0 ? 'missile' : 'gun';
  if (setAceTell(state, ace, kind, aceAimPoint(state, ace, kind), events, spendThreat)) ace.attacks = nextAttack;
}

export function beginAceDefeat(state: StageState, ace: Ace, events?: CombatEvents): void {
  ace.defeatedAt = state.tick;
  delete ace.entry;
  ace.tell = ace.roll = null;
  ace.tail = ace.boosting = false;
  state.lock = null;
  events?.tell?.('ace-down', ace.x, ace.z, ace.alt);
}

function advanceDefeat(state: StageState, ace: Ace, ground: Ground): void {
  const { defeat } = ACE;
  const age = state.tick - (ace.defeatedAt ?? state.tick);
  const speed = CRUISE_SPEED * (1 - 0.6 * clamp(age / defeat.maxTicks, 0, 1));
  ace.yaw += ace.side * defeat.turnRate * STEP;
  ace.vx = Math.sin(ace.yaw) * speed;
  ace.vz = Math.cos(ace.yaw) * speed;
  ace.x += ace.vx * STEP;
  ace.z += ace.vz * STEP;
  ace.bank += ace.side * defeat.bankRate * STEP;
  ace.pitch = -defeat.pitch;
  const floor = ground(ace.x, ace.z);
  ace.alt = Math.max(floor, ace.alt - defeat.fallSpeed * STEP);
  ace.crashed = ace.alt <= floor || age >= defeat.maxTicks;
  if (ace.crashed || age % defeat.trailTicks === 0) {
    state.effects.push({ kind: 'burst', x: ace.x, z: ace.z, alt: ace.alt, life: ace.crashed ? defeat.blastLife : defeat.blastLife / 2 });
  }
}

/** Flight, phase changes, and cue timing all advance once per sortie tick. */
export function advanceAce(state: StageState, ground: Ground, events?: CombatEvents, observe?: SwarmObserver,
  pendingSpace?: { active: boolean; graceTicks: number }, spendThreat: ThreatSpendHook = trySpendThreat): void {
  const ace = state.boss;
  if (!ace || ace.crashed) return;
  if (ace.defeatedAt !== null) {
    advanceDefeat(state, ace, ground);
    return;
  }
  if (!ace.hp) return;
  if (ace.entry) {
    Object.assign(ace, sampleFlyIn(ace.entry, state.tick, ground));
    if (state.tick < ace.entry.arriveAt) return;
    delete ace.entry;
    if (state.run) {
      ace.attackAt = state.tick;
      ace.reengagement ??= { phase: 'approach', startedAt: state.tick, side: ace.side };
    } else ace.attackAt = state.tick + ACE.attack.startDelay;
  }
  updatePhase(state, ace, ground, events, observe);
  if (ace.roll && ++ace.roll.elapsed >= ROLLS.barrel.ticks) ace.roll = null;
  if (!ace.tell && !ace.roll && state.tick >= ace.bandAt
    && inBand(ace.alt, flightAltitude(ace.band, ground(ace.x, ace.z)), HIT_WINDOW)) nextBand(ace, state);
  advanceReengagement(state, ace);
  updateTell(state, ace, events, pendingSpace, spendThreat);
  updateFlight(state, ace, ground);
  const p = state.player, dx = p.x - ace.x, dz = p.z - ace.z;
  markTail(state, ace, Math.hypot(dx, dz), -(dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw)), angleTo(ace.yaw, dx, dz), events);
}
