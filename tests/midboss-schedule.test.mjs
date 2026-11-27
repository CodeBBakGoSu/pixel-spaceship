import assert from 'node:assert/strict';
import test from 'node:test';
import { createStage, parseStageOptions } from '../src/stage.ts';
import { TICKS_PER_SECOND } from '../src/stage-combat.ts';
import { consumeMidbossCue, finishMidbossEncounter } from '../src/midboss-schedule.ts';

const stage = () => createStage(parseStageOptions('?mode=survivors&t=0'), () => 35);

test('miniboss cues start at the authored combat ticks and settle once', () => {
  const state = stage();
  state.tick = 180 * TICKS_PER_SECOND - 1;
  assert.equal(consumeMidbossCue(state), null);
  state.tick++;
  const first = consumeMidbossCue(state);
  assert.deepEqual(first, {
    id: 'armored-transport', kind: 'midboss', startTick: 180 * TICKS_PER_SECOND,
    maxDurationTicks: 75 * TICKS_PER_SECOND, threatSource: 'midboss:armored-transport',
  });
  assert.equal(consumeMidbossCue(state), null);
  state.tick += 17 * TICKS_PER_SECOND;
  const result = { id: first.id, endedAt: state.tick, outcome: 'defeated' };
  assert.deepEqual(finishMidbossEncounter(state, result), result);
  assert.equal(finishMidbossEncounter(state, result), null);

  state.tick = 390 * TICKS_PER_SECOND;
  const second = consumeMidbossCue(state);
  assert.equal(second?.id, 'escort-commander');
  assert.equal(second?.threatSource, 'midboss:escort-commander');
});

test('an end result outside the cue or actual state tick is rejected', () => {
  const state = stage();
  state.tick = 180 * TICKS_PER_SECOND;
  const cue = consumeMidbossCue(state);
  assert.equal(finishMidbossEncounter(state, { id: cue.id, endedAt: state.tick + 1, outcome: 'escaped' }), null);
  state.tick = cue.startTick + cue.maxDurationTicks + 1;
  assert.equal(finishMidbossEncounter(state, { id: cue.id, endedAt: state.tick, outcome: 'escaped' }), null);
});
