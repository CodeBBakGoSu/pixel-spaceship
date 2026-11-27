import {
  BUFFS, BUFF_IDS, DRAFT_RULES, EVOLUTIONS, OVERFLOW_IDS, STARTER_SHIP, STAT_IDS, STAT_UPGRADES, WEAPON_IDS,
  type BuffId, type DraftChoiceId, type EvolutionId, type GearId, type StatId, type WeaponId,
} from './data/items.ts';
import { random, rngStream } from './stage-random.ts';

export type DraftCategory = 'new-weapon' | 'weapon-upgrade' | 'stat' | 'buff' | 'supply';

export type DraftCard = {
  id: DraftChoiceId;
  category: DraftCategory;
  currentLevel: number;
  nextLevel: number;
  maxLevel: number;
  variant: 'normal' | 'overcharged' | 'risky';
  pairHint: boolean;
};

export type ProgressionOptions = {
  weapons?: readonly WeaponId[];
  buffs?: readonly BuffId[];
  rank?: number;
  rerolls?: number;
  banishes?: number;
  skips?: number;
};

export type RunProgression = {
  weaponLevels: Partial<Record<WeaponId, number>>;
  buffLevels: Partial<Record<BuffId, number>>;
  statLevels: Partial<Record<StatId, number>>;
  evolutions: Partial<Record<WeaponId, EvolutionId>>;
  weaponSlots: number;
  buffSlots: number;
  weapons: readonly WeaponId[];
  buffs: readonly BuffId[];
  draftRng: { rng: number };
  canTradeHull: boolean;
  cards: DraftCard[];
  draftsResolved: number;
  rerolls: number;
  banishes: number;
  skips: number;
  banished: GearId[];
  credits: number;
};

const buffPairs = Object.fromEntries(
  WEAPON_IDS.map(id => [EVOLUTIONS[id].buff, id]),
) as Record<BuffId, WeaponId>;

function draftCharges(value: number | undefined, fallback: number, cap: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, Math.min(cap, Math.floor(value))) : fallback;
}

export function createProgression(seed: number, options: ProgressionOptions = {}): RunProgression {
  return {
    weaponLevels: { [STARTER_SHIP.weapon]: 1 }, buffLevels: {}, statLevels: {}, evolutions: {},
    weaponSlots: DRAFT_RULES.baseSlots,
    buffSlots: (options.rank ?? 0) >= DRAFT_RULES.buffUnlockRank ? DRAFT_RULES.maxSlots : DRAFT_RULES.baseSlots,
    weapons: [...new Set<WeaponId>(options.weapons ?? ['twin', 'pods'])], buffs: [...new Set(options.buffs ?? [])],
    draftRng: rngStream(seed, 'draft'), canTradeHull: false, cards: [], draftsResolved: 0,
    rerolls: draftCharges(options.rerolls, DRAFT_RULES.rerolls, DRAFT_RULES.maxRerolls),
    banishes: draftCharges(options.banishes, 0, DRAFT_RULES.maxBanishes),
    skips: draftCharges(options.skips, 0, DRAFT_RULES.maxSkips),
    banished: [], credits: 0,
  };
}

function statLevel(run: RunProgression | null, id: StatId): number {
  return run?.statLevels?.[id] ?? 0;
}

export function runStats(run: RunProgression | null) {
  const speed = STAT_UPGRADES['stat-aspd'];
  const plating = BUFFS['hull-plating'].levels[(run?.buffLevels['hull-plating'] ?? 0) - 1];
  return {
    atk: 1 + STAT_UPGRADES['stat-atk'].perLevel * statLevel(run, 'stat-atk'),
    def: STAT_UPGRADES['stat-def'].perLevel * statLevel(run, 'stat-def'),
    aspd: Math.max(speed.minimum, 1 - speed.perLevel * statLevel(run, 'stat-aspd')),
    spd: 1 + STAT_UPGRADES['stat-spd'].perLevel * statLevel(run, 'stat-spd'),
    maxHullBonus: STAT_UPGRADES['stat-hp'].perLevel * statLevel(run, 'stat-hp') + (plating?.maxHull ?? 0),
  };
}

