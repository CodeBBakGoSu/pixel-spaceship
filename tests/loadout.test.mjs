import test from 'node:test';
import assert from 'node:assert/strict';
import { createStage, parseStageOptions, stepStage } from '../src/stage.ts';
import { makeEnemy } from '../src/stage-enemies.ts';
import {
  acquireAndFire, advanceAutoOrdnance, advanceFlares, advanceRearBombs, advanceShots, HIT_WINDOW,
  hurtEnemy, hurtPlayer, openReversal,
} from '../src/stage-combat.ts';
import { advanceSupportWeapons } from '../src/support-weapons.ts';
import { weaponCooldown, weaponDamage } from '../src/loadout.ts';
import { DRAFT_RULES, WEAPONS } from '../src/data/items.ts';
import { STARTER_BUFFS, STARTER_WEAPONS } from '../src/data/meta.ts';
import { REAR_ORDNANCE } from '../src/data/run-balance.ts';
import { scaleTravel } from '../src/data/speed.ts';
import { runStats, runXpCost } from '../src/progression.ts';

const ground = () => 35;
const start = () => createStage(parseStageOptions('?mode=survivors&t=0'), ground);

test('a new phase sortie draws from the five starter weapons and five starter buffs', () => {
  const state = start();
  assert.deepEqual(state.run.weapons, STARTER_WEAPONS);
  assert.deepEqual(state.run.buffs, STARTER_BUFFS);
});

test('Survivors starts at 150 hull and applies rounded, minimum-one damage after defense', () => {
  const state = start();
  assert.deepEqual([state.hull, state.maxHull], [150, 150]);
  state.run.statLevels['stat-def'] = 3;
  const impacts = [];
  hurtPlayer(state, undefined, { hit: damage => impacts.push(damage) }, 12.6);
  assert.equal(state.hull, 140);
  assert.deepEqual(impacts, [10]);
  state.invulnerability = 0;
  state.run.statLevels['stat-def'] = 10;
  const { x, z, altitude } = state.player;
  state.shots.push({ kind: 'hostile', x, z: z + 6, alt: altitude, vx: 0, vz: -480, life: 1,
    damage: 8, volley: 0, nearMiss: false, lockId: null });
  advanceShots(state, ground);
  assert.equal(state.hull, 139);

  const legacy = createStage(parseStageOptions('?mode=legacy&t=0'), ground);
  assert.equal(legacy.maxHull, 8);
  hurtPlayer(legacy, undefined, undefined, 2.6);
  assert.equal(legacy.hull, 8 - 2.6);
});

test('Survivors last-stand mitigation starts at one quarter of maximum hull', () => {
  for (const [hull, rawDamage, expectedDamage] of [[26, 12.6, 10], [25, 12.6, 7], [25, 2, 1]]) {
    const state = start();
    state.maxHull = 100;
    state.hull = hull;
    state.run.statLevels['stat-def'] = 3;
    const impacts = [];
    hurtPlayer(state, undefined, { hit: damage => impacts.push(damage) }, rawDamage);
    assert.equal(state.hull, hull - expectedDamage);
    assert.deepEqual(impacts, [expectedDamage]);
  }
});

test('movement upgrades scale actual airspeed along the same smooth boost curve', () => {
  for (const stacks of [0, 3]) {
    const state = start();
    state.run.statLevels['stat-spd'] = stacks;
    const scale = 1 + stacks * 0.06;
    stepStage(state, {}, ground);
    assert.equal(state.speed, 88 * scale);
    assert.ok(Math.abs(state.player.vz - state.speed) < 1e-9);
    for (let tick = 1; tick <= 60; tick++) {
      const z = state.player.z;
      stepStage(state, { boost: true }, ground);
      const expected = 88 * scale * (1 + 0.8 * (1 - Math.exp(-5 * tick / 60)));
      assert.ok(Math.abs(state.speed - expected) < 1e-8);
      assert.ok(Math.abs((state.player.z - z) * 60 - expected) < 1e-8);
    }
    const held = state.speed;
    for (let tick = 1; tick <= 15; tick++) {
      stepStage(state, {}, ground);
      const expected = 88 * scale + (held - 88 * scale) * Math.exp(-2.4 * tick / 60);
      assert.ok(Math.abs(state.speed - expected) < 1e-8);
    }
    const coasting = state.speed;
    stepStage(state, { boost: true }, ground);
    assert.ok(state.speed > coasting && state.speed < held);
  }
});

