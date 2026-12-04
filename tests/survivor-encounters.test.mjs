import assert from 'node:assert/strict';
import test from 'node:test';
import { ACE } from '../src/data/ace.ts';
import { createStage, parseStageOptions, RUN_BOSS_TICK, stepStage } from '../src/stage.ts';
import { advanceEnemyHazards, advanceShots, fireHostile, hurtEnemy, TICKS_PER_SECOND } from '../src/stage-combat.ts';
import { makeEnemy, makeGnat } from '../src/stage-enemies.ts';
import { enemyLimit } from '../src/spawn-director.ts';
import { activeSurvivorEncounter, spawnEliteSquad } from '../src/survivor-encounters.ts';

const ground = () => 35;
const stage = (mode = 'survivors') => createStage(parseStageOptions(`?mode=${mode}&seed=4&t=0`), ground);
const tick = (seconds) => seconds * TICKS_PER_SECOND;
const squads = [
  { id: 'coast-elite-squad', second: 90, count: 2, hp: 140, damage: 20, chest: 'coast-supply' },
  { id: 'siege-elite-ambush', second: 330, count: 3, hp: 380, damage: 24, chest: 'siege-supply' },
];

test('regular and Gnat hulls step up at each phase boundary', () => {
  const state = stage();
  for (const [second, patrol, interceptor, bomber, elite, gnat, armored] of [
    [0, 60, 115, 280, 150, 26, 70], [120, 78, 150, 364, 195, 30, 82], [240, 114, 219, 532, 285, 39, 105],
    [360, 168, 322, 784, 420, 52, 139], [480, 228, 437, 1064, 570, 66, 178],
  ]) {
    state.tick = tick(second);
    assert.equal(makeEnemy(state, 0, 100, 1, 'patrol').hp, patrol);
    assert.equal(makeEnemy(state, 0, 100, 1, 'skimmer').hp, patrol);
    assert.equal(makeEnemy(state, 0, 100, 1, 'interceptor').hp, interceptor);
    assert.equal(makeEnemy(state, 0, 100, 1, 'bomber').hp, bomber);
    const aegis = makeEnemy(state, 0, 100, 1, 'aegis');
    assert.deepEqual([aegis.hp, aegis.maxHp], [elite, elite]);
    assert.equal(makeGnat(state, 0, 100, 1).hp, gnat);
    assert.equal(makeGnat(state, 0, 100, 1, 'armored').hp, armored);
  }
  const legacy = stage('legacy');
  assert.equal(makeEnemy(legacy, 0, 100, 1, 'patrol').hp, 2);
  assert.equal(makeEnemy(legacy, 0, 100, 1, 'interceptor').hp, 4);
  assert.equal(makeGnat(legacy, 0, 100, 1, 'armored').hp, 3);
});

test('bolts, Gnat contacts, flak, and mines apply base and capped late-phase Survivors damage', () => {
  for (const [kind, rawDamage] of [['patrol', 12], ['skimmer', 12], ['spotter', 16], ['bomber', 17]]) {
    const state = stage();
    const { x, z, altitude } = state.player;
    fireHostile(state, { x, z: z - 2, alt: altitude, kind }, 120);
    assert.equal(state.shots[0].damage, rawDamage);
    advanceShots(state, ground);
    assert.equal(state.hull, 150 - rawDamage);
  }
  for (const [second, kind, variant, rawDamage] of [
    [0, 'gnat', undefined, 8], [0, 'gnat', 'sting', 15], [0, 'patrol', undefined, 15],
    [240, 'gnat', 'sting', 20], [360, 'bomber', undefined, 25],
  ]) {
    const state = stage();
    state.tick = tick(second);
    const { x, z, altitude } = state.player;
    const enemy = makeEnemy(state, x, z + 2, 1, kind);
    Object.assign(enemy, { alt: altitude, gnatVariant: variant });
    state.enemies.push(enemy);
    stepStage(state, {}, ground);
    assert.equal(state.hull, 150 - rawDamage);
  }
  const flak = stage();
  flak.tick = tick(240);
  const { x, z, altitude: alt } = flak.player;
  flak.effects.push({ x, z, alt, kind: 'flak', life: 0.5 });
  advanceEnemyHazards(flak, ground);
  assert.equal(flak.hull, 130);
  const mine = stage();
  mine.tick = tick(360);
  mine.enemyMines.push({ x, z, alt, born: mine.tick });
  advanceEnemyHazards(mine, ground);
  assert.equal(mine.hull, 125);
  fireHostile(mine, { x, z: z - 2, alt, kind: 'patrol' }, 120);
  assert.equal(mine.shots.at(-1).damage, 17);
});

