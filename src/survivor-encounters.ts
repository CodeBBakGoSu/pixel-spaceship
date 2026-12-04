import { fixedBand } from './bands.ts';
import { ELITE_SQUADS, type EliteSquadId, type MidbossId } from './data/encounters.ts';
import { scaleTravel } from './data/speed.ts';
import { TICKS_PER_SECOND } from './simulation-time.ts';
import { survivorLevelScale } from './enemy-kinds.ts';
import { makeEnemy } from './stage-enemies.ts';
import type { Enemy, Ground, StageState } from './stage-types.ts';

export type SurvivorEncounterId = EliteSquadId | MidbossId | 'ace';
export type SurvivorEncounter = {
  id: SurvivorEncounterId;
  kind: 'elite' | 'miniboss' | 'ace';
  hp: number;
  maxHp: number;
};

const squadIds = Object.keys(ELITE_SQUADS) as EliteSquadId[];

export function spawnEliteSquad(state: StageState, ground: Ground): void {
  if (!state.run || state.tick % TICKS_PER_SECOND !== 0) return;
  const id = squadIds.find(id => ELITE_SQUADS[id].second * TICKS_PER_SECOND === state.tick);
  if (!id) return;
  const squad = ELITE_SQUADS[id];
  if (state.enemies.some(enemy => enemy.eliteSquad === id) || state.chests.dropped.includes(squad.chest)) return;
  const p = state.player, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  const eliteHp = Math.round(squad.hp * survivorLevelScale(state.level, true));
  const ahead = scaleTravel(85);
  for (let i = 0; i < squad.count; i++) {
    const lateral = (i - (squad.count - 1) / 2) * scaleTravel(31);
    const x = p.x + fx * ahead + fz * lateral;
    const z = p.z + fz * ahead - fx * lateral;
    const altitude = Math.max(p.altitude, ground(x, z) + 22);
    const enemy = makeEnemy(state, x, z, fixedBand(altitude), 'interceptor');
    Object.assign(enemy, {
      alt: altitude, hp: eliteHp, maxHp: eliteHp, elite: true, eliteSquad: id, survivorShotDamage: squad.shotDamage,
      shotAt: state.tick + Math.round((60 + i * 16) * squad.fireIntervalScale),
    });
    state.enemies.push(enemy);
  }
}

export function assignEliteSquadChest(state: StageState, downed: Enemy): void {
  const id = downed.eliteSquad;
  if (!id || state.enemies.some(enemy => enemy.eliteSquad === id && enemy.hp > 0)) return;
  const chest = ELITE_SQUADS[id].chest;
  if (!state.chests.dropped.includes(chest)) downed.carrier = chest;
}

export function activeSurvivorEncounter(state: StageState): SurvivorEncounter | null {
  if (!state.run) return null;
  const ace = state.boss;
  if (ace && ace.hp > 0) return { id: 'ace', kind: 'ace', hp: ace.hp, maxHp: ace.maxHp };
  const miniboss = state.sortieBoss;
  if (miniboss && !miniboss.outcome) {
    const leader = state.enemies.find(enemy => enemy.id === miniboss.actorId && enemy.maxHp && enemy.hp > 0);
    if (leader?.maxHp) return { id: miniboss.cue.id, kind: 'miniboss', hp: leader.hp, maxHp: leader.maxHp };
  }
  for (let index = squadIds.length - 1; index >= 0; index--) {
    const id = squadIds[index];
    const leader = state.enemies.find(enemy => enemy.eliteSquad === id && enemy.hp > 0);
    if (leader) return { id, kind: 'elite', hp: leader.hp, maxHp: leader.maxHp ?? ELITE_SQUADS[id].hp };
  }
  return null;
}
