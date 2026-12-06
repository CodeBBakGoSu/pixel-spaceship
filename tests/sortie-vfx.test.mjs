import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { autopilotInput } from '../src/autoplay.ts';
import { BANDS } from '../src/bands.ts';
import { CLOSE_EVOLUTIONS } from '../src/data/close-evolutions.ts';
import { DRAFT_RULES, EVOLUTIONS, WEAPONS } from '../src/data/items.ts';
import { observeDamage } from '../src/combat-feedback.ts';
import { advanceFlares, advanceShots, TICKS_PER_SECOND } from '../src/stage-combat.ts';
import { createStage, parseStageOptions, stepStage } from '../src/stage.ts';
import { clipProjectSortieSegment } from '../src/scene.ts';
import { advanceSupportWeapons } from '../src/support-weapons.ts';
import { SORTIE_VFX_IDS, SortieVfx, defeatVfxId, sortieVfxMode, weaponVfxId } from '../src/sortie-vfx.ts';
import { weaponVfxTier } from '../src/survivor-weapon-vfx.ts';
import { World } from '../src/world.ts';

const weapons = [
  ['twin', 'W01-F', 'W01-H'], ['pods', 'W02-F', 'W02-H'], ['seeker', 'W03-F', 'W03-H'],
  ['rail', 'W04-F', 'W04-H'], ['flak', 'W05-F', 'W05-H'], ['ion', 'W06-F', 'W06-H'],
  ['drones', 'W07-F', 'W07-H'], ['phoenix', 'W08-F', 'W08-H'], ['bomb-bay', 'W09-F', 'W09-H'],
  ['arc', 'W10-F', 'W10-H'],
];

function state(tick = 0) {
  return {
    tick, phase: 'playing', paused: false, boss: null, enemies: [],
    player: { x: 1, z: 2, altitude: 3 },
    shots: [], weaponFx: [], flares: [], rearBombs: [], ionWake: [], orbitDrones: [], effects: [], pickups: [],
  };
}

function context() {
  let count = 0;
  const ellipses = [], arcs = [], fillRects = [], operations = [], stack = [];
  let path = [];
  const mark = () => { count++; };
  const ctx = {
    canvas: { width: 1280, height: 720 },
    globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '',
    save() {
      stack.push([this.globalAlpha, this.globalCompositeOperation, this.fillStyle]);
      operations.push({ type: 'save' }); mark();
    },
    restore() {
      [this.globalAlpha, this.globalCompositeOperation, this.fillStyle] = stack.pop() ?? [1, 'source-over', ''];
      operations.push({ type: 'restore', composite: this.globalCompositeOperation }); mark();
    },
    beginPath() { path = []; operations.push({ type: 'beginPath' }); mark(); },
    moveTo(...args) { path.push(['moveTo', ...args]); mark(); },
    lineTo(...args) { path.push(['lineTo', ...args]); mark(); },
    quadraticCurveTo(...args) { path.push(['quadraticCurveTo', ...args]); mark(); },
    createRadialGradient() { return { addColorStop: mark }; },
    stroke() { operations.push({ type: 'stroke', color: this.strokeStyle, width: this.lineWidth, composite: this.globalCompositeOperation, path: [...path] }); mark(); },
    fillRect(...args) { fillRects.push(args); operations.push({ type: 'fillRect', composite: this.globalCompositeOperation, args }); mark(); },
    fill() { operations.push({ type: 'fill', color: this.fillStyle, composite: this.globalCompositeOperation, path: [...path] }); mark(); },
    closePath() { path.push(['closePath']); mark(); },
    arc(...args) { path.push(['arc', ...args]); arcs.push(args); mark(); },
    ellipse(...args) { path.push(['ellipse', ...args]); ellipses.push(args.slice(2, 4)); mark(); },
    drawCount: () => count, ellipses, arcs, fillRects, operations,
  };
  return ctx;
}

test('all 24 selected IDs have a weapon or defeat route', () => {
  assert.deepEqual(SORTIE_VFX_IDS, [
    ...weapons.flatMap(([, fire, hit]) => [fire, hit]), 'D01', 'D02', 'D03', 'D04',
  ]);
  for (const [weapon, fire, hit] of weapons) {
    assert.equal(weaponVfxId(weapon, 'fire'), fire);
    assert.equal(weaponVfxId(weapon, 'hit'), hit);
    const vfx = new SortieVfx(TICKS_PER_SECOND);
    vfx.fire(weapon, { tick: 1, position: { x: 1, z: 2, alt: 3 }, source: { x: 0, z: 0, alt: 1 } });
    vfx.hit(weapon, { tick: 1, position: { x: 4, z: 5, alt: 6 }, source: { x: 0, z: 0, alt: 1 } });
    assert.equal(vfx.activeCount, 2);
    const rendered = context();
    vfx.draw(rendered, state(1), point => ({ x: point.x, y: point.z }), () => 0, null);
    assert.ok(rendered.drawCount() > 0, weapon + ' routes render');
  }
  assert.equal(defeatVfxId({}), 'D01');
  assert.equal(defeatVfxId({ armored: true }), 'D02');
  assert.equal(defeatVfxId({ formation: true }), 'D03');
  assert.equal(defeatVfxId({ boss: true }), 'D04');
  for (const event of [
    { id: 1, tick: 1, position: { x: 1, z: 2, alt: 3 } },
    { id: 2, tick: 1, position: { x: 1, z: 2, alt: 3 }, armored: true },
  ]) {
    const defeat = new SortieVfx(TICKS_PER_SECOND), rendered = context();
    defeat.enemyDefeated(event);
    defeat.draw(rendered, state(1), point => ({ x: point.x, y: point.z }), () => 0, null);
    assert.ok(rendered.drawCount() > 0);
  }
});

