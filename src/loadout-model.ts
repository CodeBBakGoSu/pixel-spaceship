import { DRAFT_RULES, EVOLUTIONS, FAMILIES, STAT_UPGRADES, WEAPON_IDS, WEAPONS, type BuffId, type DraftChoiceId, type EvolutionId,
  type FamilyId, type GearId, type WeaponId } from './data/items.ts';
import { createTranslator, type Language } from './i18n.ts';
import { isBuffId, isWeaponId, type DraftCard, type RunProgression } from './progression.ts';

type Translator = ReturnType<typeof createTranslator>;
type FamilyTier = (typeof FAMILIES)[FamilyId][number];
type Category = FamilyId | 'buff' | 'stat' | 'supply';
export type LevelPip = 'owned' | 'gain' | 'empty';

export type DraftCardModel = {
  icon: DraftChoiceId;
  name: string;
  effect: string;
  description: string;
  growth?: string;
  family: Category;
  familyLabel: string;
  category?: DraftCard['category'];
  categoryLabel?: string;
  pips: LevelPip[];
  levelLabel: string;
  variant: DraftCard['variant'];
  variantLabel: string;
  cost: string;
  pairHint?: string;
  evolution?: { badge: string; hint: string };
  setPreview?: { count: number; tier: number; bonus: string; text: string };
};

export type SlotModel = { kind: 'empty' } | { kind: 'locked'; hint: string } | {
  kind: 'equipped'; id: GearId; icon: GearId | EvolutionId; name: string;
  level: number; maxLevel: number; evolved: boolean; family?: FamilyId;
};

export type FamilyModel = {
  id: FamilyId;
  icon: `set-${FamilyId}`;
  name: string;
  count: number;
  tier: number;
  nextThreshold?: number;
  active: boolean;
  bonus: string;
};

const families = Object.keys(FAMILIES) as FamilyId[];
const pairedWeapon = Object.fromEntries(WEAPON_IDS.map(weapon => [EVOLUTIONS[weapon].buff, weapon])) as Record<BuffId, WeaponId>;

function describeBonus(tier: FamilyTier, t: Translator): string {
  const effects = [t('loadout.bonus.damage', { percent: Math.round((tier.damageScale - 1) * 100) })];
  if ('pierce' in tier) effects.push(t('loadout.bonus.pierce', { count: tier.pierce }));
  if ('radiusScale' in tier) effects.push(t('loadout.bonus.radius', { percent: Math.round((tier.radiusScale - 1) * 100) }));
  if ('cooldownScale' in tier) effects.push(t('loadout.bonus.cooldown', { percent: Math.round((1 - tier.cooldownScale) * 100) }));
  return effects.join(' · ');
}

function familyModel(id: FamilyId, count: number, t: Translator): FamilyModel {
  const tiers: readonly FamilyTier[] = FAMILIES[id];
  const nextIndex = tiers.findIndex(tier => tier.count > count);
  const tier = tiers[nextIndex < 0 ? tiers.length - 1 : nextIndex - 1];
  return { id, icon: `set-${id}`, name: t(`loadout.family.${id}`), count, tier: tier?.count ?? 0,
    nextThreshold: tiers[nextIndex]?.count, active: !!tier, bonus: tier ? describeBonus(tier, t) : '' };
}

function equippedCount(levels: RunProgression['weaponLevels'], family: FamilyId): number {
  return WEAPON_IDS.filter(weapon => levels[weapon] && WEAPONS[weapon].family === family).length;
}

function evolutionHint(card: DraftCard, run: RunProgression, t: Translator): DraftCardModel['evolution'] {
  const weapon = isWeaponId(card.id) ? card.id : isBuffId(card.id) ? pairedWeapon[card.id] : undefined;
  if (!weapon || run.evolutions[weapon]) return;
  const recipe = EVOLUTIONS[weapon];
  const weaponLevel = run.weaponLevels[weapon] ?? 0, buffLevel = run.buffLevels[recipe.buff] ?? 0;
  const nextWeaponLevel = card.id === weapon ? card.nextLevel : weaponLevel;
  const nextBuffLevel = card.id === recipe.buff ? card.nextLevel : buffLevel;
  if (weaponLevel >= DRAFT_RULES.maxWeaponLevel && buffLevel > 0) return;
  if (nextWeaponLevel >= DRAFT_RULES.maxWeaponLevel && nextBuffLevel > 0) {
    return { badge: t('draft.evolves'), hint: t('draft.evolutionHint', { name: t(`item.${recipe.id}.title`) }) };
  }
}

export function levelPips(level: number, nextLevel: number, maxLevel: number): LevelPip[] {
  return Array.from({ length: maxLevel }, (_, i) => i < level ? 'owned' : i < nextLevel ? 'gain' : 'empty');
}

