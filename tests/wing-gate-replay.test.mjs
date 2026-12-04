import assert from 'node:assert/strict';
import test from 'node:test';
import { createBot } from '../src/bot.ts';
import { angleTo, clamp } from '../src/stage-combat.ts';
import { createStage, parseStageOptions, stepStage } from '../src/stage.ts';
import { World } from '../src/world.ts';

// Fly the same ordinary sortie twice. Only the altitude control after the warning differs.
function flyThroughFirstGate(seed, clearance) {
  const world = new World();
  world.seed = seed;
  const ground = (x, z) => world.height(x, z);
  const state = createStage(parseStageOptions(`?mode=survivors&autoplay=1&view=chase&seed=${seed}`), ground);
  const pilot = createBot('skilled', seed);
  // Keep the pilot airborne through the tougher opening; only the barrier contact is measured.
  state.hull = state.maxHull = 1000;
  let warning, damage = 0, counter;
  const events = {
    wingCue(cue) {
      if (cue.kind === 'barrier-warning' && !warning) {
        const { x, z, altitude, yaw } = state.player;
        warning = { actorId: cue.actorId, tick: cue.tick, x, z, altitude, yaw, hull: state.hull };
      }
      if (cue.kind === 'counter' && cue.actorId === warning?.actorId) counter = cue.tick;
    },
    hit(amount, x, z) {
      const pole = state.enemies.find(enemy => enemy.id === warning?.actorId);
      if (pole && pole.x === x && pole.z === z) damage += amount;
    },
  };
  while (state.tick < 132 * 60 && ['playing', 'draft', 'chest'].includes(state.phase)) {
    let input = { ...pilot(state, ground), toggleView: false };
    const pole = state.enemies.find(enemy => enemy.kind === 'electrode' && enemy.wingAttack?.groupId === enemy.id);
    const mate = pole && state.enemies.find(enemy => enemy.id === pole.wingAttack.mateId);
    if (pole && mate && state.phase === 'playing') {
      const left = pole.entry?.target ?? pole, right = mate.entry?.target ?? mate;
      const p = state.player;
      const dx = (left.x + right.x) / 2 - p.x, dz = (left.z + right.z) / 2 - p.z;
      const ahead = dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw);
      const altitude = (left.alt + right.alt) / 2 + (warning ? clearance : 0);
      input = {
        turn: ahead > 0 ? clamp(angleTo(p.yaw, dx, dz) * 2, -1, 1) : 0,
        climb: clamp((altitude - p.altitude) / 14 - state.climbRate / 42, -1, 1),
      };
    }
    stepStage(state, input, ground, undefined, events);
  }
  assert.equal(state.view, 'chase');
  return { warning, damage, counter };
}

test('a pilot following the same chase route can clear the first live barrier by climbing', () => {
  const level = flyThroughFirstGate(3, 0);
  const climb = flyThroughFirstGate(3, 18);
  assert.ok(level.warning);
  assert.deepEqual(climb.warning, level.warning);
  assert.equal(level.damage, 18);
  assert.equal(level.counter, undefined);
  assert.equal(climb.damage, 0);
  assert.ok(climb.counter > climb.warning.tick);
});