test('Survivors weapon VFX follows the four rank bands and each weapon’s own evolution', () => {
  for (const [weapon] of weapons) {
    const run = { weaponLevels: {}, evolutions: {} };
    assert.equal(weaponVfxTier(run, weapon), 0);
    assert.deepEqual(Array.from({ length: DRAFT_RULES.maxWeaponLevel }, (_, i) => {
      run.weaponLevels[weapon] = i + 1;
      return weaponVfxTier(run, weapon);
    }), [0, 0, 1, 1, 2, 2, 3], weapon);
    run.evolutions[weapon] = EVOLUTIONS[weapon].id;
    assert.equal(weaponVfxTier(run, weapon), 4, weapon);
    assert.equal(weaponVfxTier(run, weapon === 'twin' ? 'rail' : 'twin'), 0);
  }
});

test('rear launch accents follow aircraft heading through opposite views and every VFX tier', () => {
  const origin = { x: 140, z: 140, alt: 30 };
  const project = point => ({ x: point.x, y: point.z });
  for (const [yaw, axis, sign] of [[0, 2, -1], [Math.PI, 2, 1], [Math.PI / 2, 1, -1], [-Math.PI / 2, 1, 1]]) {
    for (const weapon of ['ion', 'phoenix', 'bomb-bay']) for (const level of [1, 3, 5, 7, 8]) {
      const vfx = new SortieVfx(TICKS_PER_SECOND), observed = state(6), rendered = context();
      observed.player.yaw = yaw;
      observed.run = { weaponLevels: { [weapon]: Math.min(level, 7) },
        evolutions: level === 8 ? { [weapon]: EVOLUTIONS[weapon].id } : {} };
      vfx.fire(weapon, { tick: 0, position: origin });
      vfx.draw(rendered, observed, project, () => 0, null);
      const ends = rendered.operations.filter(operation => operation.type === 'stroke')
        .flatMap(operation => operation.path.filter(command => command[0] === 'lineTo'));
      const distances = ends.map(command => sign * (command[axis] - 140));
      assert.ok(Math.max(...distances) >= 4, `${weapon} level ${level}, yaw ${yaw}`);
      assert.ok(Math.min(...distances) >= -1, `${weapon} must not emit a forward streak`);
    }
  }
});

test('a Survivors bomb detonating without an enemy hit shows a shockwave and pops cleared hostile shots', () => {
  const observed = state(10), vfx = new SortieVfx(TICKS_PER_SECOND), rendered = context();
  observed.run = { weaponLevels: { 'bomb-bay': 6 }, evolutions: {} };
  const cleared = { kind: 'hostile', x: 182, z: 98, alt: 20, life: 1 };
  const surviving = { kind: 'hostile', x: 189, z: 101, alt: 20, life: 1 };
  observed.shots = [cleared, surviving];
  vfx.observeState(observed);
  observed.tick++;
  observed.shots = [surviving];
  observed.effects = [{ kind: 'bomb-blast', x: 100, z: 100, alt: 20, life: 0.8, radius: 70, clearRadius: 85.4, staggerTicks: 22 }];
  vfx.draw(rendered, observed, point => ({ x: point.x, y: point.z }), () => 0, null);
  assert.ok(rendered.operations.some(operation => operation.type === 'stroke'
    && operation.path.some(command => command[0] === 'ellipse' && command[1] === 100 && command[2] === 100)));
  const pop = (x, y) => rendered.operations.some(operation => operation.type === 'stroke'
    && operation.path.some(command => command[0] === 'arc' && command[1] === x && command[2] === y));
  assert.ok(pop(cleared.x, cleared.z));
  assert.ok(!pop(surviving.x, surviving.z));
});

test('a vertical decoyed missile reports a Phoenix pop only on flare contact', () => {
  const impacts = [];
  for (const altitude of [102, 130]) {
    const observed = createStage(parseStageOptions('?mode=survivors&autoplay=1'), () => 0);
    observed.tick = 60;
    Object.assign(observed.player, { x: 60, z: 90, altitude });
    observed.flares = [{ x: 60, z: 90, alt: 106, born: 15, vx: 0, vz: 0, vy: 0, settled: true }];
    observed.shots = [{ kind: 'hostile', hostileKind: 'ace-missile', x: 60, z: 90, alt: 100,
      vx: 0, vz: 0, vy: 320, life: 1, damage: 2, volley: 0, nearMiss: false, lockId: null }];
    advanceShots(observed, () => 0, {
      impact(shot, x, z, alt, kind) { impacts.push({ decoyed: shot.decoyed, x, z, alt, kind }); },
    });
    assert.equal(observed.shots.length, 0);
  }
  assert.deepEqual(impacts, [
    { decoyed: true, x: 60, z: 90, alt: 100, kind: undefined },
    { decoyed: true, x: 60, z: 90, alt: 101.5, kind: 'flare-decoy' },
  ]);
});

