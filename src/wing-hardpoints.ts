import mountData from './data/wing-mounts.json' with { type: 'json' };
import type { Enemy, Position } from './stage-types.ts';

/** Right-side fixture in hull-local metres: starboard, dorsal, noseward.
 * The mirrored side uses the same locator in both rendering and simulation. */
export const wingMounts = mountData;
export function bomberMuzzle(enemy: Enemy, side: -1 | 1): Position {
  const [lateral, height, forward] = wingMounts.bomber;
  const bank = enemy.bank ?? 0;
  const right = lateral * side * Math.cos(bank) - height * Math.sin(bank);
  return {
    x: enemy.x + right * Math.cos(enemy.yaw) + forward * Math.sin(enemy.yaw),
    z: enemy.z - right * Math.sin(enemy.yaw) + forward * Math.cos(enemy.yaw),
    alt: enemy.alt + lateral * side * Math.sin(bank) + height * Math.cos(bank),
  };
}
