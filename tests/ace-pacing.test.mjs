import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { ACE, ACE_PHASES } from '../src/data/ace.ts';
import { BOOST_SPEED } from '../src/flight.ts';
import { ROLLS } from '../src/data/roll.ts';
import { advanceAce, makeAce } from '../src/ace.ts';
import { SKIM_BAND } from '../src/bands.ts';
import { aceVulnerable, advanceShots, BANDS, hurtAce, STEP, TICKS_PER_SECOND } from '../src/stage-combat.ts';
import { activeAce, createStage, parseStageOptions, RUN_BOSS_TICK, RUN_END_TICK, stepStage } from '../src/stage.ts';

const ground = () => 0;
const stage = (query = '?mode=survivors&fixture=ace') => createStage(parseStageOptions(query), ground);
const hash = state => createHash('sha256').update(JSON.stringify(state)).digest('hex');

test('the survivor Ace enters at 8:00 and the deadline is still 10:00', () => {
  const state = stage('?mode=survivors&autoplay=1');
  state.tick = RUN_BOSS_TICK - 2;
  stepStage(state, {}, ground);
  assert.equal(state.boss, null);
  stepStage(state, {}, ground);
  const ace = activeAce(state);
  assert.equal(state.tick, 8 * 60 * 60);
  assert.equal(ace.phase, 1);
  assert.ok(ace.entry);
  assert.equal(aceVulnerable(ace), false);
  assert.equal(RUN_END_TICK, 10 * 60 * 60);
});

test('a distant pilot gets a local Ace intercept and cover after leaving the original rally', () => {
  const state = stage('?mode=survivors&autoplay=1');
  const p = state.player;
  Object.assign(p, { x: -4200, z: 2875, yaw: 0 });
  state.rally = { x: 160, z: -128, alt: 125 };
  state.tick = RUN_BOSS_TICK - 1;
  stepStage(state, {}, ground);
  const ace = state.boss;
  const { target, arriveAt } = ace.entry;
  assert.ok(Math.hypot(target.x - p.x, target.z - p.z) <= 760);
  assert.ok(Math.hypot(ace.x - p.x, ace.z - p.z) >= 1280);

  while (state.tick < arriveAt) {
    state.tick++;
    advanceAce(state, ground);
  }
  assert.equal(ace.entry, undefined);
  state.enemies = [];
  hurtAce(state, ace, ace.maxHp * 0.36);
  state.tick++;
  advanceAce(state, ground);
  assert.ok(Math.hypot(ace.x - p.x, ace.z - p.z) <= 780);
  assert.ok(state.enemies.some(enemy => enemy.kind === 'interceptor'));
  assert.ok(state.enemies.some(enemy => enemy.kind === 'gnat'));
  assert.ok(state.enemies.every(enemy => Math.hypot(enemy.x - ace.x, enemy.z - ace.z) < 130));
});

test('the Survivors Ace has the tuned base hull and Legacy keeps 42', () => {
  const state = stage();
  assert.equal(state.boss.hp, ACE.hull.survivors);
  assert.equal(state.boss.maxHp, ACE.hull.survivors);
  const legacy = stage('?mode=legacy&fixture=ace');
  assert.equal(legacy.boss.hp, 42);
});

test('Ace health crosses both phase thresholds and only calls cover once', () => {
  const state = stage(), ace = state.boss;
  ace.tell = null;
  const cues = [];
  const events = { tell(kind) { cues.push(kind); } };
  hurtAce(state, ace, ace.maxHp * 0.36);
  state.tick++;
  advanceAce(state, ground, events);
  assert.equal(ace.phase, 2);
  assert.ok(state.enemies.some(enemy => enemy.kind === 'interceptor'));
  assert.ok(state.enemies.some(enemy => enemy.kind === 'gnat'));
  hurtAce(state, ace, ace.maxHp * 0.35);
  state.tick++;
  advanceAce(state, ground, events);
  assert.equal(ace.phase, 3);
  assert.equal(cues.filter(kind => kind === 'carrier').length, 1);
});