test('all Survivors weapon routes draw different marks across their five tiers', () => {
  const source = { x: 70, z: 95, alt: 5 }, target = { x: 100, z: 80, alt: 5 };
  for (const [weapon] of weapons) {
    const signatures = [1, 3, 5, 7, 8].map(level => {
      const observed = state(5), vfx = new SortieVfx(TICKS_PER_SECOND), rendered = context();
      observed.player.yaw = 0;
      observed.run = { weaponLevels: { [weapon]: Math.min(level, 7) },
        evolutions: level === 8 ? { [weapon]: EVOLUTIONS[weapon].id } : {} };
      vfx.fire(weapon, { tick: 2, position: source, source, ...(weapon === 'rail' || weapon === 'arc' ? { target } : {}) });
      vfx.hit(weapon, { tick: 2, position: target, source });
      vfx.draw(rendered, observed, p => ({ x: p.x, y: p.z }), () => 0, null);
      const marks = rendered.operations.filter(operation => operation.type === 'stroke' || operation.type === 'fill');
      assert.ok(marks.length > 0, weapon);
      return JSON.stringify(marks);
    });
    assert.equal(new Set(signatures).size, 5, weapon);
  }
});

test('limited detail and reduced motion preserve the Survivors bomb impact with fewer draw operations', () => {
  const draw = (limitedDetail, reducedMotion) => {
    const observed = state(10), rendered = context();
    observed.run = { weaponLevels: { 'bomb-bay': 6 }, evolutions: {} };
    observed.effects = [{ kind: 'bomb-blast', x: 100, z: 90, alt: 20, life: 0.73, radius: 31 }];
    new SortieVfx(TICKS_PER_SECOND).draw(rendered, observed, p => ({ x: p.x, y: p.z }), () => 0, null,
      reducedMotion, 'flight', 0, undefined, limitedDetail);
    assert.ok(rendered.operations.some(operation => operation.type === 'stroke'
      && operation.path.some(command => (command[0] === 'arc' || command[0] === 'ellipse')
        && command[1] === 100 && command[2] === 90)));
    return rendered.drawCount();
  };
  assert.ok(draw(false, false) > draw(true, false));
  assert.ok(draw(true, false) > draw(true, true));
});

test('the rear inset can draw an offscreen bomb detonation and leaves forward cues to the main view', () => {
  const observed = state(10), vfx = new SortieVfx(TICKS_PER_SECOND), inset = context();
  observed.run = { weaponLevels: { 'bomb-bay': 6, arc: 7 }, evolutions: {} };
  observed.effects = [{ kind: 'bomb-blast', x: 100, z: 90, alt: 20, life: 0.8, radius: 31 }];
  vfx.hit('arc', { tick: 10, position: { x: 60, z: 40, alt: 20 } });
  vfx.draw(context(), observed, () => null, () => 0, null);
  vfx.drawRear(inset, observed, p => ({ x: p.x, y: p.z }), () => 0, false);
  const strokes = inset.operations.filter(operation => operation.type === 'stroke');
  assert.ok(strokes.some(operation => operation.path.some(command => command[0] === 'ellipse'
    && command[1] === 100 && command[2] === 90)));
  assert.ok(!strokes.some(operation => operation.path.some(command => command[0] === 'arc'
    && command[1] === 60 && command[2] === 40)));
  assert.equal(vfx.activeCount, 2);
});

test('hit effects project the exact continuous-world anchor at the renderer boundary', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND), target = { x: 11, z: 22, alt: 33 }, projected = [];
  vfx.hit('arc', { tick: 8, position: target });
  vfx.draw(context(), state(8), point => {
    projected.push({ ...point });
    return { x: point.x, y: point.z };
  }, () => 0, null);
  assert.deepEqual(projected[0], target);
});

function defeatRings(vfx, tick, project = point => ({ x: point.x, y: point.z }), reduced = false) {
  const rendered = context();
  vfx.draw(rendered, state(tick), project, () => 0, null, reduced);
  return rendered.operations.filter(op => op.type === 'stroke' && op.path[0]?.[0] === 'arc')
    .map(op => [op.color, op.path[0][1], op.path[0][2]]);
}

test('simultaneous kills show all three actual defeat rings on that tick in one slot', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND);
  const position = { x: 0, z: 0, alt: 5 };
  for (let id = 1; id <= 3; id++) {
    Object.assign(position, { x: id * 10, z: id * 20 });
    const event = { id, tick: 2, position, formationId: 41 };
    vfx.enemyDefeated(event);
    vfx.enemyDefeated(event);
  }
  assert.equal(vfx.activeCount, 1);
  assert.deepEqual(defeatRings(vfx, 2), [
    ['#c6b6a2', 10, 20], ['#ffe5a5', 20, 40], ['#ffe5a5', 30, 60],
  ]);
  vfx.enemyDefeated({ id: 4, tick: 3, position: { x: 40, z: 80, alt: 1 }, formationId: 41 });
  assert.equal(vfx.activeCount, 2);
  assert.deepEqual(defeatRings(vfx, 3).at(-1), ['#c6b6a2', 40, 80]);
});

test('bomber leaders and both escorts report the same formation ID to defeat observers', () => {
  const world = new World(), ground = (x, z) => world.height(x, z);
  const observed = createStage(parseStageOptions('?mode=survivors&t=0&fixture=bomber&seed=19'), ground);
  const bomber = observed.enemies.find(enemy => enemy.kind === 'bomber');
  assert.ok(bomber);
  const members = observed.enemies.filter(enemy => enemy.id === bomber.id || enemy.formation?.leader === bomber.id);
  assert.equal(members.length, 3);
  for (const enemy of members) { enemy.hp = 0; enemy.shotDown = true; }
  const defeats = [];
  stepStage(observed, {}, ground, undefined, { destroyed(...event) { defeats.push(event); } });
  assert.equal(defeats.length, 3);
  assert.deepEqual(defeats.map(event => event[5]), [bomber.id, bomber.id, bomber.id]);
});

