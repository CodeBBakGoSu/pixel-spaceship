import test from 'node:test';
import assert from 'node:assert/strict';
import { BUFFS, BUFF_IDS, CHESTS, DRAFT_RULES, EVOLUTIONS, FAMILIES, BILLS, STAT_IDS, STAT_UPGRADES, WEAPONS, WEAPON_IDS } from '../src/data/items.ts';
import { applyRunPick, banishRunCard, createProgression, openRunDraft, rerollRunDraft, rollBonusUpgrade, runStats, runXpCost, skipRunDraft, updateRunSlots } from '../src/progression.ts';
import { random, rngStream } from '../src/stage-random.ts';
import { strings } from '../src/i18n.ts';

const fullPool = { weapons: WEAPON_IDS, buffs: BUFF_IDS };
const modal = (cards, predicate) => cards.find(predicate);

test('all ten weapons have one distinct buff recipe and a family, with localized cards', () => {
  assert.equal(WEAPON_IDS.length, 10);
  assert.equal(BUFF_IDS.length, 10);
  assert.equal(new Set(Object.values(EVOLUTIONS).map(recipe => recipe.buff)).size, 10);
  assert.equal(new Set(Object.values(EVOLUTIONS).map(recipe => recipe.id)).size, 10);
  for (const id of WEAPON_IDS) {
    assert.ok(FAMILIES[WEAPONS[id].family]);
    assert.ok(BUFFS[EVOLUTIONS[id].buff]);
  }
  for (const id of [...WEAPON_IDS, ...BUFF_IDS, ...STAT_IDS, 'repair', 'credits', 'refuel', ...Object.values(EVOLUTIONS).map(recipe => recipe.id)]) {
    for (const lang of ['en', 'ko']) {
      assert.ok(strings[lang][`item.${id}.title`], id);
      assert.ok(strings[lang][`item.${id}.copy`], id);
    }
  }
  assert.deepEqual(CHESTS.map(chest => [chest.second, chest.kind]), [[90, 'supply'], [180, 'evolution'], [330, 'supply'], [390, 'evolution']]);
  assert.deepEqual(BILLS.map(bill => [bill.second, bill.duration]), [[60, 40], [150, 30], [255, 30], [345, 30], [450, 20]]);
});

test('run starts with one weapon and 3+3 slots; time and rank gates unlock separately', () => {
  const run = createProgression(55);
  assert.deepEqual(run.weaponLevels, { twin: 1 });
  assert.deepEqual(run.buffLevels, {});
  assert.deepEqual(runStats(run), { atk: 1, def: 0, aspd: 1, spd: 1, maxHullBonus: 0 });
  assert.deepEqual([run.weaponSlots, run.buffSlots], [3, 3]);
  updateRunSlots(run, 4 * 60 * 60 - 1, false, 2);
  assert.deepEqual([run.weaponSlots, run.buffSlots], [3, 3]);
  updateRunSlots(run, 4 * 60 * 60);
  assert.deepEqual([run.weaponSlots, run.buffSlots], [4, 3]);
  updateRunSlots(run, 8 * 60 * 60, true);
  assert.deepEqual([run.weaponSlots, run.buffSlots], [4, 4]);
  assert.equal(createProgression(55, { rank: 3 }).buffSlots, 4);
  updateRunSlots(run, 1);
  assert.deepEqual([run.weaponSlots, run.buffSlots], [4, 4], 'unlocked slots stay unlocked');
});

test('the opening XP curve holds through level 14 and then grows by 9 extra XP per level', () => {
  assert.deepEqual([1, 10, 14, 15, 20, 27].map(runXpCost), [16, 38, 48, 59, 116, 196]);
});

test('three unique cards, at least one weapon on the first deal, and one legal pick per deal', () => {
  const run = createProgression(9);
  const cards = openRunDraft(run);
  assert.equal(cards.length, 3);
  assert.equal(new Set(cards.map(card => card.id)).size, 3);
  assert.ok(cards.some(card => card.id === 'twin' || card.id === 'pods'));
  assert.strictEqual(openRunDraft(run), cards);
  assert.equal(applyRunPick(run, 'rail'), null);
  const twin = modal(cards, card => card.id === 'twin');
  assert.equal(twin.currentLevel, 1);
  assert.equal(twin.maxLevel, 7);
  assert.deepEqual(applyRunPick(run, twin.id), twin);
  assert.equal(run.weaponLevels.twin, twin.nextLevel);
  assert.equal(applyRunPick(run, twin.id), null);
});

