import test from 'node:test';
import assert from 'node:assert/strict';
import { BUFF_IDS, DRAFT_RULES, STAT_IDS, WEAPON_IDS } from '../src/data/items.ts';
import { buildDraftCardModel, buildSlotHudModel } from '../src/loadout-model.ts';
import { createProgression, updateRunSlots } from '../src/progression.ts';

const card = (id, currentLevel, nextLevel, options = {}) => ({
  id, currentLevel, nextLevel,
  category: WEAPON_IDS.includes(id) ? currentLevel ? 'weapon-upgrade' : 'new-weapon'
    : BUFF_IDS.includes(id) ? 'buff' : STAT_IDS.includes(id) ? 'stat' : 'supply',
  maxLevel: DRAFT_RULES.maxWeaponLevel, variant: 'normal', pairHint: false, ...options,
});

test('acquiring a second weapon in a family previews the first bonus without changing the run', () => {
  const run = createProgression(1);
  const before = structuredClone(run);
  const model = buildDraftCardModel(card('pods', 0, 1), run, 'en');
  assert.equal(model.name, 'Wing Pods');
  assert.equal(model.family, 'ballistic');
  assert.equal(model.levelLabel, 'Lv 1');
  assert.equal(model.categoryLabel, 'NEW WEAPON');
  assert.deepEqual(model.pips, ['gain', ...Array(6).fill('empty')]);
  assert.deepEqual(model.setPreview, { count: 2, tier: 2, bonus: '+10% damage', text: 'Set 2: +10% damage' });
  assert.deepEqual(run, before);
});

test('an existing weapon upgrade opens its chest evolution without adding to the family count', () => {
  const run = createProgression(2);
  run.weaponLevels.twin = 6;
  run.buffLevels['overdrive-coil'] = 1;
  const model = buildDraftCardModel(card('twin', 6, 7), run, 'en');
  assert.equal(model.levelLabel, 'Lv 6 → 7');
  assert.equal(model.growth, '5 shots per volley · +1 pierce · Base damage 15 → 18 · Base cooldown 0.33 s → 0.30 s');
  assert.equal(model.categoryLabel, 'WEAPON UPGRADE');
  assert.deepEqual(model.pips, [...Array(6).fill('owned'), 'gain']);
  assert.deepEqual(model.evolution, { badge: 'EVOLVES', hint: 'Chest evolves Aurora Gatling' });
  assert.deepEqual(model.setPreview, { count: 1, tier: 0, bonus: '', text: 'Set 1/2' });
});

test('weapon previews aggregate a two-rank pick and display concrete effects', () => {
  const run = createProgression(2);
  const twin = buildDraftCardModel(card('twin', 1, 3, { variant: 'overcharged' }), run, 'ko');
  assert.equal(twin.growth, '한 번에 2발 · 관통 +1 · 기본 피해 5 → 9 · 기본 대기 시간 0.50초 → 0.43초');
  const rail = buildDraftCardModel(card('rail', 0, 2, { variant: 'overcharged' }), run, 'en');
  assert.equal(rail.levelLabel, 'Lv 2');
  assert.equal(rail.growth, '150% of base width');
  assert.equal(buildDraftCardModel(card('rail', 0, 1), run, 'en').growth, '');
});

test('a paired buff at weapon level seven is marked as ready to evolve in Korean', () => {
  const run = createProgression(3);
  run.weaponLevels.twin = 7;
  const model = buildDraftCardModel(card('overdrive-coil', 0, 1, { maxLevel: 3, pairHint: true }), run, 'ko');
  assert.equal(model.family, 'buff');
  assert.equal(model.categoryLabel, '버프 아이템');
  assert.equal(model.levelLabel, '레벨 1');
  assert.deepEqual(model.evolution, { badge: '진화 가능', hint: '상자에서 오로라 개틀링 진화' });
  assert.deepEqual(model.pips, ['gain', 'empty', 'empty']);
  run.weaponLevels.twin = 6;
  const pairOnly = buildDraftCardModel(card('overdrive-coil', 0, 1, { maxLevel: 3, pairHint: true }), run, 'ko');
  assert.equal(pairOnly.evolution, undefined);
  assert.equal(pairOnly.pairHint, '진화 짝');
});