test('each adjacent kill at the half-second boundary flashes immediately at its own position', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND);
  const positions = [{ x: 10, z: 20, alt: 30 }, { x: 40, z: 50, alt: 60 }, { x: 70, z: 80, alt: 90 }];
  vfx.enemyDefeated({ id: 1, tick: 10, position: positions[0], formationId: 81, armored: true });
  assert.deepEqual(defeatRings(vfx, 10), [['#aa796e', 10, 20]]);
  vfx.enemyDefeated({ id: 2, tick: 40, position: positions[1], formationId: 81 });
  assert.deepEqual(defeatRings(vfx, 40), [['#aa796e', 10, 20], ['#ffe5a5', 40, 50]]);
  assert.equal(vfx.activeCount, 1);
  vfx.enemyDefeated({ id: 3, tick: 70, position: positions[2], formationId: 81 });
  const visible = point => point.x === 10 ? null : { x: point.x, y: point.z };
  assert.deepEqual(defeatRings(vfx, 70, visible), [['#ffe5a5', 40, 50], ['#ffe5a5', 70, 80]]);
  assert.deepEqual(defeatRings(vfx, 70, visible, true).map(ring => ring.slice(1)), [[40, 50], [70, 80]]);
  assert.equal(vfx.activeCount, 1);
  assert.deepEqual(defeatRings(vfx, 100), [['#ffe5a5', 70, 80]]);
});

test('a gap of 31 ticks starts a new chain even without a render, and squads remain independent', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND);
  for (const [id, tick, formationId] of [[1, 5, 11], [2, 35, 22], [3, 36, 11], [4, 37, 22]]) {
    vfx.enemyDefeated({ id, tick, formationId, position: { x: id, z: tick, alt: 1 } });
  }
  assert.equal(vfx.activeCount, 3);
  assert.deepEqual(defeatRings(vfx, 37), [
    ['#c6b6a2', 1, 5], ['#c6b6a2', 2, 35], ['#ffe5a5', 4, 37], ['#c6b6a2', 3, 36],
  ]);
});

test('recycling a cue slot discards its previous formation identity', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND);
  vfx.enemyDefeated({ id: 1, tick: 10, position: { x: 1, z: 0, alt: 0 }, formationId: 11 });
  for (let i = 0; i < 79; i++) vfx.bossDefeated({ id: i, tick: 10, position: { x: 0, z: 0, alt: 0 } });
  vfx.enemyDefeated({ id: 2, tick: 11, position: { x: 2, z: 0, alt: 0 }, formationId: 22 });
  vfx.enemyDefeated({ id: 3, tick: 12, position: { x: 3, z: 0, alt: 0 }, formationId: 11 });
  const visible = point => point.x ? { x: point.x, y: point.z } : null;
  assert.deepEqual(defeatRings(vfx, 12, visible), [['#c6b6a2', 3, 0]]);
  assert.equal(vfx.activeCount, 80);
  assert.equal(vfx.droppedCount, 2);
});

test('observed spread and ground-fire FX never synthesize hit effects', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND), observed = state(12), position = { x: 8, z: 9, alt: 10 };
  observed.weaponFx = [
    { kind: 'flare-spread', from: position, radius: 6, until: 36 },
    { kind: 'ground-fire', from: position, radius: 6, until: 36 },
  ];
  vfx.observeState(observed);
  assert.equal(vfx.activeCount, 0);
  vfx.hit('phoenix', { tick: 12, position });
  assert.equal(vfx.activeCount, 1);
});

test('ion, drone, pod-shield and phoenix-burn Ace damage retains its weapon route', () => {
  const makeAce = () => {
    const world = new World(), ground = (x, z) => world.height(x, z);
    const simulation = createStage(parseStageOptions('?mode=survivors&t=0&fixture=ace&seed=19'), ground);
    assert.ok(simulation.boss && simulation.run);
    delete simulation.boss.entry;
    delete simulation.boss.roll;
    const vfx = new SortieVfx(TICKS_PER_SECOND), weapons = [];
    observeDamage(simulation, (id, _damage, _critical, target, weapon) => {
      weapons.push(weapon);
      if (weapon) vfx.hit(weapon, { tick: simulation.tick, position: target, eventId: id });
    });
    return { simulation, ground, vfx, weapons };
  };

  const ion = makeAce();
  ion.simulation.run.weaponLevels.ion = 1;
  ion.simulation.ionWake = [
    { x: ion.simulation.boss.x - 2, z: ion.simulation.boss.z, alt: ion.simulation.boss.alt, until: ion.simulation.tick + 20 },
    { x: ion.simulation.boss.x + 2, z: ion.simulation.boss.z, alt: ion.simulation.boss.alt, until: ion.simulation.tick + 20 },
  ];
  advanceSupportWeapons(ion.simulation, ion.ground);
  assert.deepEqual(ion.weapons, ['ion']);
  assert.equal(ion.vfx.activeCount, 1);

  const drones = makeAce();
  drones.simulation.run.weaponLevels.drones = 1;
  const player = drones.simulation.player, tuning = WEAPONS.drones.tuning;
  const orbit = 2 * Math.PI * drones.simulation.tick / tuning.periodTicks;
  const yaw = orbit + player.yaw, radius = tuning.radius[0];
  drones.simulation.boss.x = player.x + Math.sin(yaw) * radius;
  drones.simulation.boss.z = player.z + Math.cos(yaw) * radius;
  drones.simulation.boss.alt = player.altitude + Math.sin(orbit) * tuning.tilt;
  advanceSupportWeapons(drones.simulation, drones.ground);
  assert.deepEqual(drones.weapons, ['drones']);
  assert.equal(drones.vfx.activeCount, 1);

  const pods = makeAce();
  pods.simulation.run.evolutions.pods = true;
  pods.simulation.boss.x = pods.simulation.player.x + CLOSE_EVOLUTIONS.aegis.radius;
  pods.simulation.boss.z = pods.simulation.player.z;
  pods.simulation.boss.alt = pods.simulation.player.altitude;
  advanceSupportWeapons(pods.simulation, pods.ground);
  assert.deepEqual(pods.weapons, ['pods']);
  assert.equal(pods.vfx.activeCount, 1);

  const phoenix = makeAce();
  phoenix.simulation.boss.burnNextAt = phoenix.simulation.tick;
  phoenix.simulation.boss.burnUntil = phoenix.simulation.tick + 20;
  phoenix.simulation.boss.burnDamage = 1;
  advanceFlares(phoenix.simulation, phoenix.ground);
  assert.deepEqual(phoenix.weapons, ['phoenix']);
  assert.equal(phoenix.vfx.activeCount, 1);
});