test('middle-run drafts mix the four categories while remaining seeded and allowing a repeated category', () => {
  const seen = new Set();
  let repeated = false;
  const deal = seed => {
    const run = createProgression(seed, fullPool);
    run.draftsResolved = 3;
    return openRunDraft(run);
  };
  for (let seed = 1; seed <= 60; seed++) {
    const cards = deal(seed);
    assert.deepEqual(cards, deal(seed));
    assert.equal(new Set(cards.map(card => card.id)).size, 3);
    const categories = new Set(cards.map(card => card.category));
    assert.ok(categories.size >= 2);
    repeated ||= categories.size === 2;
    for (const card of cards) {
      seen.add(card.category);
      if (card.category === 'new-weapon') assert.ok(WEAPON_IDS.includes(card.id) && card.currentLevel === 0);
      if (card.category === 'weapon-upgrade') assert.equal(card.id, 'twin');
      if (card.category === 'buff') assert.ok(BUFF_IDS.includes(card.id));
      if (card.category === 'stat') assert.ok(STAT_IDS.includes(card.id) && card.variant === 'normal');
    }
  }
  assert.equal(repeated, true);
  assert.deepEqual(seen, new Set(['new-weapon', 'weapon-upgrade', 'stat', 'buff']));
});

test('drafts with a pending evolution offer progress on the nearest legal equipped recipe', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const run = createProgression(seed, { ...fullPool, banishes: 1 });
    run.draftsResolved = 7;
    run.weaponLevels = { twin: 5, seeker: 4, pods: 6 };
    run.buffLevels = { 'overdrive-coil': 1, 'fire-control': 1, capacitor: 1 };
    const cards = openRunDraft(run, true, true);
    assert.ok(cards.some(card => card.id === 'twin'), 'pods cannot add its missing buff with full buff slots');
    assert.equal(new Set(cards.map(card => card.id)).size, 3);
    assert.ok(new Set(cards.map(card => card.category)).size >= 2);
    assert.equal(banishRunCard(run, 'twin', true), true);
    assert.ok(run.cards.every(card => card.id !== 'twin'));
  }
});

test('full slots offer upgrades only for owned gear and flag the missing half of a recipe', () => {
  const run = createProgression(116, fullPool);
  run.weaponLevels = { twin: 1, pods: 7, seeker: 7 };
  run.buffLevels = { 'hull-plating': 3, 'magnet-core': 3, 'fire-control': 3 };
  const cards = openRunDraft(run);
  assert.equal(cards.find(card => card.id === 'twin').category, 'weapon-upgrade');
  assert.equal(cards.filter(card => card.category === 'stat').length, 2);
  const pairing = createProgression(1, { weapons: ['twin', 'pods'], buffs: ['overdrive-coil'] });
  const pairCards = openRunDraft(pairing);
  assert.equal(modal(pairCards, card => card.id === 'overdrive-coil').pairHint, true);
  assert.equal(modal(pairCards, card => card.id === 'pods').pairHint, false);
});

test('weapon-specific buffs are offered only when their weapon is owned or can still be added', () => {
  for (const [weapon, buff] of [['phoenix', 'flare-bay'], ['bomb-bay', 'ordnance-rack']]) {
    const full = createProgression(116, { weapons: [weapon], buffs: [buff] });
    full.weaponLevels = { twin: 7, pods: 7, seeker: 7 };
    assert.ok(!openRunDraft(full).some(card => card.id === buff));

    const available = createProgression(116, { weapons: [weapon], buffs: [buff] });
    available.weaponLevels = { twin: 7, pods: 7 };
    const cards = openRunDraft(available);
    assert.ok(cards.some(card => card.id === weapon));
    assert.ok(cards.some(card => card.id === buff));
  }
});

test('banishing an unowned paired weapon removes its displayed buff and replaces it without duplicates', () => {
  for (const [weapon, buff] of [['phoenix', 'flare-bay'], ['bomb-bay', 'ordnance-rack']]) {
    const run = createProgression(116, { weapons: [weapon], buffs: [buff], banishes: 1 });
    const initial = openRunDraft(run);
    assert.ok(initial.some(card => card.id === weapon));
    assert.ok(initial.some(card => card.id === buff));
    const otherIds = initial.filter(card => card.id !== weapon && card.id !== buff).map(card => card.id);

    assert.equal(banishRunCard(run, weapon), true);
    assert.ok(!run.cards.some(card => card.id === weapon));
    assert.ok(!run.cards.some(card => card.id === buff));
    assert.ok(otherIds.every(id => run.cards.some(card => card.id === id)));
    assert.equal(run.cards.length, DRAFT_RULES.cardCount);
    assert.equal(new Set(run.cards.map(card => card.id)).size, run.cards.length);
  }
});

