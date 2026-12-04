import { ALTITUDE_CUES } from './data/flight-feel.ts';

type CuePlayer = { x: number; z: number; altitude: number };
type CueHostile = { x: number; z: number; alt: number; hp: number; entry?: unknown; crashed?: boolean };
export type AltitudeCueTarget = { x: number; z: number; alt: number; toAlt: number; above: boolean };

export function altitudeCueTargets(
  player: CuePlayer,
  enemies: readonly CueHostile[],
  boss?: CueHostile | null,
): AltitudeCueTarget[] {
  const hostiles = boss && boss.hp > 0 && !boss.crashed && !boss.entry ? [...enemies, boss] : [...enemies];
  return hostiles
    .filter(enemy => enemy.hp > 0 && !enemy.entry
      && Math.abs(enemy.alt - player.altitude) >= ALTITUDE_CUES.minDelta
      && Math.hypot(enemy.x - player.x, enemy.alt - player.altitude, enemy.z - player.z) <= ALTITUDE_CUES.range)
    .map(enemy => ({
      x: enemy.x, z: enemy.z, alt: enemy.alt, toAlt: player.altitude, above: enemy.alt > player.altitude,
      distance: Math.hypot(enemy.x - player.x, enemy.alt - player.altitude, enemy.z - player.z),
    }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, ALTITUDE_CUES.maxCues)
    .map(({ distance: _distance, ...target }) => target);
}
