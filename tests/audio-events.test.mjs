import test from 'node:test';
import assert from 'node:assert/strict';
import { bossTick, createStage, parseStageOptions, stepStage } from '../src/stage.ts';
import { makeEnemy } from '../src/stage-enemies.ts';
import { EVOLUTIONS, WEAPON_IDS, WEAPONS } from '../src/data/items.ts';

test('audio observers get the live Ace arrival and enemy destruction without changing the sortie', () => {
  const ground = () => 35;
  const stage = createStage(parseStageOptions('?autoplay=1&mode=survivors&seed=1'), ground);
  stage.tick = bossTick(stage) - 1;
  const pendingKills = [
    makeEnemy(stage, 160, 120, 1, 'gnat'),
    makeEnemy(stage, 200, 120, 1, 'bomber'),
  ];
  pendingKills[1].carrier = 'first-evolution';
  stage.enemies.push(...pendingKills.map(enemy => Object.assign(enemy, { hp: 0, shotDown: true })));
  const silent = structuredClone(stage);
  const cues = [];
  const events = {
    aceArrival: () => cues.push('ace'),
    destroyed: (kind, elite) => cues.push([kind, elite]),
  };
  for (let tick = 0; tick < 2; tick++) {
    stepStage(stage, {}, ground, undefined, events);
    stepStage(silent, {}, ground);
    assert.deepEqual(stage, silent);
  }
  assert.deepEqual(cues, ['ace', ['gnat', false], ['bomber', true]]);
});

test('all ten Survivors weapons report real releases in base and evolved form', () => {
  const ground = () => 35;
  for (const weapon of WEAPON_IDS) for (const evolved of [false, true]) {
    const stage = createStage(parseStageOptions('?mode=survivors&t=0&seed=23'), ground);
    stage.run.weaponLevels = { [weapon]: 7 };
    if (evolved) stage.run.evolutions[weapon] = EVOLUTIONS[weapon].id;
    const player = stage.player;
    const side = weapon === 'pods' ? 34 : 0;
    const ahead = weapon === 'flak' ? WEAPONS.flak.tuning.range
      : weapon === 'arc' || weapon === 'drones' ? 28 : side ? 0 : 80;
    const enemy = makeEnemy(stage, player.x + side, player.z + ahead, 1, 'patrol');
    Object.assign(enemy, { hp: 1000, alt: player.altitude });
    stage.enemies = [enemy];
    const silent = structuredClone(stage);
    const cues = [];
    const events = { weaponFired: (id, upgraded) => cues.push([id, upgraded]) };
    for (let tick = 0; tick < 90 && !cues.length; tick++) {
      stepStage(stage, {}, ground, undefined, events);
      stepStage(silent, {}, ground);
    }
    assert.deepEqual(cues, [[weapon, evolved]]);
    assert.deepEqual(stage, silent);
    if (weapon === 'rail') assert.ok(stage.weaponFx.some(effect => effect.kind === 'rail-beam'));
  }
});

test('Legacy firing keeps the old audio events without emitting Survivors weapon cues', () => {
  const ground = () => 35;
  const stage = createStage(parseStageOptions('?fixture=stack&mode=legacy'), ground);
  stepStage(stage, {}, ground, undefined, {
    weaponFired: () => assert.fail('Legacy fired a Survivors weapon cue'),
  });
  assert.ok(stage.shots.some(shot => shot.kind === 'twin'));
});
