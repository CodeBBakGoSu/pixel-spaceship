import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPONS } from '../src/data/items.ts';
import { survivorEnemyHull } from '../src/enemy-kinds.ts';
import { GNAT, PHASES, SWARM_CAPS, gnatVariantAt } from '../src/data/phases.ts';
import { createStage, parseStageOptions, stepStage } from '../src/stage.ts';
import { advanceEnemies, makeGnat, spawnEscortGnats } from '../src/stage-enemies.ts';
import { hurtEnemy, hurtPlayer } from '../src/stage-combat.ts';
import { spawnSwarm } from '../src/swarm.ts';

const ground = () => 35;
const start = (mode = 'survivors') => createStage(parseStageOptions(`?mode=${mode}&t=0`), ground);

test('each phase replaces the designated shares of standard Gnats', () => {
  const shares = [[0, 0], [0, 5], [5, 12], [8, 12], [20, 14], [20, 14], [30, 20], [30, 20], [25, 20], [25, 20]];
  for (const [index, phase] of PHASES.entries()) {
    const rolls = Array.from({ length: 100 }, (_, i) => gnatVariantAt(phase, (i + 0.5) / 100));
    assert.deepEqual(['armored', 'sting'].map(v => rolls.filter(r => r === v).length), shares[index]);
    for (const cap of Object.values(SWARM_CAPS)) {
      const state = start();
      state.swarmCap = cap;
      const rng = { rng: 19 };
      for (let i = 0; i < cap; i += 10) spawnSwarm(state, phase, 12, ground, rng);
      assert.equal(state.enemies.length, cap);
      const seen = new Set(state.enemies.map(e => e.gnatVariant));
      assert.equal(seen.has('armored'), shares[index][0] > 0);
      assert.equal(seen.has('sting'), shares[index][1] > 0);
      assert.ok(state.enemies.every(e => e.kind === 'gnat' && e.hp === survivorEnemyHull('gnat', 0, 0, e.gnatVariant)));
    }
  }
});

test('escort variants use the same gates without changing the Legacy escorts', () => {
  for (const mode of ['survivors', 'legacy']) {
    const state = start(mode);
    state.tick = PHASES.at(-1).starts * 60;
    spawnEscortGnats(state, { x: 0, z: 0, alt: 125, band: 1 }, ground, 40);
    const variants = new Set(state.enemies.map(e => e.gnatVariant));
    assert.equal(variants.size, mode === 'survivors' ? 3 : 1);
    assert.ok(variants.has(undefined));
    assert.ok(state.enemies.every(e => e.leaveAt === state.tick + GNAT.lifeSeconds * 60));
    assert.ok(state.enemies.every(e => e.hp === (mode === 'legacy' ? 1 : survivorEnemyHull('gnat', PHASES.at(-1).starts, 0, e.gnatVariant))));
  }
});

test('only in-window Stings turn directly toward the pilot; other Survivors Gnats ease toward its altitude', () => {
  for (const [variant, height, direct] of [['sting', 8, true], ['sting', -8, true], ['sting', 8.01, false],
    ['sting', -8.01, false], ['armored', 0, false], [undefined, 0, false]]) {
    const state = start(), p = state.player;
    const e = makeGnat(state, p.x - 100, p.z, 1, variant);
    p.altitude = e.alt + height;
    e.vz = GNAT.speed;
    state.enemies.push(e);
    advanceEnemies(state, ground);
    assert.equal(e.vz === 0 && e.vx === GNAT.speed, direct);
    const climb = Math.sign(p.altitude - 125) * Math.min(GNAT.climbSpeed / 60, Math.abs(p.altitude - 125));
    assert.ok(Math.abs(e.alt - (direct ? 125 : 125 + climb)) < 1e-9);
    assert.deepEqual(state.shots, []);
  }
});

test('Armored takes six starter Twin hits and drops 3 XP, while Sting and standard take three and drop 1 XP', () => {
  const damage = WEAPONS.twin.tuning.damage;
  assert.equal(damage, 12);
  for (const [variant, hp, xp] of [['armored', 70, 3], ['sting', 26, 1], [undefined, 26, 1]]) {
    const state = start();
    const e = makeGnat(state, state.player.x + 200, state.player.z, 1, variant);
    state.enemies.push(e);
    for (let remaining = hp; remaining > 0; remaining -= damage) {
      assert.equal(e.hp, remaining);
      hurtEnemy(state, e, damage);
    }
    stepStage(state, {}, ground);
    assert.equal(state.kills, 1);
    assert.deepEqual(state.pickups.map(p => p.xp), [xp]);
  }
});

function addGnatAtPilot(state, variant, altitudeOffset = 0) {
  const p = state.player, gnat = makeGnat(state, p.x, p.z, 1, variant);
  gnat.alt = p.altitude + altitudeOffset;
  state.enemies.push(gnat);
}

test('Survivors Gnat contact uses the 3D hull, with 15 damage for Sting and 8 for other variants', () => {
  for (const [variant, damage] of [['armored', 8], ['sting', 15], [undefined, 8]]) {
    const state = start();
    addGnatAtPilot(state, variant, -8.01);
    addGnatAtPilot(state, variant, 8.01);
    stepStage(state, {}, ground);
    assert.equal(state.hull, state.maxHull);
    addGnatAtPilot(state, variant, 6);
    stepStage(state, {}, ground);
    assert.equal(state.hull, state.maxHull - damage);
    assert.equal(state.kills, 0);
  }
});

test('Legacy Gnat contact still damages the pilot only for Sting', () => {
  for (const [variant, damage] of [['armored', 0], ['sting', 1], [undefined, 0]]) {
    const state = start('legacy');
    state.twinAt = state.podsAt = state.strafeAt = Infinity;
    addGnatAtPilot(state, variant);
    stepStage(state, {}, ground);
    assert.equal(state.hull, state.maxHull - damage);
  }
});

test('Gnat contacts share the regular one-second hit window', () => {
  const state = start();
  state.run.weaponLevels = {};
  const initial = state.hull;
  addGnatAtPilot(state, 'sting', 6);
  addGnatAtPilot(state, 'armored', -6);
  stepStage(state, {}, ground);
  assert.deepEqual([state.hull, state.hitsTaken, state.invulnerability, state.kills], [initial - 15, 1, 1, 0]);
  for (let i = 0; i < 59; i++) stepStage(state, {}, ground);
  hurtPlayer(state, undefined, undefined, 12);
  assert.equal(state.hull, initial - 15);
  stepStage(state, {}, ground);
  hurtPlayer(state, undefined, undefined, 12);
  assert.equal(state.hull, initial - 27);
  addGnatAtPilot(state, 'sting');
  stepStage(state, {}, ground);
  assert.equal(state.hull, initial - 27);
});
