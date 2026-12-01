import { RADAR_RANGE } from './data/navigation.ts';
import type { EnemyKind } from './enemy-kinds.ts';
import type { MessageKey } from './i18n.ts';
import type { Enemy, Position, StageState } from './stage-types.ts';
import { aceVentPosition } from './wing-combat.ts';
import { bomberMuzzle } from './wing-hardpoints.ts';

export type WingFocus = {
  actorId: number; group: string | number; role: EnemyKind | 'ace'; point: Position;
  action: MessageKey; phase: 'warning' | 'attack' | 'counter'; since: number; until: number;
};

const ordinaryActions: Partial<Record<NonNullable<Enemy['tell']>['kind'], MessageKey>> = {
  gun: 'wing.evade', tail: 'wing.evade', strafe: 'wing.evade', snipe: 'wing.breakLine',
  mine: 'wing.wide', flak: 'wing.alt', charge: 'wing.breakLine', crossing: 'wing.breakLine',
  pass: 'wing.breakLine', aegis: 'wing.flank',
};

export function selectWingFocus(state: StageState, previousGroup?: string | number): WingFocus | null {
  if (!state.run || state.phase !== 'playing' || state.paused) return null;
  const { tick, player, boss } = state;
  if (boss && boss.hp > 0 && !boss.entry) {
    if (boss.tell && boss.tell.kind !== 'roll' && tick < boss.tell.until) {
      return { actorId: boss.id, group: boss.id, role: 'ace', point: boss, action: 'wing.aceDodge',
        phase: 'warning', since: boss.tell.since, until: boss.tell.until };
    }
    if (boss.counterUntil && tick < boss.counterUntil) {
      return { actorId: boss.id, group: boss.id, role: 'ace', point: aceVentPosition(boss),
        action: 'wing.vent', phase: 'counter', since: tick, until: boss.counterUntil };
    }
  }

  let best: WingFocus | null = null;
  let bestScore = -Infinity;
  function consider(actorId: number, group: number | string, role: WingFocus['role'], point: Position,
    action: MessageKey, phase: WingFocus['phase'], since: number, until: number, priority: number) {
    const distance = Math.hypot(point.x - player.x, point.z - player.z, point.alt - player.altitude);
    if (tick >= until || distance > RADAR_RANGE) return;
    // Retain a formation's indication through small timing or range changes. An urgent attack can still interrupt it.
    const score = priority * 1000 - Math.min(180, until - tick) - distance / 16 + (previousGroup === group ? 15 : 0);
    if (score <= bestScore) return;
    bestScore = score;
    best = { actorId, group, role, point, action, phase, since, until };
  }
  for (const enemy of state.enemies) {
    if (enemy.hp <= 0 || enemy.entry || enemy.kind === 'gnat') continue;
    const { id, kind, wingAttack, tell } = enemy;
    const group = wingAttack?.groupId ?? enemy.packId ?? enemy.formation?.leader ?? enemy.eliteSquad
      ?? (enemy.crosswing ? Math.min(id, enemy.crosswing.mate) : id);
    if (enemy.counterUntil && tick < enemy.counterUntil)
      consider(id, group, kind, enemy, 'wing.counter', 'counter', tick, enemy.counterUntil, 6);
    if (wingAttack && (wingAttack.phase === 'warning' || wingAttack.phase === 'active')) {
      const action = kind === 'electrode' ? 'wing.pole' : kind === 'afterimage' ? 'wing.wide'
        : kind === 'bomber' ? 'wing.battery' : 'wing.breakLine';
      consider(id, group, kind, enemy, action, wingAttack.phase === 'active' ? 'attack' : 'warning',
        wingAttack.started, wingAttack.until, 8);
    }
    if (enemy.charge?.phase === 'charging' && !enemy.charge.passed)
      consider(id, group, kind, enemy, 'wing.breakLine', 'attack', tick, enemy.charge.until, 8);
    if (enemy.shieldFlashUntil && tick < enemy.shieldFlashUntil)
      consider(id, group, kind, enemy, 'wing.flank', 'warning', tick, enemy.shieldFlashUntil, 2);
    if (!tell) continue;
    const battery = kind === 'bomber' && tell.kind === 'gun';
    const action = battery ? 'wing.battery' : ordinaryActions[tell.kind];
    if (!action) continue;
    const high = battery || ['charge', 'crossing', 'pass', 'flak', 'snipe'].includes(tell.kind);
    const point = battery && enemy.batterySide ? bomberMuzzle(enemy, enemy.batterySide) : enemy;
    consider(id, group, kind, point, action, 'warning', tell.started ?? tell.until - 30, tell.until, high ? 7 : 3);
  }
  for (const wake of state.echoWakes ?? []) {
    if (tick >= wake.detonateAt) continue;
    // Only foreground a delayed blast near the player's flight path.
    const seconds = (wake.detonateAt - tick) / 60;
    const dx = wake.position.x - player.x, dz = wake.position.z - player.z;
    const vx = player.vx ?? Math.sin(player.yaw) * state.speed, vz = player.vz ?? Math.cos(player.yaw) * state.speed;
    const nearest = Math.max(0, Math.min(seconds, (dx * vx + dz * vz) / (vx * vx + vz * vz || 1)));
    if (Math.hypot(dx - vx * nearest, dz - vz * nearest, wake.position.alt - player.altitude) < 40)
      consider(wake.sourceId, wake.sourceId, 'afterimage', wake.position, 'wing.wide', 'warning',
        wake.detonateAt - 72, wake.detonateAt, 9);
  }
  return best;
}
