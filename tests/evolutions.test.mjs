import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeCheckpoint, encodeCheckpoint } from '../src/checkpoint.ts';
import { EVOLUTIONS, WEAPON_IDS } from '../src/data/items.ts';
import { availableEvolutions, createProgression, evolveWeapon, rollBonusUpgrade, runXpCost } from '../src/progression.ts';
import { familyBonus, weaponCooldown, weaponDamage } from '../src/loadout.ts';
import { chestEvolutions, createStage, grantBonusUpgrade, parseStageOptions, stepStage } from '../src/stage.ts';

const start = () => createStage(parseStageOptions('?t=0&mode=survivors&seed=9'));

test('each recipe requires its own max-level weapon and paired buff and evolves once in its existing slot', () => {
  for (const weapon of WEAPON_IDS) {
    const run = createProgression(9);
    const { buff, id } = EVOLUTIONS[weapon];
    run.weaponLevels = { [weapon]: 6 };
    run.buffLevels[buff] = 3;
    assert.equal(evolveWeapon(run, weapon), null);
    run.weaponLevels[weapon] = 7;
    run.buffLevels = {};
    assert.deepEqual(availableEvolutions(run), []);
    run.buffLevels[buff] = 1;
    assert.deepEqual(availableEvolutions(run), [weapon]);
    assert.equal(evolveWeapon(run, weapon), id);
    assert.deepEqual(run.weaponLevels, { [weapon]: 7 });
    assert.equal(run.buffLevels[buff], 1);
    assert.equal(evolveWeapon(run, weapon), null);
  }
});

test('family bonuses use the strongest tier independently and apply in any view', () => {
  const state = start();
  state.run.weaponLevels = { twin: 1, pods: 1, rail: 1, ion: 1 };
  assert.equal(weaponDamage(state, 'twin', 1), 1.10);
  assert.equal(weaponDamage(state, 'rail', 1), 1.10);
  assert.equal(weaponDamage(state, 'seeker', 1), 1);
  state.run.weaponLevels = { twin: 1, pods: 1, flak: 1 };
  assert.deepEqual(familyBonus(state, 'twin'), { count: 3, damageScale: 1.20, pierce: 1 });
  state.run.weaponLevels = { rail: 1, ion: 1, drones: 1, arc: 1 };
  const results = ['overhead', 'chase', 'cockpit'].map(view => {
    state.view = view;
    return [weaponDamage(state, 'arc', 1), weaponCooldown(state, 'arc', 100)];
  });
  assert.deepEqual(results, [[1.30, 90], [1.30, 90], [1.30, 90]]);
});

test('bonus upgrades consume only their named RNG and do not spend XP or a draft', () => {
  const first = start(), second = start();
  const priorDraft = first.run.draftRng.rng, priorSpawn = first.streams.spawn.rng;
  const a = rollBonusUpgrade(first.run, first.streams.chest);
  const b = rollBonusUpgrade(second.run, second.streams.chest);
  assert.deepEqual(a, b);
  assert.equal(first.run.draftRng.rng, priorDraft);
  assert.equal(first.streams.spawn.rng, priorSpawn);
  assert.equal(first.level, 1);
  assert.equal(first.run.draftsResolved, 0);
  assert.equal(first.run.weaponLevels.twin, 2);
});

test('chest upgrades do not rank up owned ordnance buffs without their weapon', () => {
  for (const [weapon, buff] of [['phoenix', 'flare-bay'], ['bomb-bay', 'ordnance-rack']]) {
    const state = start();
    state.daily = true;
    state.run.weaponSlots = 4;
    state.run.weaponLevels = { twin: 7, pods: 7, seeker: 7, rail: 7 };
    state.run.weapons = [weapon];
    state.run.buffs = [buff];
    state.run.buffLevels = { [buff]: 1 };

    const reward = grantBonusUpgrade(state, state.streams.chest);
    assert.ok(reward);
    assert.notEqual(reward.id, buff);
    assert.equal(state.run.buffLevels[buff], 1);
  }
});

