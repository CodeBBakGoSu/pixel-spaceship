import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAce } from '../src/ace.ts';
import { BANDS } from '../src/bands.ts';
import { DRAFT_RULES, WEAPON_IDS, WEAPONS } from '../src/data/items.ts';
import { PLAYER_SHOT_LIMIT, REAR_ORDNANCE } from '../src/data/run-balance.ts';
import { weaponCooldown, weaponDamage } from '../src/loadout.ts';
import { advanceRangedWeapons } from '../src/ranged-weapons.ts';
import { acquireAndFire, advanceAutoOrdnance, advanceRearBombs, advanceShots, STEP } from '../src/stage-combat.ts';
import { advanceEnemies, makeEnemy } from '../src/stage-enemies.ts';
import { createStage, parseStageOptions } from '../src/stage.ts';
import { advanceSupportWeapons } from '../src/support-weapons.ts';

const ground = () => 35;
const [low, mid, high] = BANDS;
const levels = [1, 2, 3, 4, 5, 6, 7];
const start = (weapon, level) => {
  const state = createStage(parseStageOptions('?mode=survivors&t=0'), ground);
  state.run.weaponLevels = { [weapon]: level };
  Object.assign(state.player, { x: 0, z: 0, altitude: mid, yaw: 0 });
  return state;
};
const spawn = (state, x, z, alt = mid) => {
  const target = makeEnemy(state, x, z, 1, 'patrol', alt - mid);
  target.hp = 100;
  state.enemies.push(target);
  return target;
};

test('every indexed weapon tune comfortably supports ranks one through seven', () => {
  assert.equal(DRAFT_RULES.maxWeaponLevel, 7);
  for (const id of WEAPON_IDS) {
    for (const [key, values] of Object.entries(WEAPONS[id].tuning)) {
      if (Array.isArray(values)) assert.equal(values.length, 7, `${id}.${key}`);
    }
  }
});

test('every weapon has a rescaled Lv1 hit and meaningful damage growth', () => {
  const bases = { twin: 12, pods: 5.2, seeker: 8, rail: 24, flak: 18, ion: 9, drones: 10, phoenix: 9, 'bomb-bay': 30, arc: 14 };
  for (const [id, base] of Object.entries(bases)) {
    const tuning = WEAPONS[id].tuning;
    assert.equal(tuning.damage, base, id);
    assert.equal(tuning.damageScale[0], 1, id);
    assert.equal(tuning.cooldownScale[0], 1, id);
    assert.ok(weaponDamage(start(id, 7), id, base) >= base * 1.5, id);
  }
  const twin = WEAPONS.twin.tuning;
  assert.deepEqual(levels.map(level => weaponDamage(start('twin', level), 'twin', twin.damage)).map(Math.round), [12, 15, 15, 15, 17, 17, 20]);
  assert.deepEqual(levels.map(level => weaponCooldown(start('twin', level), 'twin', twin.cooldownTicks)), [30, 30, 30, 26, 26, 26, 25]);
});

test('starter Twin fires one 12-damage bolt every 30 ticks, taking three hits for a Gnat and five for a patrol', () => {
  for (const [kind, hp, volleys] of [['gnat', 26, 3], ['patrol', 60, 5]]) {
    const state = start('twin', 1);
    const target = makeEnemy(state, 0, 100, 1, kind, 0);
    state.enemies.push(target);
    assert.equal(target.hp, hp);
    for (let volley = 1; volley <= volleys; volley++) {
      acquireAndFire(state);
      assert.deepEqual(state.shots.map(shot => [shot.kind, shot.damage]), [['twin', 12]]);
      assert.equal(state.twinAt - state.tick, 30);
      for (let tick = 0; tick < 30; tick++) {
        advanceShots(state, ground);
        state.tick++;
      }
      assert.equal(target.hp, Math.max(0, hp - volley * 12));
    }
  }
});

test('each weapon can tune high-rank damage and cooldown without changing Lv1 or Legacy', () => {
  const legacy = createStage(parseStageOptions('?mode=legacy&t=0'), ground);
  for (const id of WEAPON_IDS) {
    const { damageScale, cooldownScale } = WEAPONS[id].tuning;
    const previous = [damageScale[6], cooldownScale[6]];
    try {
      damageScale[6] = 1.5;
      cooldownScale[6] = 0.75;
      for (const [state, damage, cooldown] of [[legacy, 4, 20], [start(id, 1), 4, 20], [start(id, 7), 6, 15]]) {
        assert.equal(weaponDamage(state, id, 4), damage, id);
        assert.equal(weaponCooldown(state, id, 20), cooldown, id);
      }
    } finally {
      [damageScale[6], cooldownScale[6]] = previous;
    }
  }
});