test('fire accents anchor to live shot positions and leave no invented missile paths or bodies', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND), live = state(10);
  live.shots = [{ kind: 'seeker', x: 8, z: 9, alt: 3, vx: 0.3, vz: -0.2, vy: 0, born: 10 }];
  const rendered = context(), project = point => ({ x: point.x * 10, y: point.z * 10 });
  vfx.draw(rendered, live, project, () => 0, null);
  assert.ok(rendered.arcs.some(([x, y]) => x === 80 && y === 90));
  assert.equal(rendered.fillRects.length, 0);
  const liveTrail = rendered.operations.filter(operation => operation.type === 'stroke'
    && operation.composite === 'source-over'
    && operation.path.some(command => command[0] === 'moveTo' && operation.path.some(end => end[0] === 'lineTo')));
  assert.equal(liveTrail.length, 1);
  for (const command of liveTrail[0].path) if (command[0] === 'moveTo' || command[0] === 'lineTo') {
    assert.ok(Math.hypot(command[1] - 10, command[2] - 20) > 20);
  }

  live.shots = [];
  const dead = context();
  vfx.draw(dead, state(11), project, () => 0, null);
  assert.equal(dead.operations.filter(operation => operation.type === 'stroke' && operation.composite === 'source-over'
    && operation.path.some(command => command[0] === 'lineTo')).length, 0);
});

test('drone fire accent originates at the actual drone bolt, not the player', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND), observed = state(4);
  observed.shots = [{ kind: 'drone-bolt', x: 12, z: 13, alt: 4, vx: 0.1, vz: 0.1, born: 4 }];
  const rendered = context();
  vfx.draw(rendered, observed, point => ({ x: point.x * 10, y: point.z * 10 }), () => 0, null);
  assert.ok(rendered.arcs.some(([x, y]) => x === 120 && y === 130));
  assert.ok(!rendered.arcs.some(([x, y]) => x === 10 && y === 20));
});

test('reduced motion suppresses optional projectile, wake, orbit and flare movement', () => {
  const observed = state(8);
  observed.shots = [{ kind: 'twin', x: 8, z: 9, alt: 3, vx: 0.3, vz: 0.2, born: 8 }];
  observed.ionWake = [
    { x: 2, z: 3, alt: 4, until: 40 }, { x: 3, z: 4, alt: 5, until: 40 },
  ];
  observed.orbitDrones = [{ x: 5, z: 6, alt: 7, yaw: 0 }];
  observed.flares = [{ x: 6, z: 7, alt: 8, vx: 0.2, vz: 0.1, vy: 0.3, born: 8 }];
  observed.rearBombs = [{ x: 7, z: 8, alt: 9, born: 8 }];
  const project = point => ({ x: point.x * 10, y: point.z * 10 });
  const reduced = context();
  new SortieVfx(TICKS_PER_SECOND).draw(reduced, observed, project, () => 0, null, true);
  const movingStrokes = reduced.operations.filter(operation => operation.type === 'stroke'
    && operation.composite === 'source-over'
    && operation.path.some(command => command[0] === 'moveTo' && operation.path.some(end => end[0] === 'lineTo')));
  assert.equal(movingStrokes.length, 0);
  assert.ok(!reduced.arcs.some(([x, y]) => x === 10 && y === 20));

  const normal = context();
  new SortieVfx(TICKS_PER_SECOND).draw(normal, observed, project, () => 0, null);
  assert.ok(normal.operations.some(operation => operation.type === 'stroke'
    && operation.composite === 'source-over'
    && operation.path.some(command => command[0] === 'moveTo' && operation.path.some(end => end[0] === 'lineTo'))));
  assert.ok(normal.arcs.some(([x, y]) => x === 10 && y === 20));
});

test('ion wake trails connect every interleaved sample to the previous sample in its lane', () => {
  const observed = state(8);
  observed.ionWake = [
    { x: 1, z: 11, alt: 2, until: 40 },
    { x: 2, z: 12, alt: 2, until: 40, lane: 1 },
    { x: 3, z: 13, alt: 2, until: 40 },
    { x: 4, z: 14, alt: 2, until: 40 },
    { x: 5, z: 15, alt: 2, until: 40, lane: 1 },
    { x: 6, z: 16, alt: 2, until: 40, lane: 1 },
  ];
  const rendered = context();
  new SortieVfx(TICKS_PER_SECOND).draw(rendered, observed,
    point => ({ x: point.x * 10, y: point.z * 10 }), () => 0, null);
  const wakeStrokes = rendered.operations.filter(operation => operation.type === 'stroke'
    && operation.path.some(command => command[0] === 'lineTo'));
  assert.deepEqual(wakeStrokes.map(operation => operation.path), [
    [['moveTo', 10, 110], ['lineTo', 30, 130]],
    [['moveTo', 30, 130], ['lineTo', 40, 140]],
    [['moveTo', 20, 120], ['lineTo', 50, 150]],
    [['moveTo', 50, 150], ['lineTo', 60, 160]],
  ]);
});

