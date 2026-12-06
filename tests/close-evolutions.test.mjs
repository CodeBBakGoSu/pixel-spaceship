import test from 'node:test';
import assert from 'node:assert/strict';
import { scaleClimb, scaleTravel } from '../src/data/speed.ts';
import { CLOSE_EVOLUTIONS } from '../src/data/close-evolutions.ts';
import { WEAPONS } from '../src/data/items.ts';
import { createStage, parseStageOptions, stepStage } from '../src/stage.ts';
import {
  acquireAndFire, advanceAutoOrdnance, advanceFlares, advanceRearBombs, advanceShots, openReversal, STEP, FLARE_GRAVITY,
} from '../src/stage-combat.ts';
import { makeEnemy } from '../src/stage-enemies.ts';
import { advanceSupportWeapons } from '../src/support-weapons.ts';

const sea = () => 35;
const start = () => createStage(parseStageOptions('?mode=survivors&t=0'), sea);

function evolve(state, weapon, id) {
  state.run.weaponLevels[weapon] = 7;
  (state.run.evolutions ??= {})[weapon] = id;
}

function contact(state, x, z, band = 1) {
  const enemy = makeEnemy(state, state.player.x + x, state.player.z + z, band, 'interceptor', 0);
  state.enemies.push(enemy);
  return enemy;
}

test('Aurora Gatling adds continuous-height strafes to the five-bolt fan', () => {
  const state = start();
  evolve(state, 'twin', 'aurora-gatling');
  const high = contact(state, 0, 55);
  const initialHp = high.hp;
  high.alt = state.player.altitude + 18;
  acquireAndFire(state);
  const flat = state.shots.filter(shot => shot.kind === 'twin');
  assert.equal(flat.length, 5);
  assert.ok(flat.every(shot => shot.aurora));
  assert.ok(new Set(flat.map(shot => shot.vx)).size > 1);
  const strafe = state.shots.filter(shot => shot.kind === 'strafe');
  assert.ok(strafe.some(shot => shot.targetAltitude === high.alt));
  assert.ok(strafe.every(shot => shot.aurora));
  for (let tick = 0; tick < 35; tick++) {
    state.tick++;
    advanceShots(state, sea);
  }
  assert.ok(high.hp < initialHp);

});

test('Aurora reversal retains its distinct tracers', () => {
  const state = start();
  evolve(state, 'twin', 'aurora-gatling');
  contact(state, 0, 74);
  openReversal(state, []);
  acquireAndFire(state);
  assert.ok(state.shots.length);
  const twin = state.shots.filter(shot => shot.kind === 'twin');
  assert.ok(twin.length > 0);
  assert.ok(twin.every(shot => shot.reversal && shot.aurora));
});

test('Aegis Halo deals same-height contact damage, replaces pod fire and blocks crossing shots', () => {
  const state = start();
  evolve(state, 'pods', 'aegis-halo');
  const touching = contact(state, scaleTravel(19), 0), otherBand = contact(state, scaleTravel(-19), 0, 2);
  const initialHp = touching.hp;
  const verticalOnly = contact(state, 0, 0);
  verticalOnly.alt = state.player.altitude + CLOSE_EVOLUTIONS.aegis.radius;
  advanceSupportWeapons(state, sea);
  assert.ok(touching.hp < initialHp);
  assert.equal(otherBand.hp, initialHp);
  assert.equal(verticalOnly.hp, initialHp);
  acquireAndFire(state);
  assert.ok(!state.shots.some(shot => shot.kind === 'pods'));
  const p = state.player;
  const bolt = { x: p.x + 55, z: p.z, alt: p.altitude, vx: -3600, vz: 0, life: 2, damage: 2, kind: 'hostile',
    volley: 0, nearMiss: false, lockId: null };
  state.shots.push(bolt);
  advanceShots(state, sea);
  assert.ok(!state.shots.includes(bolt));
  const elevatedBolt = { ...bolt, alt: p.altitude + CLOSE_EVOLUTIONS.aegis.radius, life: 2 };
  state.shots.push(elevatedBolt);
  advanceShots(state, sea);
  assert.ok(state.shots.includes(elevatedBolt));
  assert.equal(state.hull, state.maxHull);
});

test('Plasma Ribbon preserves a six-second wall and pulses in its own band', () => {
  const state = start();
  evolve(state, 'ion', 'plasma-ribbon');
  const near = contact(state, 0, scaleTravel(-9)), above = contact(state, 0, scaleTravel(-9), 2);
  const initialHp = near.hp;
  state.tick = 1;
  advanceSupportWeapons(state, sea);
  assert.equal(state.ionWake[0].until - state.tick, CLOSE_EVOLUTIONS.plasma.lifeTicks);
  const damage = initialHp - near.hp;
  assert.ok(damage > 0);
  assert.equal(above.hp, initialHp);
  advanceSupportWeapons(state, sea);
  assert.equal(near.hp, initialHp - damage);
  state.tick = near.ionReadyAt[0];
  advanceSupportWeapons(state, sea);
  assert.ok(near.hp < initialHp - damage);
});