test('ATK and ASPD combine with weapon ranks, evolutions, family bonuses and equipment once', () => {
  const state = start();
  state.run.weaponLevels = { twin: 7, pods: 1 };
  state.run.buffLevels.capacitor = 2;
  state.run.evolutions.twin = 'aurora-gatling';
  state.run.statLevels = { 'stat-atk': 2, 'stat-aspd': 2 };
  const { x, z } = state.player;
  state.enemies = [makeEnemy(state, x, z + 90, 1, 'patrol', 0)];
  acquireAndFire(state);
  assert.ok(state.shots.some(shot => shot.kind === 'twin'));
  assert.ok(state.shots.every(shot => Math.abs(shot.damage - 12 * 1.7 * 1.16 * 1.10 * 1.50) < 1e-9));
  assert.equal(state.twinAt, Math.round(30 * 0.82 * 0.88 * 0.88 * 0.80));
});

test('Focus Lens widens the Twin capture angle without changing its altitude path', () => {
  const state = start();
  state.strafeAt = Infinity;
  const enemy = makeEnemy(state, state.player.x + scaleTravel(25), state.player.z + scaleTravel(38.5), 1, 'patrol', 0);
  enemy.alt = state.player.altitude;
  state.enemies = [enemy];
  acquireAndFire(state);
  assert.equal(state.shots.filter(shot => shot.kind === 'twin').length, 0);
  state.run.buffLevels['band-lens'] = 2;
  acquireAndFire(state);
  assert.equal(state.shots.filter(shot => shot.kind === 'twin').length, 1);
});

test('Vector Thrusters increase climb, turn and boost recovery', () => {
  const reference = start();
  const upgraded = start();
  reference.boost = upgraded.boost = 0;
  upgraded.run.buffLevels['vector-thrusters'] = 3;
  const input = { climb: 1, turn: 0.5 };
  stepStage(reference, input, ground);
  stepStage(upgraded, input, ground);
  assert.ok(upgraded.player.altitude > reference.player.altitude);
  assert.ok(upgraded.player.yaw > reference.player.yaw);
  assert.ok(upgraded.boost > reference.boost);
});

test('taking Hull Plating through a real draft raises and repairs hull', () => {
  const state = start();
  state.hull = 1;
  state.daily = true;
  state.run.weaponLevels.twin = 7;
  state.run.weapons = [];
  state.run.buffs = ['hull-plating'];
  state.xp = runXpCost(1);
  stepStage(state, {}, ground);
  const card = state.run.cards.find(card => card.id === 'hull-plating');
  assert.ok(card);
  const { tick, maxHull } = state;
  stepStage(state, { pick: 'hull-plating' }, ground);
  assert.equal(state.tick, tick);
  assert.equal(state.maxHull, maxHull + 15 * card.nextLevel);
  assert.equal(state.hull, 1 + 15 * card.nextLevel);
  assert.equal(state.run.buffLevels['hull-plating'], card.nextLevel);
  assert.equal(runStats(state.run).maxHullBonus, 15 * card.nextLevel);
});

test('Max HP and the last-resort repair card restore 15 hull through the in-game draft', () => {
  for (const id of ['stat-hp', 'repair']) {
    const state = start();
    state.hull = 50;
    state.run.weaponLevels.twin = 7;
    state.run.weaponSlots = 1;
    state.run.buffSlots = 0;
    state.run.statLevels = { 'stat-atk': 15, 'stat-aspd': 11, 'stat-def': 10, 'stat-spd': 6 };
    state.xp = runXpCost(1);
    stepStage(state, {}, ground);
    assert.ok(state.draft.includes(id));
    stepStage(state, { pick: id }, ground);
    assert.equal(state.hull, 65);
    assert.equal(state.maxHull, id === 'stat-hp' ? 165 : 150);
  }
});

test('refueling from a capped draft fills the boost meter without affecting hull', () => {
  const state = start();
  state.hull = 90;
  state.maxHull = 130;
  state.boost = 0;
  state.run.weaponLevels.twin = 7;
  state.run.weaponSlots = 1;
  state.run.buffSlots = 0;
  state.run.statLevels = { 'stat-atk': 15, 'stat-aspd': 11, 'stat-def': 10, 'stat-spd': 6, 'stat-hp': 2 };
  state.xp = runXpCost(1);
  stepStage(state, {}, ground);
  assert.deepEqual(state.draft, ['credits', 'repair', 'refuel']);
  stepStage(state, { pick: 'refuel' }, ground);
  assert.deepEqual([state.boost, state.hull, state.maxHull], [1, 90, 130]);
});

