import { fixedBand } from './bands.ts';
import { phaseAt } from './data/phases.ts';
import { WAVE_FLY_IN_TICKS } from './fly-in.ts';
import { playerFlightVelocity } from './hostile-aim.ts';
import { beginEnemyFlyIn, makeEnemy } from './stage-enemies.ts';
import type { Enemy, Ground, StageState } from './stage-types.ts';

type WingRole = 'shield' | 'battery' | 'barrier' | 'wake' | 'screen' | 'rush';
const schedule: readonly [number, WingRole][] = [
  [29, 'shield'], [51, 'battery'], // the original Twin Chaser makes the third solo pass at 70 s
  [125, 'barrier'], [201, 'wake'], [230, 'rush'],
  [245, 'screen'], [284, 'barrier'], [316, 'screen'], [347, 'wake'],
  [376, 'rush'], [410, 'screen'], [444, 'barrier'], [469, 'wake'],
];
const seats = (role: WingRole) => role === 'barrier' || role === 'rush' || role === 'screen' ? 2 : 1;

export function reservedWingSeats(tick: number): number {
  const next = schedule.find(([second]) => tick > (second - 14) * 60 && tick <= (second + 6) * 60);
  return next ? seats(next[1]) : 0;
}

export function launchWing(state: StageState, role: WingRole, ground: Ground): Enemy[] {
  const p = state.player, velocity = playerFlightVelocity(state);
  const heading = p.yaw, fx = Math.sin(heading), fz = Math.cos(heading);
  const projected = { x: p.x + velocity.x * WAVE_FLY_IN_TICKS / 60, z: p.z + velocity.z * WAVE_FLY_IN_TICKS / 60 };
  const mirror = ((state.seed ^ Math.floor(state.tick / 60)) & 1) ? -1 : 1;
  const groupId = state.nextId + 1;
  const wing: Enemy[] = [];
  function launch(kind: Enemy['kind'], ahead: number, side: number) {
    const x = projected.x + fx * ahead + fz * side * mirror;
    const z = projected.z + fz * ahead - fx * side * mirror;
    const alt = Math.max(p.altitude, ground(x, z) + 23);
    const actor = makeEnemy(state, x, z, fixedBand(alt), kind, 0);
    actor.alt = alt;
    actor.yaw = kind === 'twin-chaser' || kind === 'afterimage' ? heading : heading + Math.PI;
    actor.packId = groupId;
    actor.leaveAt = state.tick + (role === 'screen' ? 21 : 16) * 60;
    // Warn after the entry flight. A battery behind a screen gives the pilot time to choose a side.
    actor.shotAt = state.tick + WAVE_FLY_IN_TICKS + (role === 'screen' ? 144 : 95);
    actor.maneuverAt = state.tick + WAVE_FLY_IN_TICKS + 10;
    if (kind === 'afterimage' || kind === 'electrode') {
      actor.wingAttack = { phase: 'approach', started: state.tick, until: actor.maneuverAt,
        groupId, target: { x, z, alt } };
    }
    beginEnemyFlyIn(state, actor, ground, projected, side >= 0 ? 0.20 : -0.20);
    wing.push(actor);
  }
  switch (role) {
    case 'shield': launch('aegis', 176, 12); break;
    case 'battery': launch('bomber', 207, 60); break;
    case 'screen':
      launch('aegis', 185, 10);
      launch('bomber', 226, 13);
      wing[0].screen = { bomberId: wing[1].id, yaw: p.yaw + Math.PI };
      break;
    case 'barrier':
      launch('electrode', 168, -46 * mirror);
      launch('electrode', 168, 46 * mirror);
      wing[0].wingAttack!.mateId = wing[1].id;
      wing[1].wingAttack!.mateId = wing[0].id;
      break;
    case 'wake': launch('afterimage', 106, 79); break;
    case 'rush':
      launch('twin-chaser', -70, -46);
      launch('twin-chaser', -84, -65);
      break;
  }
  state.enemies.push(...wing);
  return wing;
}

export function advanceWingEncounters(state: StageState, ground: Ground): void {
  const beat = state.wingBeat;
  if (state.tick % 30 !== 0 || state.tick >= 480 * 60) return;
  const second = state.tick / 60;
  const planned = schedule.find(([at]) => second >= at && second < at + 7 && beat?.second !== at);
  if (!planned) return;
  const [at, role] = planned;
  const regular = state.enemies.filter(enemy => enemy.kind !== 'gnat' && enemy.hp > 0);
  const excess = regular.length + seats(role) - phaseAt(second).regularCap;
  if (excess > 0) {
    // Clear the required seats with visible departure flights; keep named/charging actors on station.
    const retiring = regular.filter(e => e.leaveAt !== undefined && e.leaveAt <= state.tick + 90).length;
    if (retiring < excess) {
      const p = state.player;
      const ahead = (enemy: Enemy) => (enemy.x - p.x) * Math.sin(p.yaw) + (enemy.z - p.z) * Math.cos(p.yaw);
      const relief = regular.filter(e => !e.carrier && !e.sortieBoss && !e.elite && !e.eliteSquad
        && !e.formation && !e.directorIntro && !e.entry && !e.tell && !e.leaveAt
        && (e.kind === 'patrol' || e.kind === 'interceptor' || e.kind === 'skimmer'));
      relief.sort((a, b) => ahead(a) - ahead(b));
      for (const actor of relief.slice(0, excess - retiring)) {
        actor.escortClearYaw = Math.atan2(actor.x - p.x, actor.z - p.z);
        actor.leaveAt = state.tick + 90;
      }
    }
    return;
  }
  const wing = launchWing(state, role, ground);
  state.wingBeat = { second: at, groupId: wing[0].id };
  if (at < 240 && state.phaseDirector) {
    state.phaseDirector.isolationUntil = state.tick + WAVE_FLY_IN_TICKS + 5 * 60;
    state.phaseDirector.introIds = wing.map(enemy => enemy.id);
  }
}