export function updateRunSlots(run: RunProgression, tick: number, bossReady = false, rank = 0): void {
  if (tick >= DRAFT_RULES.weaponUnlockTick) run.weaponSlots = DRAFT_RULES.maxSlots;
  if (bossReady || rank >= DRAFT_RULES.buffUnlockRank) run.buffSlots = DRAFT_RULES.maxSlots;
}

export function runXpCost(level: number): number {
  const { xpBase, xpPerLevel, xpLateStartLevel, xpLatePerLevel } = DRAFT_RULES;
  const lateLevels = Math.max(0, level - xpLateStartLevel);
  return xpBase + Math.round(xpPerLevel * level + xpLatePerLevel * lateLevels);
}

export function isWeaponId(id: DraftChoiceId): id is WeaponId {
  return (WEAPON_IDS as readonly string[]).includes(id);
}

export function isBuffId(id: DraftChoiceId): id is BuffId {
  return (BUFF_IDS as readonly string[]).includes(id);
}

export function isStatId(id: DraftChoiceId): id is StatId {
  return (STAT_IDS as readonly string[]).includes(id);
}

function maximumLevel(id: GearId): number {
  return isWeaponId(id) ? DRAFT_RULES.maxWeaponLevel : DRAFT_RULES.maxBuffLevel;
}

function gearLevel(run: RunProgression, id: GearId): number {
  return (isWeaponId(id) ? run.weaponLevels[id] : run.buffLevels[id]) ?? 0;
}

function randomChoice<T>(rng: { rng: number }, pool: readonly T[]): T {
  return pool[Math.floor(random(rng) * pool.length)];
}

function gearCard(run: RunProgression, id: GearId, useVariants = true): DraftCard {
  const currentLevel = gearLevel(run, id);
  const maxLevel = maximumLevel(id);
  let variant: DraftCard['variant'] = 'normal';
  if (useVariants && currentLevel <= maxLevel - 2) {
    const luck = BUFFS['salvage-beacon'].levels[(run.buffLevels['salvage-beacon'] ?? 0) - 1]?.luck ?? 0;
    const roll = random(run.draftRng);
    const overchargedChance = DRAFT_RULES.overchargedChance + luck;
    if (roll < overchargedChance) variant = 'overcharged';
    else if (roll < overchargedChance + DRAFT_RULES.riskyChance && run.canTradeHull) variant = 'risky';
  }
  const weapon = isWeaponId(id);
  const category = weapon ? currentLevel ? 'weapon-upgrade' : 'new-weapon' : 'buff';
  const pair = weapon ? EVOLUTIONS[id].buff : buffPairs[id];
  return { id, category, currentLevel, nextLevel: currentLevel + (variant === 'normal' ? 1 : 2), maxLevel, variant,
    pairHint: useVariants && currentLevel === 0 && gearLevel(run, pair) > 0 };
}

function statCard(run: RunProgression, id: StatId): DraftCard {
  const currentLevel = statLevel(run, id);
  return { id, category: 'stat', currentLevel, nextLevel: currentLevel + 1, maxLevel: STAT_UPGRADES[id].maxLevel,
    variant: 'normal', pairHint: false };
}

function supplyCard(id: typeof OVERFLOW_IDS[number]): DraftCard {
  return { id, category: 'supply', currentLevel: 0, nextLevel: 0, maxLevel: 0, variant: 'normal', pairHint: false };
}

