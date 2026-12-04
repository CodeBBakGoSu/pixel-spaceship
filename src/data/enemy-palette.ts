// One hostile faction, "Obsidian & Crimson": no orange (the player), blue (sky and sea) or green (terrain).
export const ENEMY_FACTION = {
  shadow: '1a1622', armor: '2e2a3b', slate: '4a4459', heavy: '2b2538',
  crimson: 'c81d3a', vivid: 'ff244c', magenta: 'ff5c8a', pink: 'ff7a98', core: 'ffd6e0',
} as const;

export type EnemyTier = 'swarm' | 'fighter' | 'heavy';
const F = ENEMY_FACTION;

/** Swatches by voxel area, largest first. Tiers differ only in darkness and crimson share. */
export const ENEMY_TIER_SWATCHES: Record<EnemyTier, readonly string[]> = {
  swarm: [F.armor, F.vivid, F.crimson, F.pink],
  fighter: [F.armor, F.crimson, F.slate, F.vivid, F.pink],
  heavy: [F.shadow, F.crimson, F.vivid, F.magenta, F.core],
};

const HEAVY = new Set(['turret', 'bomber', 'aegis', 'electrode', 'afterimage', 'mender', 'ace']);
export const enemyTier = (kind: string): EnemyTier => kind === 'gnat' ? 'swarm' : HEAVY.has(kind) ? 'heavy' : 'fighter';