test('two-level risky cards distinguish both new pips and the hull cost', () => {
  const run = createProgression(4);
  const model = buildDraftCardModel(card('twin', 2, 4, { variant: 'risky' }), run, 'en');
  assert.deepEqual(model.pips, ['owned', 'owned', 'gain', 'gain', 'empty', 'empty', 'empty']);
  assert.equal(model.variantLabel, 'HIGH RISK');
  assert.equal(model.cost, 'Costs 10 HP');
});

test('supply credits show the amount without promising another level', () => {
  const model = buildDraftCardModel(card('credits', 0, 0, { maxLevel: 0 }), createProgression(5), 'en');
  assert.equal(model.icon, 'credits');
  assert.equal(model.name, 'Salvage Bonus');
  assert.equal(model.effect, 'Awards 25 credits.');
  assert.equal(model.levelLabel, '');
  assert.deepEqual(model.pips, []);
});

test('localized stat cards describe HP recovery and the exact final cooldown step', () => {
  const run = createProgression(5);
  const hp = buildDraftCardModel(card('stat-hp', 2, 3, { maxLevel: 3 }), run, 'ko');
  assert.equal(hp.name, '최대 체력');
  assert.equal(hp.categoryLabel, '능력치 강화');
  assert.equal(hp.effect, '최대 체력 +15, 체력 15 회복.');
  assert.deepEqual(hp.pips, ['owned', 'owned', 'gain']);
  const cooldown = buildDraftCardModel(card('stat-aspd', 10, 11, { maxLevel: 11 }), run, 'en');
  assert.equal(cooldown.effect, 'Weapon cooldown 0.40× → 0.35×.');
  assert.equal(cooldown.categoryLabel, 'STAT UPGRADE');
});

test('fourth weapon and buff slots use the actual phase and rank unlock gates', () => {
  const run = createProgression(1);
  const start = buildSlotHudModel(run, 'en');
  assert.deepEqual(start.weapons.map(slot => slot.kind), ['equipped', 'empty', 'empty', 'locked']);
  assert.equal(start.weapons[3].hint, '4:00');
  assert.equal(start.buffs[3].hint, 'Boss or Rank 3');
  updateRunSlots(run, 14_400);
  const mid = buildSlotHudModel(run, 'ko');
  assert.equal(mid.weapons[3].kind, 'empty');
  assert.equal(mid.buffs[3].hint, '보스 또는 랭크 3');
  updateRunSlots(run, 28_800, true);
  assert.equal(buildSlotHudModel(run, 'ko').buffs[3].kind, 'empty');
  const ranked = buildSlotHudModel(createProgression(1, { rank: 3 }), 'en');
  assert.equal(ranked.buffs[3].kind, 'empty');
});

test('equipped slots preserve acquisition order, show evolved weapons, and light shared family bonuses', () => {
  const run = createProgression(1, { rank: 3 });
  updateRunSlots(run, 14_400);
  run.weaponLevels = { twin: 7, rail: 4, pods: 1, ion: 2 };
  run.buffLevels['overdrive-coil'] = 2;
  run.evolutions.twin = 'aurora-gatling';
  const model = buildSlotHudModel(run, 'en');
  assert.deepEqual(model.weapons.map(slot => slot.id), ['twin', 'rail', 'pods', 'ion']);
  assert.deepEqual(model.weapons[0], { kind: 'equipped', id: 'twin', icon: 'aurora-gatling', name: 'Aurora Gatling',
    level: 7, maxLevel: 7, evolved: true, family: 'ballistic' });
  assert.equal(model.buffs[0].maxLevel, 3);
  assert.deepEqual(model.families.filter(family => family.active).map(family => [family.id, family.bonus]),
    [['ballistic', '+10% damage'], ['energy', '+10% damage']]);
  run.weaponLevels = { rail: 1, ion: 1, drones: 1, arc: 1 };
  const energy = buildSlotHudModel(run, 'en').families.find(family => family.id === 'energy');
  assert.equal(energy.nextThreshold, undefined);
  assert.equal(energy.bonus, '+30% damage · −10% cooldown');
});

test('all sixty single-rank gains are visible in English and Korean', () => {
  for (const language of ['en', 'ko']) for (const id of WEAPON_IDS) {
    for (let next = 2; next <= DRAFT_RULES.maxWeaponLevel; next++) {
      const model = buildDraftCardModel(card(id, next - 1, next), createProgression(1), language);
      assert.ok(model.growth, `${language} ${id} ${next}`);
    }
  }
});