test('a rank-seven Twin fan keeps three shots aimed at its distant primary target', () => {
  for (const evolved of [false, true]) {
    const state = start('twin', 7);
    if (evolved) state.run.evolutions.twin = 'aurora-gatling';
    const target = spawn(state, 0, 150);
    target.hp = 300;
    acquireAndFire(state);
    assert.equal(state.shots.length, 5);
    for (; state.tick < 37; state.tick++) advanceShots(state, ground);
    const centralShots = WEAPONS.twin.tuning.barrels[6] - 2;
    assert.ok(Math.abs(target.hp - (300 - centralShots * weaponDamage(state, 'twin', WEAPONS.twin.tuning.damage))) < 1e-9);
  }
});

test('Wing Pods widen acquisition and scale each flank and rear volley independently', () => {
  const totals = [2, 4, 4, 5, 7, 7, 8];
  for (const level of levels) {
    const state = start('pods', level);
    spawn(state, -65, -12);
    spawn(state, 65, -12);
    spawn(state, 0, -80);
    acquireAndFire(state);
    assert.equal(state.shots.length, totals[level - 1]);
    assert.ok(state.shots.every(shot => (shot.pierce?.remaining ?? 1) === (level >= 6 ? 2 : 1)));
    assert.ok(state.podsAt < 43);
  }
  for (const rank of [3, 7]) {
    const { range } = WEAPONS.pods.tuning;
    const distance = (range[rank - 2] + range[rank - 1]) / 2;
    for (const level of [rank - 1, rank]) {
      const state = start('pods', level);
      const far = spawn(state, distance, 0);
      acquireAndFire(state);
      for (let tick = 0; tick < 22; tick++) advanceShots(state, ground);
      assert.equal(far.hp < 100, level >= rank);
    }
  }
});

test('Seeker counts and blast radii rise at separate ranks', () => {
  for (const level of levels) {
    const state = start('seeker', level);
    spawn(state, 0, 80);
    advanceRangedWeapons(state, ground);
    assert.equal(state.shots.length, [3, 4, 4, 5, 6, 6, 8][level - 1]);
    assert.ok(state.shots.every(shot => shot.radius === WEAPONS.seeker.tuning.radius[level - 1]));
  }
});

test('Rail adds width and reach with a delayed pulse and a timed damaging afterglow', () => {
  for (const level of levels) {
    const state = start('rail', level);
    spawn(state, 0, 80, low);
    spawn(state, 0, 80, mid);
    spawn(state, 0, 80, high);
    advanceRangedWeapons(state, ground);
    state.tick = 54;
    advanceRangedWeapons(state, ground);
    const beams = state.weaponFx.filter(fx => fx.kind === 'rail-beam');
    assert.deepEqual(beams.map(fx => fx.from.alt), [mid]);
    assert.ok(beams.every(fx => fx.radius === (level === 1 ? 6 : level < 7 ? 9 : 12)
      && fx.to.z === (level < 4 ? 260 : 320)));
    assert.equal(state.railRepeatAt, level < 6 ? undefined : 72);
    const newTarget = spawn(state, 0, 90);
    state.tick = 55;
    advanceRangedWeapons(state, ground);
    assert.equal(newTarget.hp < 100, level === 7);
    const hp = newTarget.hp;
    state.tick = 71;
    advanceRangedWeapons(state, ground);
    assert.equal(newTarget.hp, hp, 'one lingering application per target before the echo');
    state.tick = 72;
    advanceRangedWeapons(state, ground);
    assert.equal(newTarget.hp < hp, level >= 6);
    assert.ok(state.weaponFx.filter(fx => fx.kind === 'rail-glow').every(fx => [84, 102].includes(fx.until)));
  }
});