test('banishing an owned weapon upgrade keeps its valid paired buff in the draft', () => {
  for (const [weapon, buff] of [['phoenix', 'flare-bay'], ['bomb-bay', 'ordnance-rack']]) {
    const run = createProgression(116, { weapons: [weapon], buffs: [buff], banishes: 1 });
    run.weaponLevels[weapon] = 1;
    const initial = openRunDraft(run);
    assert.ok(initial.some(card => card.id === weapon));
    assert.ok(initial.some(card => card.id === buff));
    const otherIds = initial.filter(card => card.id !== weapon && card.id !== buff).map(card => card.id);

    assert.equal(banishRunCard(run, weapon), true);
    assert.ok(!run.cards.some(card => card.id === weapon));
    assert.ok(run.cards.some(card => card.id === buff));
    assert.ok(otherIds.every(id => run.cards.some(card => card.id === id)));
    assert.equal(run.cards.length, DRAFT_RULES.cardCount);
    assert.equal(new Set(run.cards.map(card => card.id)).size, run.cards.length);
  }
});

test('capped stats leave the pool, and supplies fill only the gaps after legal gear and stats', () => {
  const maxed = { 'stat-atk': 15, 'stat-def': 10, 'stat-aspd': 11, 'stat-spd': 6, 'stat-hp': 2 };
  for (const id of Object.keys(maxed)) {
    const run = createProgression(22, { weapons: ['twin'], buffs: [] });
    run.weaponLevels.twin = 7;
    run.statLevels = { ...maxed, [id]: maxed[id] - 1 };
    const offered = openRunDraft(run);
    assert.deepEqual(new Set(offered.map(card => card.id)), new Set([id, 'repair', 'credits']));
    const pick = applyRunPick(run, id);
    assert.equal(pick.nextLevel, STAT_UPGRADES[id].maxLevel);
    assert.equal(run.statLevels[id], STAT_UPGRADES[id].maxLevel);
    assert.deepEqual(runStats(run), { atk: 2.2, def: 10, aspd: 0.35, spd: 1.3599999999999999, maxHullBonus: 30 });
    assert.deepEqual(openRunDraft(run).map(card => card.id), ['credits', 'repair', 'refuel']);
    assert.ok(applyRunPick(run, 'credits'));
    assert.equal(run.credits, DRAFT_RULES.creditReward);
    assert.equal(rollBonusUpgrade(run, rngStream(22, 'chest')).id, 'credits');
    assert.equal(run.credits, DRAFT_RULES.creditReward * 2);
  }
});

test('rarity is seeded, changes the gear upgrade, honors caps, and hides disallowed risk', () => {
  const variants = new Set();
  for (let seed = 0; seed < 60; seed++) {
    const run = createProgression(seed, fullPool);
    for (const card of openRunDraft(run)) {
      variants.add(card.variant);
      if (card.maxLevel) assert.ok(card.nextLevel <= card.maxLevel);
      if (card.variant !== 'normal') assert.equal(card.nextLevel, card.currentLevel + 2);
    }
    assert.ok(openRunDraft(createProgression(seed, fullPool), false).every(card => card.variant !== 'risky'));
  }
  assert.deepEqual(variants, new Set(['normal', 'overcharged', 'risky']));
});

test('reroll and unlocked banish/skip consume only their own capped charges', () => {
  const run = createProgression(25, { ...fullPool, banishes: 1, skips: 1 });
  openRunDraft(run);
  assert.equal(rerollRunDraft(run), true);
  assert.equal(rerollRunDraft(run), false);
  const id = modal(run.cards, card => WEAPON_IDS.includes(card.id)).id;
  assert.equal(banishRunCard(run, id), true);
  assert.ok(run.banished.includes(id));
  assert.ok(!run.cards.some(card => card.id === id));
  assert.equal(banishRunCard(run, run.cards[0].id), false);
  assert.equal(skipRunDraft(run), true);
  assert.deepEqual(run.cards, []);
  openRunDraft(run);
  assert.equal(skipRunDraft(run), false);
  assert.ok(!run.cards.some(card => card.id === id));
});

test('changing draft actions does not consume the separate spawn, chest or bills RNG', () => {
  const snapshot = pick => {
    const run = createProgression(9001, fullPool);
    const streams = ['spawn', 'chest', 'bills'].map(label => rngStream(9001, label));
    const before = streams.map(random);
    openRunDraft(run);
    rerollRunDraft(run);
    applyRunPick(run, run.cards[pick].id);
    openRunDraft(run);
    return { before, after: streams.map(random), run };
  };
  assert.deepEqual(snapshot(0), snapshot(0));
  assert.notDeepEqual(snapshot(0).run.weaponLevels, snapshot(1).run.weaponLevels);
  assert.deepEqual(snapshot(0).after, snapshot(1).after);
});