test('Ace can call its cover flight on a late phase transition', () => {
  const state = stage(), ace = state.boss;
  ace.tell = null;
  state.tick = 9 * 60 * 60;
  const cues = [];
  hurtAce(state, ace, ace.maxHp * 0.36);
  state.tick++;
  advanceAce(state, ground, { tell(kind) { cues.push(kind); } });
  assert.equal(ace.phase, 2);
  assert.ok(state.enemies.some(enemy => enemy.kind === 'interceptor'));
  assert.equal(cues.includes('carrier'), true);
});

test('Ace rolls are telegraphed and followed by a punish window', () => {
  const state = stage('?fixture=ace&phase=1&cue=roll'), ace = state.boss;
  assert.equal(ace.tell.kind, 'roll');
  assert.equal(ace.roll, null);
  assert.ok(aceVulnerable(ace));
  state.tick = ace.tell.until - 1;
  advanceAce(state, ground);
  assert.equal(ace.roll, null);
  state.tick++;
  advanceAce(state, ground);
  assert.equal(ace.roll.elapsed, 0);
  assert.equal(aceVulnerable(ace), false);
  const hp = ace.hp;
  hurtAce(state, ace, 10);
  assert.equal(ace.hp, hp);
  for (let i = 0; i < ROLLS.barrel.ticks; i++) {
    state.tick++;
    advanceAce(state, ground);
  }
  assert.equal(ace.roll, null);
  assert.ok(aceVulnerable(ace));
  assert.ok(ace.rollReadyAt > state.tick);
  hurtAce(state, ace, 10);
  assert.ok(ace.hp < hp);
});

test('threatening a tailing Ace starts its roll and rear cues through live flight logic', () => {
  const state = stage('?fixture=ace&cue=tail'), ace = state.boss;
  ace.tail = false;
  ace.rollReadyAt = state.tick;
  state.shots.push({
    kind: 'twin', x: ace.x, z: ace.z + 45, alt: ace.alt, vx: 0, vz: -200, damage: 1,
    life: 1, volley: 1, nearMiss: false, lockId: null,
  });
  const cues = [];
  advanceAce(state, ground, { tell(kind) { cues.push(kind); } });
  assert.deepEqual(cues, ['roll', 'tail']);
  assert.equal(ace.tail, true);
  assert.equal(ace.tell.kind, 'roll');
  assert.equal(ace.roll, null);
});

for (const kind of ['gun', 'missile']) {
  test(`the Ace ${kind} warning precedes its shots by the data interval`, () => {
    const state = stage(`?fixture=ace&phase=2&cue=${kind}`), ace = state.boss;
    assert.equal(ace.tell.until - ace.tell.since, ACE[kind].warningTicks);
    state.tick = ace.tell.until - 1;
    advanceAce(state, ground);
    assert.equal(state.shots.length, 0);
    state.tick++;
    advanceAce(state, ground);
    assert.equal(state.shots.length, kind === 'gun' ? ACE.survivors.gunSpread.length : ACE_PHASES[2].missile.length);
    assert.ok(state.shots.every(shot => shot.kind === 'hostile' &&
      (kind === 'missile') === (shot.hostileKind === 'ace-missile')));
    const expectedSpeed = BOOST_SPEED * ACE[kind].speedScale * ACE.survivors.projectileSpeedScale;
    assert.ok(state.shots.every(shot => Math.abs(Math.hypot(shot.vx, shot.vz, shot.vy ?? 0) - expectedSpeed) < 1e-9));
    assert.ok(state.shots.every(shot => shot.damage === ACE.survivors.shotDamage));
  });
}