test('optional VFX are masked after drawing around hostile bullets, dive corridors and boss silhouette', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND), observed = state(1);
  observed.shots = [
    { kind: 'hostile', x: 9.94, z: 0, alt: 0, vx: 0, vz: 0 },
    { kind: 'twin', x: 10, z: 0, alt: 0, vx: 1, vz: 0, born: 1 },
  ];
  observed.enemies = [{ x: 8, z: 0, alt: 0, maneuver: { phase: 'warning', band: 0, diveAt: 10 } }];
  const rendered = context();
  vfx.draw(rendered, observed, point => ({ x: point.x * 10, y: point.z * 10 + point.alt }), () => 0,
    { x: 50, y: 50, radius: 16 });
  const masks = rendered.operations.filter(operation => operation.type === 'fill' && operation.composite === 'destination-out');
  assert.ok(masks.some(operation => operation.path.some(command => command[0] === 'arc'
    && Math.abs(command[1] - 99.4) < 0.01 && command[2] === 0)));
  assert.ok(masks.some(operation => operation.path.some(command => command[0] === 'moveTo')
    && operation.path.some(command => command[0] === 'lineTo')));
  assert.ok(masks.some(operation => operation.path.some(command => command[0] === 'arc'
    && command[1] === 50 && command[2] === 50 && command[3] > 28)));
  const maskStart = rendered.operations.findIndex(operation => operation.type === 'fill' && operation.composite === 'destination-out');
  const trailDrawn = rendered.operations.findIndex(operation => operation.type === 'stroke' && operation.composite === 'source-over'
    && operation.path.some(command => command[0] === 'moveTo' && operation.path.some(end => end[0] === 'lineTo')));
  assert.ok(trailDrawn >= 0 && maskStart > trailDrawn);
  assert.equal(rendered.globalCompositeOperation, 'source-over');
});

test('dive-warning mask follows its target altitude without requiring player projection', () => {
  const observed = state(1);
  observed.player = { x: 50, z: 60, altitude: 70 };
  observed.enemies = [{ x: 8, z: 9, alt: 20, maneuver: { phase: 'warning', band: 1, diveAt: 10 } }];
  const project = point => {
    if (point.x === observed.player.x && point.z === observed.player.z && point.alt === observed.player.altitude) return null;
    return { x: point.x * 10, y: point.alt * 2 + point.z };
  };
  const rendered = context();
  new SortieVfx(TICKS_PER_SECOND).draw(rendered, observed, project, () => 0, null);
  const targetY = BANDS[1] * 2 + observed.enemies[0].z;
  assert.ok(rendered.operations.some(operation => operation.type === 'fill'
    && operation.composite === 'destination-out'
    && operation.path.some(command => command[0] === 'arc' && command[1] === 80 && command[2] === targetY)));
});

test('partially visible dive-warning corridors remain masked when an endpoint is offscreen or behind camera', () => {
  const makeCamera = crossing => {
    const camera = new PerspectiveCamera(60, 1, 0.1, 200);
    if (crossing) {
      camera.position.set(0, BANDS[1] / 2, 1);
      camera.lookAt(0, BANDS[1], 0);
    } else {
      camera.lookAt(0, 0, -1);
    }
    camera.updateMatrixWorld(true);
    return camera;
  };
  for (const crossing of [false, true]) {
    const camera = makeCamera(crossing), enemy = { x: 0, z: crossing ? 0 : 20, alt: 0,
      maneuver: { phase: 'warning', band: 1, diveAt: 10 } };
    const project = point => {
      const projected = new Vector3(point.x, point.alt, -point.z).project(camera);
      if (projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) return null;
      return { x: (projected.x + 1) * 500, y: (1 - projected.y) * 500 };
    };
    const target = { x: enemy.x, z: enemy.z, alt: BANDS[enemy.maneuver.band] };
    assert.ok(!project(enemy) || !project(target));
    assert.ok(project(enemy) || project(target));
    assert.ok(clipProjectSortieSegment(camera, 1000, 1000, enemy, target));

    const observed = state(1);
    observed.enemies = [enemy];
    const rendered = context();
    new SortieVfx(TICKS_PER_SECOND).draw(rendered, observed, project, () => 0, null, false, 'flight', 0,
      (from, to) => clipProjectSortieSegment(camera, 1000, 1000, from, to));
    const masks = rendered.operations.filter(operation => operation.type === 'fill'
      && operation.composite === 'destination-out');
    assert.ok(masks.some(operation => operation.path.some(command => command[0] === 'moveTo')
      && operation.path.some(command => command[0] === 'lineTo')), crossing ? 'crossing camera plane' : 'offscreen target');
  }
});

