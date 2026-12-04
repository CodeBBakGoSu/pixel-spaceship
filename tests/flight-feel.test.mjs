import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { applyChasePitch, chaseDistance, chaseFov, cockpitFov, frameCockpit } from '../src/camera.ts';
import { projectCameraContact } from '../src/contact-projection.ts';
import { FLIGHT_CAMERA } from '../src/data/flight-feel.ts';
import { TERRAIN_STREAM } from '../src/data/terrain-stream.ts';
import * as feel from '../src/flight-feel.ts';
import { BOOST_SPEED, CRUISE_SPEED } from '../src/flight.ts';
import { cockpitLayout, desktopLayout, phoneLayout } from '../src/layout.ts';
import { visibleHazeCutoff } from '../src/post.ts';
import { frameRearCamera, REAR_VIEW_ASPECT } from '../src/rear-glimpse.ts';
import { terrainFogFar } from '../src/world.ts';

const degree = Math.PI / 180;
const safe = { top: 0, right: 0, bottom: 0, left: 0 };
const ground = () => 35;
const close = (value, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(value - expected) <= tolerance, `${value} vs. ${expected}`);

test('the boost lens eases to full in 15 ticks and returns to level in 30 ticks', () => {
  let previous = 0;
  for (let tick = 1; tick < 15; tick++) {
    const progress = feel.easedBoost(0, true, tick / 60);
    assert.ok(progress > previous && progress < 1);
    previous = progress;
  }
  assert.equal(feel.easedBoost(0, true, 0.25), 1);
  assert.equal(feel.easedBoost(1, false, 0), 1);
  for (let tick = 1; tick < 30; tick++) {
    const progress = feel.easedBoost(1, false, tick / 60);
    assert.ok(progress > 0 && progress < feel.easedBoost(1, false, (tick - 1) / 60));
  }
  assert.equal(feel.easedBoost(1, false, 0.5), 0);
  assert.equal(feel.easedBoost(0.45, false, 0), 0.45);
});

test('chase and locked cockpit keep a level horizon while unlocked cockpit follows the bank', () => {
  const bank = -85 * degree;
  close(feel.cameraBank(bank, 'cockpit', false), 0);
  close(feel.cameraBank(bank, 'cockpit', false, false, false, false), bank);
  close(feel.cameraBank(bank, 'chase', false), 0);
  close(feel.cameraBank(Math.PI / 2, 'cockpit', false), 0);
  close(feel.cameraBank(Math.PI / 2, 'cockpit', false, false, true), 0);
  close(feel.cameraBank(Math.PI / 2, 'cockpit', false, false, true, false), Math.PI / 2);
  for (const view of ['cockpit', 'chase']) close(feel.cameraBank(bank, view, false, true), 0);
  close(feel.cameraBank(bank, 'cockpit', true, false, false, false), -25 * degree);
  close(feel.cameraBank(-bank, 'cockpit', true, false, false, false), 25 * degree);
  close(feel.cameraBank(2 * Math.PI, 'chase', false, false, true), 0);
  close(feel.cameraBank(2 * Math.PI, 'cockpit', true, false, true), 0);
});

test('screen shake scales hit shock and reaches zero at the off setting', () => {
  const sample = { tick: 10, boosting: false, boostTicks: 0, speed: 0 };
  for (const [scale, expected] of [[1, 0.86], [0.5, 0.43], [0, 0]]) {
    const motion = new feel.FlightMotion();
    motion.shakeScale = scale;
    motion.shock('hit', 10);
    motion.advance(sample, 0, false);
    close(motion.shake, expected);
  }
});

test('chase yaw crosses the signed angle boundary on the short arc', () => {
  const shortCrossing = feel.laggedYaw(179 * degree, -179 * degree, 1 / 60);
  const error = Math.atan2(Math.sin(shortCrossing + 179 * degree), Math.cos(shortCrossing + 179 * degree));
  close(error, -2 * degree * Math.exp(-3.4 / 60));
  const hardTurn = feel.laggedYaw(0, 1.2, 1 / 60);
  close(hardTurn, 1.2 * (1 - Math.exp(-3.4 / 60)));
});

test('the chase ship retains its apparent width through boost on desktop and portrait', () => {
  const span = 18.4, length = 21.8;
  for (const aspect of [16 / 9, 4 / 3, 390 / 844]) {
    const base = chaseDistance(aspect, span, length);
    if (aspect > 1) close(base, FLIGHT_CAMERA.chase.distanceInLengths * length);
    for (const boost of [0, 0.5, 1]) {
      const depth = base * (1 - FLIGHT_CAMERA.chase.boostCloser * boost);
      const fov = chaseFov(aspect, span, depth);
      const camera = new PerspectiveCamera(fov, aspect);
      const left = new Vector3(-span / 2, 0, -depth).project(camera);
      const right = new Vector3(span / 2, 0, -depth).project(camera);
      close((right.x - left.x) / 2, FLIGHT_CAMERA.chase.screenWidth);
      assert.ok(fov <= FLIGHT_CAMERA.chase.maxVerticalFov + 1e-9);
    }
  }
});