function weaponGrowth(id: WeaponId, current: number, next: number, t: Translator): string {
  const from = Math.max(1, current) - 1, to = next - 1;
  const gains: string[] = [];
  const add = (key: Parameters<Translator>[0], value?: number) =>
    gains.push(t(key, { count: value ?? 0 }));
  const change = (values: readonly number[], key: Parameters<Translator>[0], format = (n: number) => n) => {
    if (values[from] !== values[to]) add(key, format(values[to]));
  };
  const at = (rank: number, key: Parameters<Translator>[0], value?: number) => {
    if (from + 1 < rank && next >= rank) add(key, value);
  };
  const meters = Math.round, seconds = (n: number) => n / 60;
  switch (id) {
    case 'twin': {
      const { barrels, pierce, damage, damageScale, cooldownTicks, cooldownScale, fanDegrees } = WEAPONS.twin.tuning;
      change(barrels, 'draft.growth.volley');
      change(fanDegrees, 'draft.growth.fan');
      if (pierce[to] > pierce[from]) add('loadout.bonus.pierce', pierce[to] - pierce[from]);
      if (damageScale[from] !== damageScale[to]) gains.push(t('draft.growth.damage', {
        from: Math.round(damage * damageScale[from] * 10) / 10, to: Math.round(damage * damageScale[to] * 10) / 10,
      }));
      if (cooldownScale[from] !== cooldownScale[to]) {
        const interval = (rank: number) => seconds(Math.round(cooldownTicks * cooldownScale[rank])).toFixed(2);
        gains.push(t('draft.growth.cooldown', { from: interval(from), to: interval(to) }));
      }
      break;
    }
    case 'pods': {
      const { flank, rear, range, pierce } = WEAPONS.pods.tuning;
      change(flank, 'draft.growth.flank');
      change(rear, 'draft.growth.rear');
      change(range, 'draft.growth.range', meters);
      if (pierce[to] > pierce[from]) add('loadout.bonus.pierce', pierce[to] - pierce[from]);
      break;
    }
    case 'seeker':
      change(WEAPONS.seeker.tuning.count, 'draft.growth.volley');
      change(WEAPONS.seeker.tuning.radius, 'draft.growth.radius', meters);
      break;
    case 'rail': {
      const r = WEAPONS.rail.tuning;
      change(r.width, 'draft.growth.width', n => Math.round(n / r.width[0] * 100));
      change(r.range, 'draft.growth.range', meters);
      at(r.lowerBandAt, 'draft.growth.lower');
      at(r.upperBandAt, 'draft.growth.upper');
      at(r.repeatAt, 'draft.growth.repeat', seconds(r.repeatTicks));
      at(r.lingerAt, 'draft.growth.linger', seconds(r.lingerTicks));
      break;
    }
    case 'flak':
      change(WEAPONS.flak.tuning.count, 'draft.growth.volley');
      change(WEAPONS.flak.tuning.radius, 'draft.growth.radius', meters);
      change(WEAPONS.flak.tuning.fragments, 'draft.growth.fragments');
      break;
    case 'ion': {
      const i = WEAPONS.ion.tuning;
      change(i.lifeTicks, 'draft.growth.lifetime', seconds);
      change(i.width, 'draft.growth.width', n => Math.round(n / i.width[0] * 100));
      change(i.count, 'draft.growth.trails');
      at(i.salvageAt, 'draft.growth.salvage');
      break;
    }
    case 'drones': {
      const d = WEAPONS.drones.tuning;
      change(d.count, 'draft.growth.drones');
      change(d.radius, 'draft.growth.orbit', meters);
      at(d.fireAt, 'draft.growth.droneFire');
      at(d.doubleOrbitAt, 'draft.growth.doubleOrbit');
      break;
    }
    case 'phoenix':
      change(WEAPONS.phoenix.tuning.lifeBonusTicks, 'draft.growth.flareLife', seconds);
      change(WEAPONS.phoenix.tuning.count, 'draft.growth.volley');
      change(WEAPONS.phoenix.tuning.burnRadius, 'draft.growth.fireSpread', meters);
      break;
    case 'bomb-bay': {
      const b = WEAPONS['bomb-bay'].tuning;
      change(b.radius, 'draft.growth.radius', meters);
      change(b.volley, 'draft.growth.bombs');
      at(b.fireAt, 'draft.growth.groundFire', seconds(b.fireTicks));
      break;
    }
    case 'arc': {
      const a = WEAPONS.arc.tuning;
      change(a.jumps, 'draft.growth.jumps');
      at(a.explosionAt, 'draft.growth.endpoint');
      at(a.branchesAt, 'draft.growth.branches');
      break;
    }
  }
  return gains.join(' · ');
}