test('Ace refire delay uses the Survivors phase interval at Heat 0', () => {
  const state = stage('?fixture=ace&phase=2&cue=gun'), ace = state.boss;
  const fireAt = ace.tell.until;
  state.tick = fireAt;
  advanceAce(state, ground);
  assert.equal(ace.attackAt - fireAt, Math.round(ACE_PHASES[2].fireTicks * ACE.survivors.fireIntervalScale));
});

function salvoPass({ speed = 88, bank = 0, altitudeOffset = 0, phase = 1, kind = 'gun', halo = false } = {}) {
  const state = stage('?mode=survivors&autoplay=1');
  state.tick = RUN_BOSS_TICK;
  const player = state.player;
  Object.assign(player, { x: 0, z: 0, altitude: BANDS[1], yaw: 0, vx: 0, vz: speed });
  state.speed = speed;
  const [x, z] = halo ? [0, 180] : altitudeOffset ? [100, 180] : [160, -120];
  if (halo) state.run.evolutions.pods = 'aegis-halo';
  const ace = state.boss = makeAce(state, x, z, ground);
  Object.assign(ace, {
    alt: player.altitude - altitudeOffset, vx: 0, vz: speed,
    phase, hp: ace.maxHp * [1, 0.52, 0.24][phase - 1],
    attackAt: state.tick, rollReadyAt: Infinity, bandAt: Infinity,
    attacks: kind === 'missile' ? ACE_PHASES[phase].missileEvery - 1 : 0,
  });
  if (!altitudeOffset) ace.reengagement = { phase: 'line', startedAt: state.tick, lineUntil: state.tick + 120, side: 1 };
  advanceAce(state, ground);
  const tell = ace.tell;
  assert.equal(tell?.kind, kind);
  let firedAt;
  const events = { aceTellFired(fired) {
    firedAt = state.tick;
    assert.equal(fired.course.tick, tell.until - ACE.lock.dodgeTicks - 1, 'the predicted course freezes at the visible dodge window');
  } };
  while (state.tick < tell.until + 2 * TICKS_PER_SECOND) {
    state.tick++;
    if (state.tick >= tell.since + 7) player.yaw += bank * STEP;
    player.vx = Math.sin(player.yaw) * speed;
    player.vz = Math.cos(player.yaw) * speed;
    player.x += player.vx * STEP;
    player.z += player.vz * STEP;
    if (ace.tell) advanceAce(state, ground, events);
    advanceShots(state, ground);
  }
  assert.equal(firedAt, tell.until, 'the salvo fires after its full warning');
  return state;
}

test('live Survivors gun salvos intersect a steady pilot at both cruise and boost', () => {
  for (const speed of [88, 155]) assert.equal(salvoPass({ speed }).hitsTaken, 1, `pilot speed ${speed}`);
});

test('the Survivors gun can hit a pilot within lock altitude who is above the flat-shot collision radius', () => {
  assert.equal(salvoPass({ altitudeOffset: 8 }).hitsTaken, 1);
});

test('the last-phase gun can hit a steady pilot while a bank away beats the locked aim', () => {
  assert.equal(salvoPass({ phase: 3 }).hitsTaken, 1);
  assert.equal(salvoPass({ phase: 3, bank: -1.65 }).hitsTaken, 0);
});

test('paired Survivors missiles lead a steady pilot and can be escaped by banking away', () => {
  assert.equal(salvoPass({ phase: 2, kind: 'missile' }).hitsTaken, 1);
  assert.equal(salvoPass({ phase: 2, kind: 'missile', bank: -1.65 }).hitsTaken, 0);
});

test('the Ace can descend on a level pilot through the opening in the Aegis Halo', () => {
  assert.equal(salvoPass({ phase: 3, halo: true }).hitsTaken, 0, 'the halo intercepts a level gun salvo');
  assert.equal(salvoPass({ phase: 3, kind: 'missile', halo: true }).hitsTaken, 1);
});

