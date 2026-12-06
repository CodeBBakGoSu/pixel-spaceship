import { WEAPONS } from './data/items.ts';
import type { Enemy, Point, Position, StageState } from './stage-types.ts';

export type TargetMotion = Partial<Pick<Enemy, 'vx' | 'vz' | 'ionSlowUntil' | 'bombStagger'>> & { kind?: string };

export function ionSpeedScale(state: StageState, target: TargetMotion): number {
  return state.run && state.tick < (target.ionSlowUntil ?? 0) ? WEAPONS.ion.tuning.slowScale : 1;
}

export function targetFlightVelocity(state: StageState, target: TargetMotion): Point {
  const stagger = state.run && target.bombStagger;
  if (stagger && state.tick < stagger.until && target.kind !== 'turret') return stagger;
  const scale = ionSpeedScale(state, target);
  return { x: (target.vx ?? 0) * scale, z: (target.vz ?? 0) * scale };
}

export function playerFlightVelocity({ player, speed, climbRate }: Pick<StageState, 'player' | 'speed' | 'climbRate'>): Position {
  return {
    x: player.vx ?? Math.sin(player.yaw) * speed,
    z: player.vz ?? Math.cos(player.yaw) * speed,
    alt: climbRate,
  };
}

export function interceptSeconds(dx: number, dz: number, dy: number, vx: number, vz: number, speed: number, vy = 0): number {
  const speedDifference = speed ** 2 - vx ** 2 - vz ** 2 - vy ** 2;
  const along = dx * vx + dz * vz + dy * vy;
  const distanceSquared = dx ** 2 + dz ** 2 + dy ** 2;
  const discriminant = along ** 2 + speedDifference * distanceSquared;
  if (discriminant < 0) return Infinity;
  const closing = Math.sqrt(discriminant) - along;
  return closing > 0 ? distanceSquared / closing : Infinity;
}
