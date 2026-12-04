import assert from 'node:assert/strict';
import test from 'node:test';
import { makeAce, advanceAce } from '../src/ace.ts';
import { launchWing, advanceWingEncounters } from '../src/wing-encounters.ts';
import { aceVentPosition, advanceElectrode, advanceAfterimage, advanceEchoWakes } from '../src/wing-combat.ts';
import { bomberMuzzle } from '../src/wing-hardpoints.ts';
import { advanceEnemies, makeEnemy } from '../src/stage-enemies.ts';
import { advanceShots } from '../src/stage-combat.ts';
import { setWingObserver } from '../src/hostile-events.ts';
import { createStage, parseStageOptions, stepStage } from '../src/stage.ts';
const ground = () => 0;

function stage(second = 0) {
  const s = createStage(parseStageOptions('?mode=survivors&t=0&seed=51'), ground);
  s.tick = second * 60;
  Object.assign(s.player, { x: 0, z: 0, altitude: 125, yaw: 0, vx: 0, vz: 88 });
  return s;
}

function arrive(s, wing) {
  s.tick = Math.max(...wing.map(e => e.entry.arriveAt)) + 10;
  for (const e of wing) {
    Object.assign(e, e.entry.target);
    delete e.entry;
  }
}

function bolt(x, z, alt, vx, vz, damage = 30) {
  return { kind: 'twin', x, z, alt, vx, vz, damage, life: 1, volley: 1, nearMiss: false, lockId: null };
}

test('the early shield reserves a seat with a fly-out even when the coast is full', () => {
  const s = stage(29);
  s.enemies = Array.from({ length: 9 }, (_, i) => makeEnemy(s, 75, 60 - i * 25, 1, 'patrol'));
  advanceWingEncounters(s, ground);
  assert.equal(s.enemies.filter(e => e.leaveAt).length, 1);
  for (const e of s.enemies)
    e.shotAt = Infinity;
  const reserved = s.enemies.find(e => e.leaveAt);
  s.tick = reserved.leaveAt - 1;
  stepStage(s, {}, ground);
  assert.equal(s.enemies.some(e => e === reserved), false);
  assert.equal(s.enemies.filter(e => e.packId && e.kind === 'aegis').length, 1);
});

test('front plating protects the charging bomber even from a piercing twin, a flank interrupts before the volley', () => {
  const s = stage(245);
  const wing = launchWing(s, 'screen', ground);
  arrive(s, wing);
  const [shield, bomber] = wing;
  const cues = [];
  const events = { wingCue: c => cues.push(c) };
  setWingObserver(s, events.wingCue);
  Object.assign(s.player, { x: bomber.x, z: bomber.z - 150, altitude: bomber.alt });
  bomber.shotAt = s.tick + 78;
  advanceEnemies(s, ground, events);
  assert.equal(cues.find(c => c.kind === 'bomber-charge')?.actorId, bomber.id);
  const frontHp = bomber.hp;
  const gun = bolt(shield.x - 1, shield.z - 30, shield.alt, 0, 8000, 999);
  gun.pierce = { remaining: 5, hits: [] };
  s.shots = [gun];
  advanceShots(s, ground, events);
  assert.equal(bomber.hp, frontHp);
  assert.equal(shield.hp, shield.maxHp);
  assert.equal(s.shots.length, 0);
  assert.equal(cues.at(-1).kind, 'shield');
  assert.ok(Math.abs(cues.at(-1).position.z - shield.z) > 6);
  s.shots = [bolt(bomber.x + 25, bomber.z, bomber.alt, -3000, 0, 99999)];
  advanceShots(s, ground, events);
  assert.equal(bomber.shotDown, true);
  assert.ok(cues.at(-1).position.x > bomber.x);
  s.tick = bomber.tell.until;
  advanceEnemies(s, ground, events);
  assert.equal(cues.some(c => c.kind === 'bomber-volley'), false);
});

test('a bomber warns and fires from the same banked model hardpoint on each side', () => {
  const s = stage(51);
  const [bomber] = launchWing(s, 'battery', ground);
  arrive(s, [bomber]);
  const seen = [];
  const events = {
    wingCue(cue) {
      if (cue.kind === 'bomber-charge' || cue.kind === 'bomber-volley') {
        assert.deepEqual(cue.position, bomberMuzzle(bomber, bomber.batterySide));
        seen.push(cue.kind);
      }
    },
    muzzle(shot, _shape, x, z, alt) {
      assert.deepEqual({ x, z, alt }, bomberMuzzle(bomber, bomber.batterySide));
      assert.deepEqual({ x: shot.x, z: shot.z, alt: shot.alt }, { x, z, alt });
      assert.equal(shot.sourceId, bomber.id);
    },
  };
  for (const side of [1, -1]) {
    Object.assign(s.player, { x: bomber.x + 75, z: bomber.z, altitude: bomber.alt });
    bomber.shotAt = s.tick + 78;
    advanceEnemies(s, ground, events);
    assert.equal(bomber.batterySide, side);
    s.tick = bomber.tell.until;
    advanceEnemies(s, ground, events);
    assert.equal(s.shots.length, 3);
    s.shots.length = 0;
    s.tick = bomber.shotAt;
  }
  assert.deepEqual(seen, ['bomber-charge', 'bomber-volley', 'bomber-charge', 'bomber-volley']);
});