test('Collector Swarm requests timed salvage capture without moving or collecting the orb itself', () => {
  const state = start();
  evolve(state, 'drones', 'collector-swarm');
  const { x, z } = state.player;
  const pickup = { id: 42, x, z: z + scaleTravel(33), alt: 125, xp: 1, born: 0 };
  state.pickups.push(pickup);
  for (let i = 0; i < 12 && !pickup.pulling; i++) {
    state.tick++;
    advanceSupportWeapons(state, sea);
  }
  assert.equal(state.orbitDrones.length, 6);
  assert.equal(pickup.z, z + scaleTravel(33));
  assert.equal(pickup.collected, undefined);
  stepStage(state, {}, sea);
  assert.ok(pickup.capture);
  assert.equal(state.salvage, 0);
  while (state.tick < pickup.capture.arriveAtTick) stepStage(state, {}, sea);
  assert.equal(state.salvage, 1);
  assert.ok(!state.pickups.includes(pickup));
});

test('Collector Swarm uses its initial drone contact travel time without resetting a capture deadline', () => {
  const ordinary = start(), collector = start();
  for (const state of [ordinary, collector]) {
    state.run.weaponLevels.drones = 3;
    state.run.buffLevels['magnet-core'] = 1;
    state.enemies = [];
  }
  evolve(collector, 'drones', 'collector-swarm');
  const x = ordinary.player.x, z = ordinary.player.z;
  const normalPickup = { id: 43, x, z: z + scaleTravel(24.5), alt: 125, xp: 1, born: 0 };
  const collectorPickup = { ...normalPickup, id: 44 };
  ordinary.pickups.push(normalPickup);
  collector.pickups.push(collectorPickup);

  stepStage(ordinary, {}, sea);
  stepStage(collector, {}, sea);

  assert.ok(normalPickup.capture);
  assert.ok(collectorPickup.capture);
  const droneDistance = Math.min(...collector.orbitDrones.map(drone => Math.hypot(drone.x - collectorPickup.x, drone.z - collectorPickup.z)));
  const expectedTicks = Math.max(1, Math.ceil(Math.max(0, droneDistance - CLOSE_EVOLUTIONS.collector.pickupRange)
    / (CLOSE_EVOLUTIONS.collector.pullSpeed * STEP)));
  assert.equal(collectorPickup.capture.arriveAtTick - collectorPickup.capture.capturedAtTick, expectedTicks);
  assert.ok(collectorPickup.capture.arriveAtTick < normalPickup.capture.arriveAtTick);
  assert.equal(collectorPickup.captureRequestTicks, undefined);

  const deadline = collectorPickup.capture.arriveAtTick;
  for (let i = 0; i < 3; i++) stepStage(collector, {}, sea);
  assert.equal(collectorPickup.capture.arriveAtTick, deadline);
});

test('Phoenix firebird scales per-tick ascent and descent, falling when no target remains', () => {
  for (const direction of [-1, 1]) {
    const state = start();
    evolve(state, 'phoenix', 'phoenix-rising');
    const target = contact(state, 0, -60, direction < 0 ? 0 : 1);
    advanceAutoOrdnance(state, false);
    const flare = state.flares[0];
    flare.alt = target.alt - direction * 20;
    const altitude = flare.alt;
    advanceFlares(state, sea);
    assert.ok(Math.abs(flare.alt - altitude - direction * scaleClimb(28) * STEP) < 1e-9);
    target.hp = 0;
    const vy = flare.vy;
    advanceFlares(state, sea);
    assert.ok(Math.abs(flare.vy - (vy - FLARE_GRAVITY * STEP)) < 1e-9);
  }
});

test('Phoenix Rising steers its automatic firebird', () => {
  const state = start();
  evolve(state, 'phoenix', 'phoenix-rising');
  contact(state, scaleTravel(18), scaleTravel(-35));
  advanceAutoOrdnance(state, false);
  const flare = state.flares[0];
  assert.ok(flare.phoenix);
  advanceFlares(state, sea);
  assert.ok(flare.vx > 0);
});

test('Carpet Annihilator deploys five collinear automatic bombs', () => {
  const state = start();
  evolve(state, 'bomb-bay', 'carpet-annihilator');
  state.player.yaw = 0.7;
  advanceAutoOrdnance(state, false);
  assert.equal(state.rearBombs.length, 5);
  assert.ok(state.rearBombs.every(bomb => bomb.carpet && bomb.born === state.tick));
  const p = state.player;
  assert.ok(state.rearBombs.every(bomb => Math.abs((bomb.x - p.x) * Math.cos(p.yaw) - (bomb.z - p.z) * Math.sin(p.yaw)) < 1e-9));
  assert.equal(new Set(state.rearBombs.map(bomb => bomb.z)).size, 5);
  assert.equal(state.metrics.bombsDropped, 5);
  assert.equal(state.nextBayDrop, null);
});

test('three ballistic weapons give ordinary Twin and Pod bolts one additional pierce', () => {
  const state = start();
  Object.assign(state.run.weaponLevels, { twin: 5, pods: 1, flak: 1 });
  contact(state, 0, 65);
  contact(state, 35, 5);
  acquireAndFire(state);
  assert.ok(state.shots.some(shot => shot.kind === 'twin' && shot.pierce?.remaining === 3));
  assert.ok(state.shots.some(shot => shot.kind === 'pods' && shot.pierce?.remaining === 2));
});

test('three ordnance weapons increase the automatic bomb blast radius', () => {
  const state = start();
  Object.assign(state.run.weaponLevels, { seeker: 1, phoenix: 1, 'bomb-bay': 1 });
  state.player.altitude = 180;
  advanceAutoOrdnance(state, false);
  state.rearBombs[0].alt = 125;
  contact(state, 0, 0);
  advanceRearBombs(state, sea);
  const blast = state.effects.find(effect => effect.kind === 'bomb-blast');
  assert.ok(Math.abs(blast.radius - WEAPONS['bomb-bay'].tuning.radius[0] * 1.2) < 1e-8);
});
