import test from 'node:test';
import assert from 'node:assert/strict';
import { altitudeCueTargets } from '../src/altitude-cues.ts';
import { ALTITUDE_CUES } from '../src/data/flight-feel.ts';
import { GNAT } from '../src/data/phases.ts';
import { STEP } from '../src/stage-combat.ts';
import { survivorsGnatAltitudeStep } from '../src/stage-enemies.ts';

const player = { x: 0, z: 0, altitude: 100 };
const hostile = (x, z, alt, extra = {}) => ({ x, z, alt, hp: 1, ...extra });

test('altitudeCueTargets filters, sorts, caps, and marks vertical direction', () => {
  const targets = altitudeCueTargets(player, [
    hostile(0, 100, 140),
    hostile(10, 0, 120),
    hostile(30, 0, 80),
    hostile(0, 5, 100),
    hostile(0, 20, 140, { entry: {} }),
    hostile(0, 20, 130, { hp: 0 }),
    hostile(200, 100, 120),
  ]);
  assert.deepEqual(targets, [
    { x: 10, z: 0, alt: 120, toAlt: 100, above: true },
    { x: 30, z: 0, alt: 80, toAlt: 100, above: false },
    { x: 0, z: 100, alt: 140, toAlt: 100, above: true },
  ]);

  const crowd = Array.from({ length: ALTITUDE_CUES.maxCues + 4 }, (_, index) =>
    hostile(0, 5 + index * 4, 120));
  const capped = altitudeCueTargets(player, crowd);
  assert.equal(capped.length, ALTITUDE_CUES.maxCues);
  assert.ok(capped.every((target, index) => !index || Math.hypot(target.x, target.z, target.alt - player.altitude)
    >= Math.hypot(capped[index - 1].x, capped[index - 1].z, capped[index - 1].alt - player.altitude)));
});

test('altitudeCueTargets includes a live active ace but not an entering or crashed ace', () => {
  assert.deepEqual(altitudeCueTargets(player, [], hostile(0, 30, 130)), [
    { x: 0, z: 30, alt: 130, toAlt: 100, above: true },
  ]);
  assert.equal(altitudeCueTargets(player, [], hostile(0, 30, 130, { entry: {} })).length, 0);
  assert.equal(altitudeCueTargets(player, [], hostile(0, 30, 130, { crashed: true })).length, 0);
});

test('survivors gnats converge on player altitude without violating terrain clearance', () => {
  const floor = 35;
  const minimum = floor + GNAT.clearance;
  for (const start of [60, 140]) {
    let altitude = start;
    const initialGap = Math.abs(100 - altitude);
    for (let i = 0; i < 20; i++) altitude = survivorsGnatAltitudeStep(altitude, 100, floor);
    assert.ok(Math.abs(100 - altitude) < initialGap);
    assert.ok(altitude >= minimum);
  }
  let descending = 100;
  const target = floor + GNAT.clearance + 4;
  while (descending > target) descending = survivorsGnatAltitudeStep(descending, 20, floor);
  assert.equal(descending, target);
  assert.ok(descending >= minimum);
  assert.ok(Math.abs(survivorsGnatAltitudeStep(99, 100, floor) - 99 - GNAT.climbSpeed * STEP) < 1e-9);
});