test('an electrode pair has one warned beam with two exits: climb through, or break a pole', () => {
  function gate() {
    const s = stage(125), wing = launchWing(s, 'barrier', ground);
    const eventsSeen = [];
    const events = { wingCue: e => eventsSeen.push(e) };
    arrive(s, wing);
    const [left, right] = wing;
    for (const pole of wing)
      advanceElectrode(s, pole, ground, events);
    assert.equal(eventsSeen.filter(e => e.kind === 'barrier-warning').length, 1);
    assert.equal(left.wingAttack.phase, 'warning');
    s.player.x = (left.x + right.x) / 2;
    s.player.z = (left.z + right.z) / 2;
    s.tick = left.wingAttack.until - 1;
    advanceElectrode(s, left, ground, events);
    assert.equal(s.hull, 150);
    return { s, left, right, events };
  }
  const headOn = gate();
  headOn.s.tick++;
  advanceElectrode(headOn.s, headOn.left, ground, headOn.events);
  assert.ok(headOn.s.hull < 150);
  const high = gate();
  high.s.tick++;
  high.s.player.z += 3;
  high.s.player.altitude += 23;
  advanceElectrode(high.s, high.left, ground, high.events);
  assert.equal(high.s.hull, 150);
  assert.ok(high.left.counterUntil > high.s.tick);
  const split = gate();
  split.left.hp = 0;
  split.s.tick++;
  advanceElectrode(split.s, split.right, ground, split.events);
  assert.equal(split.right.wingAttack.phase, 'recover');
  assert.ok(split.right.counterUntil > split.s.tick);
  assert.equal(split.s.hull, 150);
});

test('the afterimage track stays at its actual drop points; the delayed blast and side dodge have different outcomes', () => {
  const s = stage(201), [e] = launchWing(s, 'wake', ground);
  arrive(s, [e]);
  advanceAfterimage(s, e, ground);
  assert.equal(e.wingAttack.phase, 'warning');
  const fireTick = e.wingAttack.until;
  s.tick = fireTick;
  advanceAfterimage(s, e, ground);
  const wake = s.echoWakes[0], drop = { ...wake.position };
  for (let t = 1; t < 42; t++) {
    s.tick++;
    advanceAfterimage(s, e, ground);
  }
  assert.deepEqual(wake.position, drop);
  assert.ok(Math.hypot(e.x - drop.x, e.z - drop.z) > 40);
  s.player.x = drop.x;
  s.player.z = drop.z;
  s.player.altitude = drop.alt;
  s.tick = wake.detonateAt - 1;
  advanceEchoWakes(s);
  assert.equal(s.hull, 150);
  s.tick++;
  advanceEchoWakes(s);
  assert.ok(s.hull < 150);
  s.tick = s.echoWakes[1].detonateAt;
  const next = s.echoWakes[1].position;
  Object.assign(s.player, { x: next.x + 35, z: next.z, altitude: next.alt });
  s.lastHitTick = -999;
  s.invulnerability = 0;
  const hp = s.hull;
  advanceEchoWakes(s);
  assert.equal(s.hull, hp);
  assert.ok(e.counterUntil > s.tick);
});

test('a roll within an active dash rewards its source; timed departures give no breach reward', () => {
  const s = stage(376), [actor] = launchWing(s, 'rush', ground);
  arrive(s, s.enemies);
  s.enemies = [actor];
  s.wingBeat = { second: 376, groupId: actor.id };
  Object.assign(actor, { x: 0, z: 4, yaw: 0, vx: 0, vz: 170, flightSpeed: 170,
    charge: { phase: 'charging', yaw: 0, target: { x: 0, z: 110 }, until: s.tick + 90, closest: 2 } });
  s.roll = { kind: 'aileron', side: 1, elapsed: 2, altitude: 125 };
  const cues = [];
  advanceEnemies(s, ground, { wingCue: e => cues.push(e) });
  assert.deepEqual(cues.filter(e => e.kind === 'charge-pass' || e.kind === 'counter').map(e => [e.kind, e.actorId]), [['charge-pass', actor.id], ['counter', actor.id]]);
  assert.ok(s.swarmBreakUntil > s.tick);
  const expired = stage(376);
  advanceWingEncounters(expired, ground);
  expired.enemies = [];
  expired.tick += 18 * 60;
  advanceWingEncounters(expired, ground);
  assert.equal(expired.swarmBreakUntil, undefined);
});

test('breaking a real Ace lock exposes a hittable rear vent and does not amplify a nose impact', () => {
  const s = stage(500);
  const ace = makeAce(s, 0, 100, ground);
  s.boss = ace;
  Object.assign(ace, { yaw: Math.PI, alt: 125, attackAt: s.tick + 120 });
  ace.tell = { kind: 'missile', since: s.tick - 49, until: s.tick + 3, x: 0, z: 0, alt: 125,
    course: { tick: s.tick, position: { x: 0, z: 0, alt: 125 }, velocity: { x: 0, z: 88, alt: 0 } } };
  s.player.altitude = 155;
  advanceAce(s, ground);
  assert.equal(ace.tell, null);
  assert.ok(ace.counterUntil > s.tick);
  Object.assign(ace, { yaw: 0, x: 0, z: 0, alt: 125 });
  const vent = aceVentPosition(ace);
  s.shots = [bolt(0, 25, 125, 0, -3000, 10)];
  advanceShots(s, ground);
  const noseDamage = ace.maxHp - ace.hp;
  assert.equal(ace.ventHits, undefined);
  const hp = ace.hp;
  s.shots = [bolt(0, -25, vent.alt, 0, 3000, 10)];
  advanceShots(s, ground);
  assert.equal(ace.ventHits, 1);
  assert.ok(hp - ace.hp > noseDamage);
});