test('the chase composition looks down into the close combat volume on desktop and portrait', () => {
  const span = 18.4, length = 21.8, shipAltitude = 110;
  for (const [width, height] of [[1600, 900], [390, 844]]) {
    const aspect = width / height;
    const distance = chaseDistance(aspect, span, length);
    const chase = FLIGHT_CAMERA.chase;
    const setback = distance * Math.cos(chase.elevation);
    const rise = distance * Math.sin(chase.elevation);
    const camera = new PerspectiveCamera(chaseFov(aspect, span, distance), aspect, 0.8, FLIGHT_CAMERA.far);
    camera.setViewOffset(width, height, 0, Math.round(height * (0.5 - chase.screenY)), width, height);
    camera.position.set(0, shipAltitude + rise, setback);
    camera.lookAt(0, shipAltitude, 0);
    camera.updateMatrixWorld();

    const lookDown = Math.atan2(rise, setback) / degree;
    assert.ok(lookDown >= 35 && lookDown <= 42, `look-down ${lookDown}`);
    const inside = point => {
      const projected = point.clone().project(camera);
      return Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1 && projected.z >= -1 && projected.z <= 1;
    };
    assert.ok(inside(new Vector3(0, shipAltitude, -200)), '200 ahead at ship altitude');
    assert.ok(inside(new Vector3(-120, shipAltitude, -160)), 'left lateral combat edge');
    assert.ok(inside(new Vector3(120, shipAltitude, -160)), 'right lateral combat edge');
    assert.ok(inside(new Vector3(0, shipAltitude + 30, 0)), 'ship 30 above the followed altitude');
    assert.ok(inside(new Vector3(0, shipAltitude - 30, 0)), 'ship 30 below the followed altitude');
  }
});

test('shake decays at 4.5/s and reduced motion keeps tremble off while shake scale stays explicit', () => {
  close(feel.shockEnvelope(1, 0.25), Math.exp(-4.5 * 0.25));
  const motion = new feel.FlightMotion();
  const stage = { tick: 90, speed: BOOST_SPEED, boosting: true, boostTicks: 30 };
  const original = { ...stage };
  motion.shock('parry', stage.tick);
  motion.advance(stage, 0.6, false);
  assert.equal(motion.boost, 1);
  assert.ok(Math.hypot(motion.shake, motion.shakeVertical) > 0.02);
  motion.shakeScale = 0;
  motion.advance(stage, 0.6, true);
  assert.deepEqual([motion.boost, motion.shake, motion.shakeVertical], [0, 0, 0]);

  const explicit = new feel.FlightMotion();
  explicit.shock('parry', stage.tick);
  explicit.advance(stage, 0.6, true);
  assert.equal(explicit.boost, 0);
  assert.ok(Math.abs(explicit.shake) > 0.5);
  assert.deepEqual(stage, original);
});

test('the zero pitch ladder follows the same far terrain plane beyond 60° bank', () => {
  const player = { x: 0, z: 0, altitude: 110, yaw: 0, bank: 85 * degree };
  for (const [width, height, phone] of [[1280, 800, false], [390, 844, true]]) {
    const cockpit = phone ? phoneLayout(width, height, safe, 'cockpit').cockpit
      : cockpitLayout(width, height, safe, desktopLayout(width, height, safe).objective);
    const aspect = width / height;
    const camera = new PerspectiveCamera(60, aspect, 0.65, FLIGHT_CAMERA.far);
    const cameraBank = feel.cameraBank(-player.bank, 'cockpit', phone, false, false, false);
    const fov = cockpitFov(aspect, 1);
    const depth = visibleHazeCutoff(TERRAIN_STREAM.fogNear, terrainFogFar(aspect, fov, 0, cameraBank, phone));
    // The near ridge is behind the camera. The far ridge lies beyond opaque haze.
    const ridgeTerrain = (_x, z) => z <= 0 || z >= TERRAIN_STREAM.chunkSize * 4 ? 120 : ground();
    const marks = frameCockpit(camera, player, { width, height, cockpit },
      { cameraPitch: 0, cameraBank }, ridgeTerrain, depth, player.yaw, { boost: 1, shake: 0 });
    const zero = marks.find(mark => mark.angle === 0);
    assert.ok(zero && depth > camera.near && depth < camera.far);
    const left = new Vector3(-80, ground(), camera.position.z - depth).project(camera);
    const right = new Vector3(80, ground(), camera.position.z - depth).project(camera);
    const dx = (right.x - left.x) * width / 2, dy = (left.y - right.y) * height / 2;
    const x = (left.x + 1) * width / 2, y = (1 - left.y) * height / 2;
    close(dy / dx, Math.tan(cameraBank), 1e-6);
    for (const segment of [...zero.left, ...zero.right]) {
      for (const point of [segment.from, segment.to]) {
        const distance = Math.abs(dx * (point.y - y) - dy * (point.x - x)) / Math.hypot(dx, dy);
        assert.ok(distance < 0.5);
        assert.ok(point.y >= cockpit.aiming.y && point.y <= cockpit.aiming.y + cockpit.aiming.height);
      }
    }

    const target = { x: 17, z: 75, alt: 125 };
    const marker = { x: 0, y: 0, depth: 0 };
    const projected = new Vector3(target.x, target.alt, -target.z).project(camera);
    projectCameraContact(camera, { width, height }, target, marker, new Vector3());
    close(marker.x, (1 + projected.x) * width / 2);
    close(marker.y, (1 - projected.y) * height / 2);
    assert.ok(marker.depth >= camera.near && marker.depth < depth);
  }
});

