import { CHEST_PICKUP_RADIUS, FIRST_EVOLUTION_CLAIM_SECONDS } from './data/chest-tuning.ts';
import { CHESTS, type ChestId } from './data/items.ts';
import { buffTuning } from './loadout.ts';
import { availableEvolutions } from './progression.ts';
import { TICKS_PER_SECOND } from './simulation-time.ts';
import { inBand } from './stage-combat.ts';
import { random } from './stage-random.ts';
import type { Enemy, Ground, Position, StageState } from './stage-types.ts';

export type ChestDrop = Position & { id: ChestId };
export type ChestState = { drops: ChestDrop[]; offer: ChestId | null; opened: number; dropped: ChestId[]; firstEvolutionPending?: true };

export function createChestState(legacy = false): ChestState {
  // Keep the carrier cursor in serialized Legacy replays.
  return { ...(legacy ? { next: 0 } : {}), drops: [], offer: null, opened: 0, dropped: [] };
}

export const chestDefinition = (id: ChestId): typeof CHESTS[number] => CHESTS.find(chest => chest.id === id)!;

export function chestEvolutions(state: StageState, offer = state.chests.offer) {
  if (!state.run || !CHESTS.some(chest => chest.id === offer && chest.kind === 'evolution')) return [];
  if (offer === 'first-evolution' && state.tick < FIRST_EVOLUTION_CLAIM_SECONDS * TICKS_PER_SECOND) return [];
  return availableEvolutions(state.run);
}

export function dropCarrierChest(state: StageState, enemy: Enemy, ground: Ground): ChestDrop | null {
  const id = enemy.carrier;
  if (!state.run || !id || !enemy.shotDown || enemy.hp > 0 || enemy.entry || state.chests.dropped.includes(id)) return null;
  // Safety only for a contact already pressed against terrain at the moment it breaks up.
  const alt = Math.max(enemy.alt, ground(enemy.x, enemy.z) + 22);
  const drop = { x: enemy.x, z: enemy.z, alt, id };
  state.chests.drops.push(drop);
  state.chests.dropped.push(id);
  return drop;
}

export function collectChest(state: StageState): boolean {
  const chests = state.chests;
  if (!state.run || chests.offer !== null || state.hull <= 0) return false;
  const p = state.player;
  const index = chests.drops.findIndex(drop => inBand(p.altitude, drop.alt)
    && Math.hypot(p.x - drop.x, p.z - drop.z) <= CHEST_PICKUP_RADIUS);
  if (index === -1) return false;
  chests.offer = chests.drops[index].id;
  chests.drops.splice(index, 1);
  return true;
}

export function offerDeferredEvolution(state: StageState): boolean {
  const { chests } = state;
  if (!chests.firstEvolutionPending || chests.offer !== null || state.hull <= 0 || !chestEvolutions(state, 'first-evolution').length) return false;
  chests.offer = 'first-evolution';
  return true;
}

/** Returns the number of upgrades. An evolution, if selected, gets its own reel. */
export function rollChestRewards(state: StageState, id: ChestId, evolved: boolean): number {
  const chest = chestDefinition(id);
  if (chest.kind === 'evolution') {
    if (!evolved) return chest.fallback;
    const [min, max] = chest.bonus;
    return min + Math.floor(random(state.streams.chest) * (max - min + 1));
  }

  const roll = random(state.streams.chest);
  const luck = buffTuning(state, 'salvage-beacon')?.luck ?? 0;
  const adjusted = roll + (1 - roll) * luck;
  const rewards = chest.rewards;
  let remaining = adjusted * rewards.reduce((sum, reward) => sum + reward.weight, 0);
  for (const reward of rewards) {
    remaining -= reward.weight;
    if (remaining < 0) return reward.count;
  }
  return rewards[rewards.length - 1].count;
}