test('only the two evolution crates evolve a valid recipe and the modal freezes active ticks', () => {
  const state = start();
  state.tick = 60 * 240;
  state.run.weaponLevels.twin = 7;
  state.run.buffLevels['overdrive-coil'] = 1;
  state.phase = 'chest';
  state.chests.offer = 'coast-supply';
  const tick = state.tick;
  stepStage(state, { chestPick: 'twin', climb: 1 });
  assert.equal(state.chestReveal, null);
  stepStage(state, { chestPick: 'open' });
  assert.ok([1, 3, 5].includes(state.chestReveal.length));
  assert.equal(state.run.evolutions.twin, undefined);
  stepStage(state, { chestPick: 'continue' });
  state.phase = 'chest';
  state.chests.offer = 'first-evolution';
  stepStage(state, { chestPick: 'twin' });
  assert.equal(state.run.evolutions.twin, 'aurora-gatling');
  assert.equal(state.chestReveal[0].id, 'aurora-gatling');
  assert.ok([2, 3].includes(state.chestReveal.length));
  stepStage(state, { chestPick: 'continue' });
  assert.equal(state.chests.opened, 2);
  assert.equal(state.tick, tick);
  assert.equal(state.phase, 'playing');
});

test('the 3:00 cache keeps its upgrades and a ready recipe unlocks at 4:00', () => {
  const state = start();
  state.tick = 60 * 180;
  state.phase = 'chest';
  state.chests.offer = 'first-evolution';
  state.run.weaponLevels.twin = 7;
  state.run.buffLevels['overdrive-coil'] = 1;
  assert.deepEqual(chestEvolutions(state), []);
  stepStage(state, { chestPick: 'twin' });
  assert.equal(state.chestReveal, null);
  stepStage(state, { chestPick: 'open' });
  assert.equal(state.chestReveal.length, 3);
  assert.ok(state.chestReveal.every(reward => reward.kind === 'upgrade'));
  stepStage(state, { chestPick: 'continue' });
  assert.equal(state.phase, 'playing');

  state.tick = 60 * 240 - 2;
  stepStage(state);
  assert.equal(state.phase, 'playing');
  stepStage(state);
  assert.equal(state.tick, 60 * 240);
  assert.equal(state.phase, 'chest');
  assert.deepEqual(chestEvolutions(state), ['twin']);
});

test('an unready first cache can be claimed once after a level-seven pair is drafted', () => {
  const before = start();
  before.phase = 'chest';
  before.tick = 240 * 60;
  before.daily = true;
  before.run.weapons = ['twin'];
  before.run.buffs = ['overdrive-coil'];
  before.run.weaponLevels.twin = 3;
  before.run.buffSlots = 0;
  before.chests.offer = 'first-evolution';
  assert.deepEqual(chestEvolutions(before), []);
  stepStage(before, { chestPick: 'open' });
  assert.equal(before.run.weaponLevels.twin, 6);
  assert.equal(before.chestReveal.length, 3);
  assert.equal(before.run.evolutions.twin, undefined);
  stepStage(before, { chestPick: 'continue' });
  assert.equal(before.chests.opened, 1);

  const state = decodeCheckpoint(encodeCheckpoint(before));
  state.run.buffSlots = 3;
  state.xp = runXpCost(1) + runXpCost(2);
  stepStage(state);
  assert.equal(state.phase, 'draft');
  stepStage(state, { pick: 'twin' });
  assert.equal(state.phase, 'draft', 'a maxed weapon still needs a paired buff');
  assert.equal(state.run.weaponLevels.twin, 7);
  assert.ok(state.draft.includes('overdrive-coil'));
  const tick = state.tick;
  stepStage(state, { pick: 'overdrive-coil' });
  assert.equal(state.phase, 'chest');
  assert.deepEqual(chestEvolutions(state), ['twin']);
  const chestRng = state.streams.chest.rng;
  stepStage(state, { chestPick: 'open' });
  assert.equal(state.chestReveal, null);
  stepStage(state, { chestPick: 'twin' });
  assert.deepEqual(state.chestReveal, [{ kind: 'evolution', id: 'aurora-gatling' }]);
  assert.equal(state.streams.chest.rng, chestRng);
  stepStage(state, { chestPick: 'continue' });
  assert.equal(state.chests.opened, 1);
  assert.equal(state.tick, tick);
  stepStage(state);
  assert.equal(state.phase, 'playing');
});