test('mirrored rear-camera roll presents the same horizon angle as the forward bank', () => {
  const bank = -85 * degree;
  const player = { x: 0, z: 0, altitude: 110, yaw: 0, bank: -bank };
  const camera = new PerspectiveCamera(52, REAR_VIEW_ASPECT, 0.8, 640);
  const behind = { x: 0, z: -100, alt: 110 };
  frameRearCamera(camera, player, true, behind, bank);
  const left = new Vector3(-20, 110, 100).project(camera);
  const right = new Vector3(20, 110, 100).project(camera);
  // Account for the target's horizontal flip and the conversion to screen pixels.
  const slope = (left.y - right.y) / ((left.x - right.x) * REAR_VIEW_ASPECT);
  close(slope, Math.tan(bank), 0.03);
});

test('full climb keeps the chase horizon response below six degrees while the ship pitches normally', () => {
  const motion = new feel.FlightMotion();
  const stage = { tick: 0, speed: CRUISE_SPEED, boosting: false, boostTicks: 0 };
  const flight = { altitude: 110, pitch: 0, climbRate: 0, controlled: true, turn: 0 };
  motion.advance(stage, 0, false, flight);
  assert.deepEqual([motion.pitch, motion.followAlt, motion.chaseTilt], [0, 110, 0]);
  flight.pitch = 32 * degree;
  flight.climbRate = 40;
  for (let i = 0; i < 60; i++) {
    stage.tick++;
    flight.altitude += 40 / 60;
    motion.advance(stage, 0, false, flight);
  }
  close(motion.pitch, flight.pitch, 0.001);
  assert.ok(motion.followAlt < flight.altitude && motion.followAlt > flight.altitude - 10);
  assert.ok(motion.chaseTilt > 0 && motion.chaseTilt < 6 * degree);
  close(motion.shakeVertical, 0);
  motion.advance(stage, 0, true, flight);
  assert.deepEqual([motion.followAlt, motion.chaseTilt], [flight.altitude, 0]);
});

test('chase pitch moves the horizon vertically without spreading the coast or shifting the ship plane', () => {
  const camera = new PerspectiveCamera(55, 16 / 9, 0.8, 2000);
  const ship = new Vector3(0, 0, -60), coast = new Vector3(30, -8, -140);
  const initialShip = ship.clone().project(camera), initialCoast = coast.clone().project(camera);
  for (const tilt of [5 * degree, -6 * degree]) {
    camera.updateProjectionMatrix();
    applyChasePitch(camera, tilt, 60);
    close(ship.clone().project(camera).y, initialShip.y);
    const projected = coast.clone().project(camera);
    close(projected.x, initialCoast.x);
    assert.ok((projected.y - initialCoast.y) * tilt < 0);
    assert.ok(projected.unproject(camera).distanceTo(coast) < 1e-8);
  }
});

test('terrain-follow altitude changes leave a level skim nose and horizon', () => {
  const motion = new feel.FlightMotion();
  const stage = { tick: 0, speed: CRUISE_SPEED, boosting: false, boostTicks: 0 };
  const flight = { altitude: 48, pitch: 0, climbRate: 0, controlled: true, turn: 0 };
  motion.advance(stage, 0, false, flight);
  stage.tick++;
  flight.altitude += 1;
  flight.climbRate = 60;
  motion.advance(stage, 0, false, flight);
  assert.deepEqual([motion.pitch, motion.chaseTilt], [0, 0]);
  assert.ok(motion.followAlt > 48.6 && motion.followAlt < 49);
});