export function buildDraftCardModel(card: DraftCard, run: RunProgression, language: Language): DraftCardModel {
  const t = createTranslator(language);
  const { id, category, currentLevel, nextLevel, variant } = card;
  const weapon = isWeaponId(id), buff = isBuffId(id);
  const family = weapon ? WEAPONS[id].family : buff ? 'buff' : category === 'stat' ? 'stat' : 'supply';
  const copyKey = `item.${id}` as const;
  const maxLevel = weapon || buff || id === 'stat-hp' ? card.maxLevel : 0;
  const { perLevel, minimum } = STAT_UPGRADES['stat-aspd'];
  const description = id === 'stat-aspd' && 1 - perLevel * nextLevel < minimum
    ? t('draft.aspdFloor', { from: (1 - perLevel * currentLevel).toFixed(2), to: minimum.toFixed(2) })
    : t(`${copyKey}.copy`);
  let setPreview: DraftCardModel['setPreview'];
  if (family !== 'buff' && family !== 'stat' && family !== 'supply') {
    const count = equippedCount(run.weaponLevels, family) + Number(currentLevel === 0);
    const { tier, bonus, nextThreshold } = familyModel(family, count, t);
    const label = tier ? t('draft.setPreview', { tier, bonus }) : t('draft.setProgress', { count, threshold: nextThreshold ?? 2 });
    setPreview = { count, tier, bonus, text: label };
  }

  return {
    icon: id, name: t(`${copyKey}.title`),
    effect: id === 'hull-plating' ? description : weapon || buff ? t(`draft.effect.${id}`) : description,
    growth: weapon ? weaponGrowth(id, currentLevel, nextLevel, t) : undefined,
    description, family, category, categoryLabel: t(`draft.category.${category}`),
    familyLabel: family === 'buff' || family === 'stat' || family === 'supply'
      ? t(`draft.category.${family}`) : t(`loadout.family.${family}`),
    pips: levelPips(currentLevel, nextLevel, maxLevel),
    levelLabel: !maxLevel ? '' : currentLevel !== 0 ? t('draft.levels', { from: currentLevel, to: nextLevel })
      : t('chest.level', { level: nextLevel }),
    variant, variantLabel: variant === 'normal' ? '' : t(`draft.${variant}`),
    cost: variant === 'risky' ? t('draft.riskCost', { hull: DRAFT_RULES.riskHull }) : '',
    pairHint: card.pairHint ? t('draft.pair') : undefined,
    evolution: evolutionHint(card, run, t), setPreview,
  };
}

function fillSlots(equipped: SlotModel[], capacity: number, hint: string): SlotModel[] {
  return Array.from({ length: DRAFT_RULES.maxSlots }, (_, i) => i >= capacity ? { kind: 'locked', hint }
    : equipped[i] ?? { kind: 'empty' });
}

export function equippedWeaponSlots(run: RunProgression, t: Translator): Extract<SlotModel, { kind: 'equipped' }>[] {
  return (Object.entries(run.weaponLevels) as [WeaponId, number][]).filter(([, level]) => level > 0)
    .map(([id, level]) => {
      const evolution = run.evolutions[id], icon = evolution ?? id;
      return { kind: 'equipped', id, icon, name: t(`item.${icon}.title`), level, maxLevel: DRAFT_RULES.maxWeaponLevel,
        evolved: !!evolution, family: WEAPONS[id].family };
    });
}

export function equippedBuffSlots(run: RunProgression, t: Translator): Extract<SlotModel, { kind: 'equipped' }>[] {
  return (Object.entries(run.buffLevels) as [BuffId, number][]).filter(([, level]) => level > 0).map(([id, level]) => (
    { kind: 'equipped', id, icon: id, name: t(`item.${id}.title`), level, maxLevel: DRAFT_RULES.maxBuffLevel, evolved: false }
  ));
}

export function buildSlotHudModel(run: RunProgression, language: Language) {
  const t = createTranslator(language);
  const unlockSeconds = DRAFT_RULES.weaponUnlockTick / 60;
  const weaponUnlock = `${Math.floor(unlockSeconds / 60)}:${String(unlockSeconds % 60).padStart(2, '0')}`;
  return {
    weapons: fillSlots(equippedWeaponSlots(run, t), run.weaponSlots, weaponUnlock),
    buffs: fillSlots(equippedBuffSlots(run, t), run.buffSlots, t('loadout.buffUnlock', { rank: DRAFT_RULES.buffUnlockRank })),
    families: families.map(family => familyModel(family, equippedCount(run.weaponLevels, family), t)),
  };
}