test('run drafts deal only normal +1 cards without risky hull trades', () => {
  for (const hull of [10, 40]) {
    const state = createStage(parseStageOptions('?mode=survivors&t=0&seed=9'), ground);
    state.hull = hull;
    state.xp = runXpCost(1);
    stepStage(state, {}, ground);
    assert.ok(state.run.cards.every(card => card.variant === 'normal' && card.nextLevel === card.currentLevel + 1));
    const pick = state.run.cards.find(card => card.id === 'twin') ?? state.run.cards[0];
    stepStage(state, { pick: pick.id }, ground);
    assert.equal(state.hull, hull);
  }
});

test('Magnet Core expands planar pickup reach across altitude offsets', () => {
  const without = start(), withMagnet = start();
  for (const state of [without, withMagnet]) {
    state.pickups.push(
      { id: 105, x: state.player.x, z: state.player.z + scaleTravel(38), alt: state.player.altitude, xp: 4, born: 0 },
      { id: 106, x: state.player.x, z: state.player.z + scaleTravel(38),
        alt: state.player.altitude + HIT_WINDOW + 1, xp: 4, born: 0 },
    );
  }
  withMagnet.run.buffLevels['magnet-core'] = 2;
  stepStage(without, {}, ground);
  stepStage(withMagnet, {}, ground);
  assert.notEqual(without.pickups[0].pulling, true);
  assert.equal(Boolean(without.pickups[0].capture), false);
  assert.equal(Boolean(withMagnet.pickups[0].capture), true);
  assert.equal(withMagnet.pickups[0].capture.origin.alt, withMagnet.player.altitude);
  assert.equal(Boolean(withMagnet.pickups[1].capture), true);
  assert.equal(withMagnet.pickups[1].capture.origin.alt, withMagnet.player.altitude + HIT_WINDOW + 1);
  assert.ok(withMagnet.pickups[0].capture.arriveAtTick > withMagnet.tick);
});

test('Salvage Beacon carries sub-unit XP across pickups and boosts run credits', () => {
  const state = start();
  state.run.buffLevels['salvage-beacon'] = 3;
  for (let i = 0; i < 10; i++) {
    state.pickups.push({ id: 100 + i, x: state.player.x, z: state.player.z + 1, alt: 125, xp: 1, born: 0 });
  }
  stepStage(state, {}, ground);
  assert.equal(state.salvage, 10);
  // 1.3 beacon x 2 Survivors scale = 2.6 XP each; flooring without the carry would give 20.
  assert.equal(state.xp, 26);
  assert.ok(Math.abs(state.run.credits - 13) < 1e-9);
  assert.ok(state.xpRemainder < 1e-6);
});

test('Overdrive Coil extends a reversal and Capacitor shortens the forward firing cadence', () => {
  const state = start();
  state.run.buffLevels['overdrive-coil'] = 3;
  state.run.buffLevels.capacitor = 3;
  const { x, z } = state.player;
  state.enemies = [makeEnemy(state, x, z + 70, 1, 'patrol', 0)];
  acquireAndFire(state);
  assert.equal(state.twinAt - state.tick, 25);
  state.weaponFireAt['bomb-bay'] = 340;
  state.podsAt = 90;
  state.tick = 30;
  openReversal(state, []);
  assert.equal(state.reversal.until - state.tick, 210);
  assert.equal(state.weaponFireAt['bomb-bay'], 212);
  assert.equal(state.podsAt, 65);
  state.tick = state.reversal.until - 1;
  assert.equal(weaponCooldown(state, 'bomb-bay', 360), 295);
});

