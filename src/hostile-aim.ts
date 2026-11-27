import type { Position, StageState } from './stage-types.ts';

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