test('elite squads arrive on precise ticks even at the regular cap and carry their own shot damage', () => {
  for (const squad of squads) {
    const state = stage();
    state.tick = tick(squad.second) - 2;
    const { x, z } = state.player;
    state.enemies = Array.from({ length: enemyLimit(state) }, (_, i) => makeEnemy(state, x + 300, z + 40 * i, 2));
    stepStage(state, {}, ground);
    assert.equal(activeSurvivorEncounter(state), null);
    stepStage(state, {}, ground);
    const members = state.enemies.filter(enemy => enemy.eliteSquad === squad.id);
    assert.equal(state.tick, tick(squad.second));
    assert.equal(members.length, squad.count);
    assert.ok(members.every(enemy => enemy.kind === 'interceptor' && enemy.hp === squad.hp && enemy.maxHp === squad.hp));
    assert.deepEqual(activeSurvivorEncounter(state), { id: squad.id, kind: 'elite', hp: squad.hp, maxHp: squad.hp });
    fireHostile(state, members[0], 120);
    assert.equal(state.shots.at(-1).damage, squad.damage);
    spawnEliteSquad(state, ground);
    assert.equal(state.enemies.filter(enemy => enemy.eliteSquad === squad.id).length, squad.count);
  }
});

test('a squad drops one supply chest only after its last member dies and the alert follows living leaders', () => {
  for (const squad of squads) {
    const state = stage();
    state.tick = tick(squad.second) - 1;
    stepStage(state, {}, ground);
    const members = state.enemies.filter(enemy => enemy.eliteSquad === squad.id);
    hurtEnemy(state, members[1], 5);
    hurtEnemy(state, members[0], squad.hp);
    stepStage(state, {}, ground);
    assert.deepEqual(state.chests.drops, []);
    assert.deepEqual(activeSurvivorEncounter(state), { id: squad.id, kind: 'elite', hp: squad.hp - 5, maxHp: squad.hp });
    for (const member of members.slice(1)) hurtEnemy(state, member, member.hp);
    stepStage(state, {}, ground);
    assert.equal(activeSurvivorEncounter(state), null);
    assert.deepEqual(state.chests.dropped, [squad.chest]);
    assert.equal(state.chests.drops.length, 1);
    stepStage(state, {}, ground);
    assert.equal(state.chests.drops.length, 1);
  }
});

test('an unfinished squad survives the Ace handoff and the new minute continues spawning', () => {
  const state = stage();
  state.tick = tick(330);
  spawnEliteSquad(state, ground);
  const squad = [...state.enemies];
  state.tick = RUN_BOSS_TICK - 1;
  const { x, z } = state.player;
  for (let i = 0; i < enemyLimit(state); i++) state.enemies.push(makeEnemy(state, x + 280, z + 18 * i, 2));
  stepStage(state, {}, ground);
  assert.deepEqual(activeSurvivorEncounter(state), { id: 'ace', kind: 'ace', hp: ACE.hull.survivors, maxHp: ACE.hull.survivors });
  assert.ok(squad.every(enemy => state.enemies.includes(enemy) && enemy.leaveAt === undefined));
  assert.ok(state.enemies.some(enemy => enemy.kind === 'gnat' && enemy.entry));
});