test('Fire Control shortens a real Ace lock and crits use only the combat RNG', () => {
  function sequence() {
    const state = createStage(parseStageOptions('?mode=survivors&fixture=boss&seed=21'), ground);
    const ace = state.boss;
    const { x, z, altitude } = state.player;
    Object.assign(ace, { x, z: z + 90, alt: altitude });
    state.run.buffLevels['fire-control'] = 3;
    state.twinAt = Infinity;
    for (let tick = 1; tick <= 12; tick++) {
      acquireAndFire(state);
      assert.equal(state.lock.ready, tick === 12);
    }
    const spawn = state.streams.spawn.rng;
    const enemy = makeEnemy(state, x, z + 60, 1, 'patrol', 0);
    enemy.hp = 100;
    const strikes = [];
    for (let i = 0; i < 35; i++) {
      const hp = enemy.hp;
      hurtEnemy(state, enemy, 1);
      strikes.push(hp - enemy.hp);
    }
    assert.equal(state.streams.spawn.rng, spawn);
    assert.ok(strikes.includes(1) && strikes.includes(2));
    return strikes;
  }
  assert.deepEqual(sequence(), sequence());
});

test('Flare Bay shortens the equipped Phoenix cooldown and extends its burn', () => {
  const state = start();
  state.tick = 1;
  state.run.buffLevels['flare-bay'] = 3;
  state.run.weaponLevels.phoenix = 1;
  advanceAutoOrdnance(state, false);
  assert.equal(state.weaponFireAt.phoenix - state.tick, Math.round(WEAPONS.phoenix.tuning.cooldownTicks * 0.65));
  const [flare] = state.flares;
  const enemy = makeEnemy(state, flare.x, flare.z, 1, 'interceptor', 0);
  state.enemies = [enemy];
  advanceFlares(state, ground);
  assert.equal(enemy.burnUntil - state.tick, 142);
});

test('Ordnance Rack shortens the Bomb Bay cooldown and expands its blast', () => {
  const state = start();
  state.tick = 1;
  state.run.buffLevels['ordnance-rack'] = 3;
  state.run.weaponLevels['bomb-bay'] = 1;
  advanceAutoOrdnance(state, false);
  assert.equal(state.weaponFireAt['bomb-bay'] - state.tick, Math.round(WEAPONS['bomb-bay'].tuning.cooldownTicks * 0.65));
  const bomb = state.rearBombs[0];
  bomb.alt = 75;
  const trigger = makeEnemy(state, bomb.x, bomb.z, 0, 'patrol', 0);
  const edge = makeEnemy(state, bomb.x + scaleTravel(28.5), bomb.z, 0, 'patrol', 0);
  trigger.hp = edge.hp = 10;
  state.enemies = [trigger, edge];
  advanceRearBombs(state, ground);
  assert.equal(edge.hp, 0);
  assert.ok(state.effects.find(effect => effect.kind === 'bomb-blast').radius > scaleTravel(28.5));
});

test('Twin Cannon grows at every rank and the final fan hits flank contacts', () => {
  for (const [i, barrels] of [1, 1, 2, 2, 3, 4, 5].entries()) {
    const state = start();
    const { x, z } = state.player;
    state.run.weaponLevels = { twin: i + 1 };
    state.strafeAt = Infinity;
    const center = makeEnemy(state, x, z + 70, 1, 'patrol', 0);
    const left = makeEnemy(state, x - 16, z + 100, 1, 'patrol', 0);
    const right = makeEnemy(state, x + 16, z + 100, 1, 'patrol', 0);
    state.enemies = [center, left, right];
    for (const enemy of state.enemies) enemy.hp = 12;
    acquireAndFire(state);
    assert.equal(state.shots.length, barrels);
    assert.equal(state.twinAt, weaponCooldown(state, 'twin', WEAPONS.twin.tuning.cooldownTicks));
    assert.ok(state.shots.every(shot => shot.kind === 'twin' && shot.damage === weaponDamage(state, 'twin', WEAPONS.twin.tuning.damage)
      && (shot.tracerScale ?? 1) === (i < 4 ? 1 : 1.3)
      && (shot.pierce?.remaining ?? 1) === (i < 3 ? 1 : i < 6 ? 2 : 3)));
    for (let tick = 0; tick < 15; tick++) advanceShots(state, ground);
    assert.ok(center.hp < 12);
    assert.equal(left.hp < 12, i >= 5);
    assert.equal(right.hp < 12, i >= 5);
  }
});