test('rail and arc fire draw camera-clipped segments for behind-camera and offscreen endpoints', () => {
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  camera.lookAt(0, 0, -1);
  camera.updateMatrixWorld(true);
  const project = point => {
    const projected = new Vector3(point.x, point.alt, -point.z).project(camera);
    if (projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) return null;
    return { x: (projected.x + 1) * 500, y: (1 - projected.y) * 500 };
  };
  const scenarios = [
    { position: { x: 0, z: -1, alt: 0 }, source: { x: 0, z: -1, alt: 0 }, target: { x: 0.5, z: 10, alt: 0 } },
    { position: { x: 20, z: 10, alt: 0 }, source: { x: 0, z: 10, alt: 0 }, target: { x: 20, z: 10, alt: 0 } },
  ];
  for (const weapon of ['rail', 'arc']) for (const [index, scenario] of scenarios.entries()) {
    const vfx = new SortieVfx(TICKS_PER_SECOND);
    vfx.fire(weapon, { tick: 1, position: scenario.position, source: scenario.source, target: scenario.target });
    const segment = clipProjectSortieSegment(camera, 1000, 1000, scenario.source, scenario.target);
    assert.ok(segment);
    if (index === 0) assert.ok(segment.from.x >= 0 && segment.from.x <= 1000);
    else assert.ok(segment.to.x > 1000);

    const rendered = context();
    vfx.draw(rendered, state(1), project, () => 0, null, false, 'flight', 0,
      (from, to) => clipProjectSortieSegment(camera, 1000, 1000, from, to));
    const strokes = rendered.operations.filter(operation => operation.type === 'stroke'
      && operation.path.some(command => command[0] === 'lineTo'));
    assert.ok(strokes.some(operation => operation.path.some(command => command[0] === 'moveTo'
      && Math.abs(command[1] - segment.from.x) < 1 && Math.abs(command[2] - segment.from.y) < 1)));
    assert.ok(strokes.some(operation => operation.path.some(command => command[0] === 'lineTo'
      && Math.abs(command[1] - segment.to.x) < 1 && Math.abs(command[2] - segment.to.y) < 1)));
  }
});

test('actual Ace defeat VFX continues on render time after the simulation clock freezes', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND), position = { x: 3, z: 4, alt: 5 };
  vfx.bossDefeated({ id: 9, tick: 10, position });
  vfx.fire('twin', { tick: 10, position });
  const final = state(10);
  final.phase = 'clear';
  final.boss = { defeatedAt: 10, hp: 0 };
  const project = point => ({ x: point.x, y: point.z });
  vfx.draw(context(), final, project, () => 0, null, false, 'defeat', 1000);
  assert.equal(vfx.activeCount, 1);
  vfx.draw(context(), final, project, () => 0, null, false, 'defeat', 2000);
  assert.equal(vfx.activeCount, 1);
  vfx.draw(context(), final, project, () => 0, null, false, 'defeat', 2800);
  assert.equal(vfx.activeCount, 0);

  const noDefeat = new SortieVfx(TICKS_PER_SECOND);
  noDefeat.fire('twin', { tick: 10, position });
  noDefeat.draw(context(), state(10), project, () => 0, null, false, 'defeat', 1000);
  assert.equal(noDefeat.activeCount, 0);
});

test('VFX lifecycle hides menus and guide while allowing only an actual terminal boss defeat', () => {
  const playing = state(1), final = state(1);
  assert.equal(sortieVfxMode(playing), 'flight');
  assert.equal(sortieVfxMode(playing, true), null);
  assert.equal(sortieVfxMode({ ...playing, paused: true }), null);
  assert.equal(sortieVfxMode({ ...playing, phase: 'title' }), null);
  final.phase = 'clear';
  final.boss = { defeatedAt: 1, hp: 0 };
  assert.equal(sortieVfxMode(final), 'defeat');
  assert.equal(sortieVfxMode({ ...final, phase: 'timeout' }), 'defeat');
  assert.equal(sortieVfxMode({ ...final, phase: 'title' }), null);
  assert.equal(sortieVfxMode({ ...final, boss: { defeatedAt: null, hp: 10 } }), null);
});

test('a major impact released after a visual hold begins with an expanding burst', () => {
  const event = { id: 9, tick: 30, position: { x: 50, z: 50, alt: 125 } };
  const radii = afterHold => {
    const vfx = new SortieVfx(TICKS_PER_SECOND), rendered = context();
    vfx.bossDefeated(event, afterHold);
    vfx.draw(rendered, state(event.tick), point => ({ x: point.x, y: point.z }), () => 0, null);
    return rendered.arcs.map(arc => arc[2]);
  };
  assert.equal(radii(false).length, 1, 'Legacy begins with one contracting ring');
  const [outer, inner] = radii(true);
  assert.ok(outer > inner && inner > 0, 'released impacts show both expanding rings immediately');
});

test('boss defeat, deduplication, cleanup and expiry stay bounded', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND), position = { x: 3, z: 4, alt: 5 };
  vfx.bossDefeated({ id: 9, tick: 10, position });
  vfx.bossDefeated({ id: 9, tick: 10, position });
  const rendered = context();
  vfx.draw(rendered, state(10), point => ({ x: point.x, y: point.z }), () => 0, null);
  assert.ok(rendered.drawCount() > 0);
  vfx.hit('twin', { tick: 10, position, eventId: 'hit-1' });
  vfx.hit('twin', { tick: 10, position, eventId: 'hit-1' });
  assert.equal(vfx.activeCount, 2);
  for (let i = 0; i < 120; i++) vfx.fire('arc', { tick: 10, position, eventId: 'fire-' + i });
  assert.equal(vfx.activeCount, 80);
  assert.ok(vfx.droppedCount > 0);
  vfx.clear();
  assert.equal(vfx.activeCount, 0);
  assert.equal(vfx.droppedCount, 0);
  vfx.hit('twin', { tick: 0, position });
  vfx.draw(context(), state(TICKS_PER_SECOND * 3), () => ({ x: 0, y: 0 }), () => 0, null);
  assert.equal(vfx.activeCount, 0);
});