test('Flak separates shell count, burst radius, and fragments without exceeding the player shot budget', () => {
  for (const level of levels) {
    const state = start('flak', level);
    spawn(state, 0, 115);
    advanceRangedWeapons(state, ground);
    const count = [1, 1, 2, 2, 2, 3, 3][level - 1];
    const fragments = level < 4 ? 0 : level < 7 ? 6 : 12;
    assert.equal(state.shots.length, count);
    assert.ok(state.shots.every(shot => shot.fragmentCount === fragments
      && shot.radius === (level < 2 ? 32 : level < 5 ? 37 : 42)));
    if (level === 7) {
      for (let i = 0; i < PLAYER_SHOT_LIMIT - 5; i++) state.shots.push({
        kind: 'twin', x: 1, z: -1000, alt: mid, vx: 0, vz: 1,
        life: 5, volley: 0, nearMiss: false, lockId: null, damage: 0,
      });
    }
    for (; state.tick <= 35 && state.shots.some(shot => shot.kind === 'flak-shell'); state.tick++) advanceShots(state, ground);
    const shards = state.shots.filter(shot => shot.kind === 'flak-shard');
    if (level < 7) assert.equal(shards.length, count * fragments);
    else assert.ok(shards.length > 0 && state.shots.length <= PLAYER_SHOT_LIMIT);
  }
});

test('Ion Wake has separate lanes and levels widen hits, extend life, and pull salvage', () => {
  for (const level of levels) {
    const state = start('ion', level);
    const atWideEdge = spawn(state, 20, -18);
    state.pickups = [{ id: 501, x: 12, z: -18, alt: mid, xp: 1, born: 0 }];
    advanceSupportWeapons(state, ground);
    assert.equal(state.ionWake.length, level < 4 ? 1 : level < 7 ? 2 : 3);
    assert.ok(state.ionWake.every(mote => mote.until === (level < 2 ? 180 : 240)));
    assert.equal(atWideEdge.hp < 100, level >= 4);
    assert.equal(!!state.pickups[0].pulling, level >= 5);
    if (level >= 4) assert.deepEqual(state.ionWake.filter(mote => mote.lane).map(mote => mote.x), [-12, 12]);
  }
});

test('Ion Wake tracks independent overlapping lane hits on enemies and the Ace', () => {
  const state = start('ion', 7);
  const enemy = spawn(state, -20, -18);
  const ace = state.boss = makeAce(state, -20, -18, ground);
  const baseDamage = weaponDamage(state, 'ion', WEAPONS.ion.tuning.damage);
  const cooldown = weaponCooldown(state, 'ion', WEAPONS.ion.tuning.hitCooldownTicks);
  const expectHits = count => {
    assert.ok(Math.abs(enemy.hp - (100 - count * baseDamage)) < 1e-9);
    assert.ok(Math.abs(ace.hp - (ace.maxHp - count * baseDamage)) < 1e-9);
  };
  advanceSupportWeapons(state, ground);
  expectHits(1);

  state.tick = 1;
  enemy.x = ace.x = 0;
  advanceSupportWeapons(state, ground);
  expectHits(3);
  advanceSupportWeapons(state, ground);
  expectHits(3);

  state.tick = cooldown;
  advanceSupportWeapons(state, ground);
  expectHits(4);
  state.tick++;
  advanceSupportWeapons(state, ground);
  expectHits(6);
});

test('Orbit Drones remain independent, gain their own ranged fire, and split into two rings', () => {
  for (const level of levels) {
    const state = start('drones', level);
    spawn(state, 0, 46);
    advanceSupportWeapons(state, ground);
    assert.equal(state.orbitDrones.length, [2, 3, 3, 4, 4, 5, 6][level - 1]);
    const radii = new Set(state.orbitDrones.map(drone => Math.round(Math.hypot(drone.x, drone.z))));
    assert.deepEqual([...radii], level < 3 ? [28] : level < 7 ? [36] : [36, 26]);
    assert.equal(state.shots.some(shot => shot.kind === 'drone-bolt'), level >= 5);
  }
});

