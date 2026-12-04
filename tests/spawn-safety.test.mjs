import test from 'node:test';
import assert from 'node:assert/strict';
import { createBot } from '../src/bot.ts';
import { scaleTravel } from '../src/data/speed.ts';
import { createStage, parseStageOptions, stepStage } from '../src/stage.ts';
import { World } from '../src/world.ts';

// The compressed Survivors bubble pulls spawns in, but nothing may become live on top of the pilot.
// Twin Chasers are exempt: their scripted charge is meant to finish close.
const SAFE_ACTIVATION = scaleTravel(20);

test('compressed Survivors spawns and re-entries become live outside the pilot safety radius', () => {
  for (const seed of [1, 2, 4]) {
    const world = new World(seed);
    const ground = (x, z) => world.height(x, z);
    const stage = createStage({ ...parseStageOptions('?autoplay=1&mode=survivors'), seed, mobile: false, heat: 0 }, ground);
    const pilot = createBot('average', seed);
    const seen = new Set();
    while (['playing', 'draft', 'chest'].includes(stage.phase) && stage.tick < 160 * 60) {
      stepStage(stage, pilot(stage, ground), ground);
      for (const enemy of stage.enemies) {
        if (seen.has(enemy.id) || enemy.entry || !enemy.hp) continue;
        seen.add(enemy.id);
        if (enemy.kind === 'twin-chaser') continue;
        const distance = Math.hypot(enemy.x - stage.player.x, enemy.z - stage.player.z);
        assert.ok(distance >= SAFE_ACTIVATION, `seed ${seed}: ${enemy.kind} went live ${distance.toFixed(1)} from the pilot`);
      }
    }
    assert.ok(seen.size > 50, `seed ${seed} observed a real opening`);
  }
});