test('Wing Pods add rear bolts starting at level four and track contacts across altitude', () => {
  const state = start();
  const { x, z } = state.player;
  state.run.weaponLevels = { pods: 4 };
  const target = makeEnemy(state, x - scaleTravel(15), z - scaleTravel(45), 2, 'patrol', 0);
  target.alt = state.player.altitude + 35;
  target.hp = 12;
  state.enemies = [target];
  acquireAndFire(state);
  const pods = state.shots.filter(shot => shot.kind === 'pods');
  assert.equal(pods.length, 3);
  assert.ok(pods.every(shot => shot.vy > 0));
  for (let tick = 0; tick < 15; tick++) advanceShots(state, ground);
  assert.ok(target.hp < 12);
  assert.equal(state.podsAt, weaponCooldown(state, 'pods', WEAPONS.pods.tuning.cooldownTicks));
});

test('Ion Wake makes a vertical damage curtain and level five attracts salvage along it', () => {
  const state = start();
  state.tick = 10;
  const { x, z } = state.player;
  state.run.weaponLevels.ion = 5;
  state.ionWake = [{ x, z: z - scaleTravel(34), alt: 75, until: 100 }, { x, z: z - scaleTravel(60), alt: 180, until: 100 }];
  const inside = makeEnemy(state, x, z - scaleTravel(49), 1, 'interceptor', 0);
  const outside = makeEnemy(state, x + scaleTravel(12), z - scaleTravel(49), 1, 'interceptor', 0);
  const initialHp = inside.hp;
  state.enemies = [inside, outside];
  state.pickups.push({ id: 606, x, z: z - scaleTravel(52), alt: 125, xp: 1, born: 0 });
  advanceSupportWeapons(state);
  assert.ok(inside.hp < initialHp);
  assert.equal(outside.hp, initialHp);
  assert.equal(state.pickups[0].pulling, true);
  const hp = inside.hp;
  advanceSupportWeapons(state);
  assert.equal(inside.hp, hp);
});

test('orbit drones damage same-altitude contacts, block enemy bolts, and shoot at level five', () => {
  const state = start();
  state.run.weaponLevels.drones = 5;
  const { x, z } = state.player;
  const contact = makeEnemy(state, x, z + scaleTravel(18), 1, 'interceptor', 0);
  const initialHp = contact.hp;
  state.enemies = [contact];
  advanceSupportWeapons(state);
  assert.equal(state.orbitDrones.length, 4);
  assert.ok(state.orbitDrones.some(drone => drone.alt > 117));
  assert.ok(contact.hp < initialHp);
  assert.ok(state.shots.some(shot => shot.kind === 'drone-bolt'));
  const bolt = { x, z: z + scaleTravel(32), alt: 125, vx: 0, vz: scaleTravel(-900), life: 2, damage: 2, kind: 'hostile',
    volley: 0, nearMiss: false, lockId: null };
  state.shots.push(bolt);
  advanceShots(state, ground);
  assert.ok(!state.shots.includes(bolt));
  assert.equal(state.hull, state.maxHull);
});

test('Phoenix Flares drop three automatic flares with spreading fire', () => {
  const state = start();
  state.tick = 100;
  state.run.weaponLevels.phoenix = 5;
  advanceAutoOrdnance(state, false);
  assert.equal(state.flares.length, 3);
  assert.equal(state.flares[1].lifeTicks, 180);
  const { x, z, alt } = state.flares[1];
  const first = makeEnemy(state, x, z, 1, 'interceptor', 0);
  const initialHp = first.hp;
  const neighbor = makeEnemy(state, x + 9, z, 1, 'interceptor', 0);
  const above = makeEnemy(state, x, z, 2, 'interceptor', 0);
  state.enemies = [first, neighbor, above];
  advanceFlares(state, ground);
  assert.equal(first.hp, initialHp);
  assert.ok(first.burnNextAt > state.tick);
  assert.equal(neighbor.burnUntil, first.burnUntil);
  assert.equal(above.burnUntil, undefined);
  assert.ok(state.weaponFx.some(fx => fx.kind === 'flare-spread' && Math.abs(fx.from.alt - alt) <= 1));
  state.tick = first.burnNextAt;
  advanceFlares(state, ground);
  assert.ok(first.hp < initialHp);
});

