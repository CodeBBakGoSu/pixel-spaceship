import assert from 'node:assert/strict';
import test from 'node:test';
import { placeWingChip, wingBearing } from '../src/wing-focus-display.ts';
import { selectWingFocus } from '../src/wing-focus.ts';
import { createStage, parseStageOptions } from '../src/stage.ts';
import { makeEnemy } from '../src/stage-enemies.ts';
import { makeAce } from '../src/ace.ts';
import { aceVentPosition } from '../src/wing-combat.ts';
import { bomberMuzzle } from '../src/wing-hardpoints.ts';

function sortie() {
  const s = createStage(parseStageOptions('?autoplay=1&mode=survivors&view=chase'));
  s.enemies = [];
  s.boss = null;
  return s;
}
function aircraft(s, kind, x, z) {
  const enemy = makeEnemy(s, s.player.x + x, s.player.z + z, 1, kind);
  enemy.alt = s.player.altitude;
  s.enemies.push(enemy);
  return enemy;
}

test('an east contact moves to the top edge as the overhead camera turns east', () => {
  const s = sortie();
  s.view = 'overhead';
  const focus = { point: { x: s.player.x + 50, z: s.player.z } };
  assert.equal(wingBearing(s, focus, 0), Math.PI / 2);
  assert.equal(wingBearing(s, focus, Math.PI / 2), 0);
});

test('chase indicates one committed attack from the rear quarter and follows its real counter window', () => {
  const s = sortie();
  const charger = aircraft(s, 'twin-chaser', -20, -50);
  for (let i = 0; i < 150; i++) aircraft(s, 'gnat', 15, -35);
  assert.equal(selectWingFocus(s), null);
  charger.tell = { kind:'charge', started:s.tick, until:s.tick + 55, target:charger };
  const wingman = aircraft(s, 'patrol', -10, -52);
  wingman.formation = {leader:charger.id, side:1};
  wingman.tell = {kind:'gun', started:s.tick, until:s.tick + 30};
  const focus = selectWingFocus(s);
  assert.equal(focus.actorId, charger.id);
  assert.ok(wingBearing(s, focus, 0) < -Math.PI/2);
  delete charger.tell;
  charger.counterUntil = s.tick + 60;
  charger.charge = { phase: 'charging', passed: true, until: s.tick + 12 };
  charger.z = s.player.z + 45;
  assert.equal(selectWingFocus(s, focus.group).phase, 'counter');
  charger.hp = 0;
  assert.equal(selectWingFocus(s).actorId, wingman.id);
  s.paused = true;
  assert.equal(selectWingFocus(s), null);
});

test('idle poles stay quiet, a live pair gets one group and an endangered pilot sees the wake itself', () => {
  const s = sortie();
  const a = aircraft(s, 'electrode', -30, 45), b = aircraft(s, 'electrode', 30, 45);
  for (const pole of [a,b]) pole.wingAttack = { phase:'approach', groupId:a.id, started:s.tick,
    until:s.tick+70, target:{x:pole.x,z:pole.z,alt:pole.alt}, mateId:pole===a?b.id:a.id };
  assert.equal(selectWingFocus(s),null);
  a.wingAttack.phase = b.wingAttack.phase = 'warning';
  assert.equal(selectWingFocus(s).group,a.id);
  const source = aircraft(s,'afterimage',-135,-160);
  const wake = {sourceId:source.id,position:{x:s.player.x,z:s.player.z,alt:s.player.altitude},detonateAt:s.tick+8,until:s.tick+26};
  s.echoWakes = [wake];
  assert.equal(selectWingFocus(s).point,wake.position);
  wake.position.alt += 90;
  assert.equal(selectWingFocus(s).role,'electrode');
});

test('counter sight tracks the exposed Ace vent through a turn and closes on expiry', () => {
  const s = sortie();
  const ace = makeAce(s, s.player.x + 20, s.player.z + 60, () => 35);
  s.boss = ace;
  ace.counterUntil = s.tick + 80;
  const first = selectWingFocus(s);
  assert.equal(first.action,'wing.vent');
  assert.deepEqual(first.point,aceVentPosition(ace));
  ace.yaw += Math.PI/2;
  assert.notDeepEqual(selectWingFocus(s).point,first.point);
  s.tick = ace.counterUntil;
  assert.equal(selectWingFocus(s),null);
});

test('the warning brackets the charging gun as its side, heading and bank change', () => {
  const s = sortie();
  const bomber = aircraft(s, 'bomber', 40, 70);
  bomber.tell = { kind: 'gun', started: s.tick, until: s.tick + 78 };
  for (const side of [-1, 1]) {
    bomber.batterySide = side;
    bomber.yaw += 0.7;
    bomber.bank = side * 0.3;
    const target = selectWingFocus(s);
    assert.equal(target.actorId, bomber.id);
    assert.deepEqual(target.point, bomberMuzzle(bomber, side));
    assert.notEqual(target.point.alt, bomber.alt);
  }
});

test('a fore warning slides beside the combo counter and keeps its place on adjacent frames', () => {
  const field = { x: 8, y: 145, width: 1104, height: 480 };
  const combo = { x: 504, y: 175, width: 112, height: 33 };
  const keyboard = { x: 340, y: 608, width: 460, height: 16 };
  for (const angle of [0.02, 0.025, 0.03]) {
    const chip = placeWingChip(angle, field, [combo, keyboard]);
    assert.equal(chip.y, field.y + 4);
    assert.equal(chip.x, combo.x + combo.width + 3);
  }
});