function eligibleGear(run: RunProgression) {
  const canAddWeapon = WEAPON_IDS.filter(id => gearLevel(run, id) > 0).length < run.weaponSlots;
  const canAddBuff = BUFF_IDS.filter(id => gearLevel(run, id) > 0).length < run.buffSlots;
  const pairedWeaponAvailable = (buff: BuffId): boolean => {
    const weapon = buffPairs[buff];
    return gearLevel(run, weapon) > 0 || canAddWeapon && run.weapons.includes(weapon) && !run.banished.includes(weapon);
  };
  const eligible = (id: GearId, canAdd: boolean): boolean => {
    const level = gearLevel(run, id);
    return !run.banished.includes(id) && level < maximumLevel(id) && (level > 0 || canAdd);
  };
  const weapons = WEAPON_IDS.filter(id => eligible(id, canAddWeapon && run.weapons.includes(id)));
  const buffs = BUFF_IDS.filter(id => eligible(id, canAddBuff && run.buffs.includes(id))
    && (id !== 'flare-bay' && id !== 'ordnance-rack' || pairedWeaponAvailable(id)));
  return { weapons, buffs };
}

function eligibleStats(run: RunProgression): StatId[] {
  return STAT_IDS.filter(id => statLevel(run, id) < STAT_UPGRADES[id].maxLevel);
}

function firstEvolutionUpgrade(run: RunProgression, weapons: WeaponId[], buffs: BuffId[]): GearId | undefined {
  if (Object.values(run.evolutions).some(Boolean)) return;
  let best: GearId | undefined;
  let fewestUpgrades = Infinity;
  for (const weapon of WEAPON_IDS) {
    const level = gearLevel(run, weapon);
    if (!level) continue;
    const buff = EVOLUTIONS[weapon].buff;
    const missingBuff = gearLevel(run, buff) === 0;
    const weaponUpgrades = DRAFT_RULES.maxWeaponLevel - level;
    const upgrades = weaponUpgrades + Number(missingBuff);
    if (!upgrades) return;
    if (upgrades >= fewestUpgrades || (missingBuff && !buffs.includes(buff)) || (weaponUpgrades && !weapons.includes(weapon))) continue;
    fewestUpgrades = upgrades;
    best = missingBuff && level >= DRAFT_RULES.evolutionBuffPriorityLevel ? buff : weapon;
  }
  return best;
}

function deal(run: RunProgression, focusEvolution: boolean, keep: DraftCard[] = []): DraftCard[] {
  const { weapons, buffs } = eligibleGear(run);
  const stats = eligibleStats(run);
  const pools: { category: Exclude<DraftCategory, 'supply'>; ids: (GearId | StatId)[] }[] = [
    { category: 'new-weapon', ids: weapons.filter(id => !gearLevel(run, id)) },
    { category: 'weapon-upgrade', ids: weapons.filter(id => gearLevel(run, id) > 0) },
    { category: 'stat', ids: stats },
    { category: 'buff', ids: buffs },
  ];
  const legal: DraftChoiceId[] = [...weapons, ...buffs, ...stats, ...OVERFLOW_IDS];
  const cards = keep.filter(card => legal.includes(card.id));
  const held = new Set(cards.map(card => card.id));
  const represented = new Set(cards.map(card => card.category));
  const take = (id: GearId | StatId) => {
    const card = isStatId(id) ? statCard(run, id) : gearCard(run, id);
    cards.push(card);
    held.add(id);
    represented.add(card.category);
  };
  if (run.draftsResolved === 0 && weapons.length && !cards.some(card => isWeaponId(card.id))) {
    const weaponPools = pools.slice(0, 2).filter(pool => pool.ids.length);
    take(randomChoice(run.draftRng, randomChoice(run.draftRng, weaponPools).ids));
  }
  if (focusEvolution && cards.length < DRAFT_RULES.cardCount) {
    const focus = firstEvolutionUpgrade(run, weapons, buffs);
    if (focus && !held.has(focus)) take(focus);
  }
  while (cards.length < DRAFT_RULES.cardCount) {
    const options = pools.map(pool => ({ ...pool, ids: pool.ids.filter(id => !held.has(id)) })).filter(pool => pool.ids.length);
    if (!options.length) break;
    const unused = options.filter(pool => !represented.has(pool.category));
    // Offer a second category when possible, then sometimes return to an already represented category.
    const mix = unused.length && (represented.size < 2 || random(run.draftRng) < 0.65);
    const pool = randomChoice(run.draftRng, mix ? unused : options);
    take(randomChoice(run.draftRng, pool.ids));
  }
  for (const id of OVERFLOW_IDS) {
    if (cards.length >= DRAFT_RULES.cardCount) break;
    if (!held.has(id)) cards.push(supplyCard(id));
  }
  return cards;
}