test('Phoenix flares settle, spread burn at level one, and divert only live homing shots', () => {
  const state = start();
  state.run.weaponLevels.phoenix = 1;
  const p = state.player;
  advanceAutoOrdnance(state, false);
  const [flare] = state.flares;
  for (; state.tick <= REAR_ORDNANCE.flare.settleTicks; state.tick++) advanceFlares(state, ground);
  assert.equal(flare.settled, true);
  const { x, z, alt } = flare;
  advanceFlares(state, ground);
  assert.deepEqual([flare.x, flare.z, flare.alt], [x, z, alt]);

  const bolt = { kind: 'hostile', x: x - 8, z: z - 35, alt, vx: 0, vz: 60, life: 2,
    damage: 10, volley: 0, nearMiss: false, lockId: null };
  const missile = { ...bolt, hostileKind: 'ace-missile' };
  state.shots.push(missile, bolt);
  advanceShots(state, ground);
  assert.equal(missile.decoyed, true);
  assert.ok(missile.vx > 0);
  assert.equal(bolt.decoyed, undefined);
  assert.equal(bolt.vx, 0);
  Object.assign(missile, { x, z, alt });
  advanceShots(state, ground);
  assert.ok(!state.shots.includes(missile));
  assert.equal(state.flares[0], flare);

  const hit = Object.assign(makeEnemy(state, x, z, 1), { alt });
  const neighbor = Object.assign(makeEnemy(state, x + 5.5, z, 1), { alt });
  state.enemies.push(hit, neighbor);
  advanceFlares(state, ground);
  assert.ok(hit.burnUntil > state.tick);
  assert.equal(hit.burnUntil, neighbor.burnUntil);
  assert.equal(state.flares.length, 0);

  state.flares.push({ ...flare, born: state.tick - flare.lifeTicks });
  const expired = { ...bolt, x: p.x, z: z - 35, hostileKind: 'ace-missile' };
  state.shots.push(expired);
  advanceShots(state, ground);
  assert.equal(expired.decoyed, undefined);
});

test('Bomb Bay drops one bomb at level three and detonates within its bounded 3D proximity volume', () => {
  const state = start();
  state.tick = 40;
  state.player.altitude = 180;
  state.run.weaponLevels['bomb-bay'] = 3;
  advanceAutoOrdnance(state, false);
  state.tick += 12;
  advanceAutoOrdnance(state, false);
  assert.equal(state.metrics.bombsDropped, 1);
  assert.equal(state.rearBombs.length, 1);
  assert.ok(state.rearBombs.every(bomb => bomb.weapon === 'bomb-bay'));
  const [bomb] = state.rearBombs;
  const low = makeEnemy(state, bomb.x, bomb.z, 1, 'interceptor', 0);
  low.alt = 125;
  low.hp = 10;
  const high = makeEnemy(state, bomb.x + scaleTravel(200), bomb.z, 2, 'interceptor', 0);
  const initialHp = high.hp;
  state.enemies = [low, high];
  advanceRearBombs(state, ground);
  assert.equal(high.hp, initialHp);
  assert.equal(state.rearBombs.length, 1, 'neither target is close enough to trigger the bomb');
  state.tick += 60;
  bomb.alt = 125;
  advanceRearBombs(state, ground);
  assert.equal(low.hp, 0);
  assert.equal(high.hp, initialHp);
});

test('Bomb Bay dropped from SKIM still hits ground turrets below it', () => {
  const state = start();
  state.tick = 40;
  Object.assign(state.player, { altitude: 49, skim: 'water' });
  state.run.weaponLevels['bomb-bay'] = 1;
  advanceAutoOrdnance(state, false);
  const [bomb] = state.rearBombs;
  const turret = Object.assign(makeEnemy(state, bomb.x, bomb.z, 0, 'turret', 0), { alt: 40, entry: 0 });
  const initialHp = turret.hp;
  state.enemies = [turret];
  for (let i = 0; i < 90 && state.rearBombs.length; i++) {
    state.tick++;
    advanceRearBombs(state, ground);
  }
  assert.equal(state.rearBombs.length, 0);
  assert.ok(turret.hp < initialHp);
});

test('headless Heat raises regular armor while leaving the seeded formation unchanged', () => {
  const base = start();
  const hot = createStage({ ...parseStageOptions('?mode=survivors&t=0'), heat: 5 }, ground);
  for (let i = 0; i < 45; i++) {
    stepStage(base, {}, ground);
    stepStage(hot, {}, ground);
  }
  assert.ok(base.enemies.length > 0);
  assert.deepEqual(hot.enemies.map(e => e.entry), base.enemies.map(e => e.entry));
  assert.ok(hot.enemies.every((e, index) => e.hp > base.enemies[index].hp));
});