test('Phoenix gains flares and burn spread while Bomb Bay gains impact radius and stagger', () => {
  for (const level of levels) {
    const phoenix = start('phoenix', level);
    advanceAutoOrdnance(phoenix, false);
    assert.equal(phoenix.flares.length, [1, 1, 2, 2, 3, 3, 4][level - 1]);
    assert.ok(phoenix.flares.every(flare => flare.lifeTicks === (level < 2 ? 120 : 180)
      && flare.spread === WEAPONS.phoenix.tuning.burnRadius[level - 1]));
    const bay = start('bomb-bay', level);
    advanceAutoOrdnance(bay, false);
    assert.equal(bay.rearBombs.length, 1);
    const [bomb] = bay.rearBombs;
    assert.equal(bomb.radius, WEAPONS['bomb-bay'].tuning.radius[level - 1]);
    const target = spawn(bay, 5, 0);
    const outside = spawn(bay, bomb.radius + 2, 0);
    bay.shots = [
      { kind: 'hostile', x: outside.x, z: 0, alt: mid, life: 1 },
      { kind: 'hostile', x: outside.x, z: 0, alt: mid + 80, life: 1 },
      { kind: 'twin', x: outside.x, z: 0, alt: mid, life: 1 },
    ];
    advanceRearBombs(bay, ground);
    assert.equal(target.hp, 100 - bomb.damage);
    assert.equal(outside.hp, 100);
    assert.deepEqual(bay.shots.map(shot => [shot.kind, shot.alt]), [['hostile', mid + 80], ['twin', mid]]);
    const tuning = level < 6 ? REAR_ORDNANCE.bomb.stagger : REAR_ORDNANCE.bomb.shockwave;
    assert.equal(target.bombStagger.until, bay.tick + tuning.ticks);
    assert.equal(target.bombStagger.x, tuning.speed);
    const blast = bay.effects.find(effect => effect.kind === 'bomb-blast');
    assert.equal(blast.staggerTicks, tuning.ticks);
    assert.ok(blast.clearRadius > blast.radius);
    bay.tick++;
    advanceEnemies(bay, ground);
    assert.equal(target.x, 5 + tuning.speed * STEP);
    advanceRearBombs(bay, ground);
    assert.equal(target.hp, 100 - bomb.damage);
    assert.ok(!bay.weaponFx.some(fx => fx.kind === 'ground-fire'));
  }
});

test('Ion wake slows a passing flyer until the status expires', () => {
  const state = start('ion', 1);
  const tuning = WEAPONS.ion.tuning;
  const enemy = makeEnemy(state, 0, -tuning.trailOffset, 1, 'gnat', 0);
  Object.assign(enemy, { hp: 100, vx: 0, vz: 60 });
  state.enemies.push(enemy);
  advanceSupportWeapons(state, ground);
  assert.equal(enemy.hp, 100 - tuning.damage);
  assert.equal(enemy.ionSlowUntil, tuning.slowTicks);
  state.tick++;
  advanceEnemies(state, ground);
  assert.equal(enemy.z, -tuning.trailOffset + 60 * STEP * tuning.slowScale);
  const normalStep = enemy.vz * STEP;
  state.tick = enemy.ionSlowUntil;
  advanceEnemies(state, ground);
  assert.equal(enemy.z, -tuning.trailOffset + 60 * STEP * tuning.slowScale + normalStep);
});

test('A shockwave interrupts a turret warning and the turret telegraphs again before firing', () => {
  const state = start('bomb-bay', 6);
  state.tick = 120;
  const turret = makeEnemy(state, 8, 0, 1, 'turret');
  turret.hp = 200;
  turret.shotAt = state.tick;
  turret.tell = { kind: 'flak', x: 0, z: 0, alt: mid, started: 40, until: state.tick + 1 };
  state.enemies.push(turret);
  const request = { tick: turret.tell.until, source: `regular:${turret.id}`, points: 1, bearing: 0 };
  state.threatBudget.spends.push(request);

  advanceAutoOrdnance(state, false);
  advanceRearBombs(state, ground);
  state.tick++;
  advanceEnemies(state, ground);
  assert.equal(turret.tell, undefined);
  assert.ok(!state.threatBudget.spends.includes(request));
  assert.ok(!state.effects.some(effect => effect.kind === 'flak'));

  state.tick = turret.bombStagger.until;
  advanceEnemies(state, ground);
  assert.equal(turret.tell.kind, 'flak');
  assert.ok(turret.tell.until > state.tick);
  assert.ok(!state.effects.some(effect => effect.kind === 'flak'));
});

test('Arc scales jumps, endpoint bursts, and two distinct chains', () => {
  for (const level of levels) {
    const state = start('arc', level);
    for (let i = 0; i < 8; i++) {
      spawn(state, -50, 60 + i * 55);
      spawn(state, 50, 60 + i * 55);
    }
    advanceRangedWeapons(state, ground);
    const links = state.weaponFx.filter(fx => fx.kind === 'arc-link');
    assert.equal(links.length, [3, 4, 5, 5, 6, 12, 16][level - 1]);
    assert.equal(links.filter(fx => fx.from.z === 0).length, level < 6 ? 1 : 2);
    assert.equal(state.weaponFx.filter(fx => fx.kind === 'arc-blast').length, level < 4 ? 0 : level < 6 ? 1 : 2);
    assert.equal(new Set(links.map(fx => `${fx.to.x}/${fx.to.z}`)).size, links.length);
  }
});