test('a guided Ace missile travels through the existing same-band parry path', () => {
  const state = stage('?fixture=ace&cue=missile'), ace = state.boss, p = state.player;
  state.tick = ace.tell.until;
  advanceAce(state, ground);
  assert.ok(state.shots[0].hostileKind === 'ace-missile');
  state.shots.length = 1;
  Object.assign(state.shots[0], { x: p.x, z: p.z - 5, vx: 0, vz: 180, alt: p.altitude });
  state.roll = { kind: 'aileron', side: 1, elapsed: 4, altitude: p.altitude };
  const parries = [];
  advanceShots(state, ground, { parry(shot) { parries.push(shot.hostileKind); } });
  assert.deepEqual(parries, ['ace-missile']);
  assert.equal(state.hull, state.maxHull);
  assert.equal(state.shots.length, 0);
});

test('the Ace descends into SKIM and follows the changing terrain while turning', () => {
  const state = stage('?fixture=ace'), ace = state.boss;
  const terrain = (x, z) => 35 + (x + z + 480) * 0.01;
  const open = makeAce(state, ace.x, ace.z);
  state.boss = open;
  open.band = 0;
  open.alt = BANDS[0];
  open.bandAt = state.tick;
  open.tell = null;
  state.player.x += 110;
  state.player.skim = 'land';
  state.player.altitude = terrain(state.player.x, state.player.z) + 14;
  const heading = open.yaw;
  for (let i = 0; i < 120; i++) {
    state.tick++;
    advanceAce(state, terrain);
  }
  assert.equal(open.band, SKIM_BAND);
  const clearance = open.alt - terrain(open.x, open.z);
  assert.ok(clearance >= 10 && clearance <= 18);
  assert.notEqual(open.yaw, heading);
  assert.ok(Math.abs(open.bank) > 0);
});

test('the Ace keeps its own full-bank cruise speed and vertical band-change rate', () => {
  const state = stage('?mode=survivors&t=0');
  const ace = state.boss = makeAce(state, state.player.x - 300, state.player.z, ground);
  Object.assign(ace, { bank: 1.5, bankDrive: 1, yaw: 0, band: 2, alt: 125 });
  advanceAce(state, ground);
  assert.ok(Math.abs(Math.hypot(ace.vx, ace.vz) - 53.508) < 1e-9);
  assert.ok(Math.abs((ace.alt + ace.bankDrop - 125) * 60 - 48) < 1e-9);
});

test('Ace defeat spins the craft down before paying the victory cache', () => {
  const state = stage(), ace = state.boss;
  ace.tell = null;
  hurtAce(state, ace, ace.maxHp);
  stepStage(state, {}, ground);
  assert.equal(ace.defeatedAt, state.tick);
  assert.equal(state.phase, 'playing');
  const altitude = ace.alt, yaw = ace.yaw;
  stepStage(state, { retreat: true }, ground);
  while (state.phase === 'playing') stepStage(state, {}, ground);
  assert.equal(state.phase, 'clear');
  assert.equal(state.summary.aceCache, true);
  assert.ok(state.summary.credits >= 250);
  assert.ok(ace.alt < altitude);
  assert.notEqual(ace.yaw, yaw);
});

test('Ace state hashes repeat with effects observed, with no observers, and across views', () => {
  function replay(view, events) {
    const state = stage(`?mode=survivors&fixture=ace&phase=2&cue=missile&view=${view}`);
    for (let i = 0; i < 640; i++) stepStage(state, { turn: Math.sin(i / 100) / 2, roll: i % 80 === 0 }, ground, undefined, events);
    state.view = state.initialView = 'overhead';
    return state;
  }
  const cues = [], observer = { tell(kind) { cues.push(kind); }, muzzle() {}, impact() {}, graze() {}, roll() {}, parry() {} };
  const observed = replay('cockpit', observer);
  assert.ok(observed.boss.hits || cues.length || observed.hitsTaken);
  assert.equal(hash(observed), hash(replay('overhead')));
  assert.equal(hash(observed), hash(replay('cockpit', observer)));
});