export function openRunDraft(run: RunProgression, canTradeHull = true, focusEvolution = false): DraftCard[] {
  if (!run.cards.length) {
    run.canTradeHull = canTradeHull;
    run.cards = deal(run, focusEvolution);
  }
  return run.cards;
}

export function restoreRunDraft(run: RunProgression): DraftCard[] {
  const hp = run.cards.find(card => card.id === 'stat-hp');
  if (!hp || hp.maxLevel === STAT_UPGRADES['stat-hp'].maxLevel) return run.cards;
  // Older checkpoints keep their earned HP. Only the unselected offer has changed.
  run.cards = eligibleStats(run).includes('stat-hp')
    ? run.cards.map(card => card === hp ? statCard(run, 'stat-hp') : card)
    : deal(run, false, run.cards);
  return run.cards;
}

function closeDraft(run: RunProgression): void {
  run.cards = [];
  run.draftsResolved++;
}

function applyCard(run: RunProgression, card: DraftCard): void {
  const { id } = card;
  if (isWeaponId(id)) run.weaponLevels[id] = card.nextLevel;
  if (isBuffId(id)) run.buffLevels[id] = card.nextLevel;
  if (isStatId(id)) run.statLevels[id] = card.nextLevel;
  if (id === 'credits') run.credits += DRAFT_RULES.creditReward;
}

export function applyRunPick(run: RunProgression, id: DraftChoiceId): DraftCard | null {
  const card = run.cards.find(choice => choice.id === id);
  if (!card) return null;
  applyCard(run, card);
  closeDraft(run);
  return card;
}

export function availableEvolutions(run: RunProgression): WeaponId[] {
  return WEAPON_IDS.filter(id => !run.evolutions[id] && run.weaponLevels[id] === DRAFT_RULES.maxWeaponLevel
    && (run.buffLevels[EVOLUTIONS[id].buff] ?? 0) >= 1);
}

export function evolveWeapon(run: RunProgression, weapon: WeaponId): EvolutionId | null {
  if (!availableEvolutions(run).includes(weapon)) return null;
  return run.evolutions[weapon] = EVOLUTIONS[weapon].id;
}

export function rollBonusUpgrade(run: RunProgression, rng: { rng: number }): DraftCard {
  const { weapons, buffs } = eligibleGear(run);
  const legal: GearId[] = [...weapons, ...buffs];
  const owned = legal.filter(id => gearLevel(run, id) > 0);
  const pool = owned.length ? owned : legal;
  const stats = pool.length ? [] : eligibleStats(run);
  const card = pool.length ? gearCard(run, randomChoice(rng, pool), false)
    : stats.length ? statCard(run, randomChoice(rng, stats)) : supplyCard('credits');
  applyCard(run, card);
  return card;
}

export function rerollRunDraft(run: RunProgression, focusEvolution = false): boolean {
  if (!run.cards.length || !run.rerolls) return false;
  run.rerolls--;
  run.cards = deal(run, focusEvolution);
  return true;
}

export function banishRunCard(run: RunProgression, id: DraftChoiceId, focusEvolution = false): boolean {
  if (!run.banishes || !(isWeaponId(id) || isBuffId(id)) || !run.cards.some(card => card.id === id)) return false;
  run.banishes--;
  run.banished.push(id);
  run.cards = deal(run, focusEvolution, run.cards.filter(card => card.id !== id));
  return true;
}

export function skipRunDraft(run: RunProgression): boolean {
  if (!run.cards.length || !run.skips) return false;
  run.skips--;
  closeDraft(run);
  return true;
}