test('Ace D04 observer fires once after the actual defeat verdict', () => {
  const world = new World(), ground = (x, z) => world.height(x, z);
  const stateAfterHit = createStage(parseStageOptions('?mode=survivors&t=0&fixture=ace&seed=19'), ground);
  assert.ok(stateAfterHit.boss);
  stateAfterHit.boss.hp = 0;
  const observed = [], events = { aceDefeated: event => observed.push(event) };
  stepStage(stateAfterHit, {}, ground, undefined, events);
  assert.deepEqual(observed, [{ id: stateAfterHit.boss.id,
    position: { x: stateAfterHit.boss.x, z: stateAfterHit.boss.z, alt: stateAfterHit.boss.alt },
    tick: stateAfterHit.tick, outcome: 'defeated' }]);
  stepStage(stateAfterHit, {}, ground, undefined, events);
  assert.equal(observed.length, 1);

  const lost = createStage(parseStageOptions('?mode=survivors&t=0&fixture=ace&seed=20'), ground);
  lost.boss.hp = 0;
  lost.hull = 0;
  const notDefeated = [];
  stepStage(lost, {}, ground, undefined, { aceDefeated: event => notDefeated.push(event) });
  assert.equal(notDefeated.length, 0);
});

test('dense effects and pickup activity reduce optional XP trail capacity', () => {
  const position = { x: 1, z: 2, alt: 3 }, normal = new SortieVfx(TICKS_PER_SECOND);
  normal.observeState(state(1));
  assert.equal(normal.pickupTrailCapacity(1), undefined);
  const busy = new SortieVfx(TICKS_PER_SECOND);
  for (let i = 0; i < 24; i++) busy.fire('twin', { tick: 1, position, eventId: 'burst-' + i });
  busy.observeState(state(1));
  assert.equal(busy.pickupTrailCapacity(1), 0);
  const recentPickup = new SortieVfx(TICKS_PER_SECOND);
  recentPickup.pickupEvent({ type: 'pickupCollected', pickupId: 7, kind: 'salvage', position, tick: 1,
    xp: 2, credits: 1, playerPosition: position, sourceEventId: 55 });
  recentPickup.observeState(state(1));
  assert.equal(recentPickup.pickupTrailCapacity(1), 12);
});

test('large optional rings contract near the boss silhouette', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND), rendered = context();
  vfx.hit('bomb-bay', { tick: 0, position: { x: 0, z: 0, alt: 0 } });
  vfx.draw(rendered, state(30), point => ({ x: point.x, y: point.z }), () => 0,
    { x: 0, y: 0, radius: 10 });
  assert.ok(Math.max(...rendered.ellipses.flat()) <= (12 / 54) * (6 + 48 * 0.5) * 1.15 + 0.01);
});

test('drop, contact and collection observations are distinct one-time pickup events', () => {
  const vfx = new SortieVfx(TICKS_PER_SECOND), position = { x: 4, z: 5, alt: 6 };
  vfx.pickupEvent({ type: 'pickupDropped', pickupId: 7, kind: 'salvage', position, tick: 1, sourceEventId: 55 });
  vfx.pickupEvent({ type: 'pickupDropped', pickupId: 7, kind: 'salvage', position, tick: 10, sourceEventId: 55 });
  vfx.observeState(state(100));
  assert.equal(vfx.pickupTrailCapacity(100), undefined);

  vfx.pickupEvent({ type: 'pickupContacted', pickupId: 7, kind: 'salvage', position, tick: 100, sourceEventId: 55 });
  vfx.observeState(state(100));
  assert.equal(vfx.pickupTrailCapacity(100), 12);
  vfx.clear();
  vfx.pickupEvent({ type: 'pickupCollected', pickupId: 7, kind: 'magnet', position, tick: 100, xp: 0, credits: 0,
    playerPosition: { x: 8, z: 9, alt: 10 }, sourceEventId: 55 });
  vfx.observeState(state(100));
  assert.equal(vfx.pickupTrailCapacity(100), 12);
});

test('render observers and VFX state leave seeded simulation replay byte-identical', () => {
  const world = new World(), ground = (x, z) => world.height(x, z);
  const options = parseStageOptions('?mode=survivors&t=0&seed=42');
  const plain = createStage(options, ground), rendered = createStage(options, ground);
  const vfx = new SortieVfx(TICKS_PER_SECOND);
  observeDamage(rendered, (id, damage, critical, target, weapon) => {
    if (weapon) vfx.hit(weapon, { tick: rendered.tick, position: target });
  });
  const events = {
    destroyed(kind, elite, id, position, tick, formationId, armored) {
      if (id !== undefined && position && tick !== undefined) vfx.enemyDefeated({ id, position, tick, formationId, armored });
    },
    pickupDropped(event) { vfx.pickupEvent({ ...event, type: 'pickupDropped' }); },
    pickupContacted(event) { vfx.pickupEvent({ ...event, type: 'pickupContacted' }); },
    pickupCollected(event) { vfx.pickupEvent({ ...event, type: 'pickupCollected' }); },
    aceDefeated(event) { vfx.bossDefeated(event); },
  };
  for (let i = 0; i < TICKS_PER_SECOND * 20; i++) {
    const input = autopilotInput(plain, 'full', ground);
    stepStage(plain, input, ground);
    stepStage(rendered, input, ground, undefined, events);
    vfx.observeState(rendered);
    if (i % 120 === 0) assert.equal(JSON.stringify(rendered), JSON.stringify(plain));
  }
  assert.equal(JSON.stringify(rendered), JSON.stringify(plain));
});
