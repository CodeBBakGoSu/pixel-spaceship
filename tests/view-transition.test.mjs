import assert from 'node:assert/strict';
import test from 'node:test';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { overheadZoom, OverheadFollow, ViewTransition } from '../src/view-transition.ts';

const player = { x: 25, z: -42, altitude: 108 };
const anchor = new Vector3(player.x, player.altitude, -player.z);
const focus = anchor.clone().add(new Vector3(12, -20, -120));

function views() {
  const top = new OrthographicCamera(-162, 162, 90, -90, 0.5, 1200);
  const follow = new OverheadFollow();
  follow.advance(0, 0, 0, true, false);
  follow.frame(top, player, player.altitude, 1.8, 90, 0, false);
  const chase = new PerspectiveCamera(60, 1.8, 0.8, 1500);
  chase.position.copy(anchor).add(new Vector3(-22, 12, 42));
  chase.lookAt(anchor);
  const cockpit = new PerspectiveCamera(55, 1.8, 0.65, 1500);
  cockpit.position.copy(anchor).add(new Vector3(2, 3, -5));
  cockpit.lookAt(focus);
  for (const cam of [top, chase, cockpit]) cam.updateMatrixWorld();
  return { overhead: top, chase, cockpit };
}

test('overhead keeps cruise scale stable and follows unwrapped turns across the heading seam', () => {
  assert.equal(overheadZoom(30), overheadZoom(170));
  assert.ok(overheadZoom(245) > overheadZoom(170));
  const follow = new OverheadFollow();
  const rad = Math.PI / 180;
  follow.advance(179 * rad, 0, 0, true, false);
  const before = follow.yaw;
  for (let i = 0; i < 300; i++) follow.advance(-179 * rad, 0, 1 / 60, false, false);
  assert.ok(follow.yaw > before);
  assert.ok(Math.abs(follow.yaw / rad - 181 * 0.6) < 0.005);
  follow.advance(0, 1, 1 / 60, false, true);
  assert.equal(follow.yaw, 0);
  for (let i = 0; i < 600; i++) follow.advance(i * 0.12, 0, 1 / 60, false, true);
  follow.advance(600 * 0.12, 0, 1 / 60, false, false);
  assert.ok(Math.abs(follow.yaw) < 0.06, 'turns accumulated in reduced motion must not unwind when follow resumes');
});

test('every flight camera pair starts at its exact old image, moves continuously and lands at its new view', () => {
  const cams = views();
  for (const [from, oldCamera] of Object.entries(cams)) for (const [to, newCamera] of Object.entries(cams)) {
    if (from === to) continue;
    const blend = new ViewTransition();
    assert.equal(blend.update(from, oldCamera, player, 18, false), oldCamera);
    const at = n => blend.update(to, newCamera, player, 19 + n, false);
    let last = focus.clone().project(oldCamera);
    assert.ok(focus.clone().project(at(0)).distanceTo(last) < 1e-9);
    for (let i = 1; i <= 84; i++) {
      const result = at(i);
      const screen = focus.clone().project(result);
      assert.ok(screen.distanceTo(last) < 0.07, `${from} to ${to} skipped at ${i}`);
      assert.ok(screen.clone().unproject(result).distanceTo(focus) < 1e-8);
      last = screen;
    }
    assert.equal(at(84), newCamera);
  }
});

test('a second toggle starts from the currently displayed pose; reduced motion settles immediately', () => {
  const cams = views(), blend = new ViewTransition();
  blend.update('overhead', cams.overhead, player, 1, false);
  blend.update('chase', cams.chase, player, 2, false);
  const halfway = focus.clone().project(blend.update('chase', cams.chase, player, 42, false));
  const redirect = blend.update('cockpit', cams.cockpit, player, 42, false);
  assert.ok(focus.clone().project(redirect).distanceTo(halfway) < 1e-9);
  assert.equal(blend.update('cockpit', cams.cockpit, player, 43, true), cams.cockpit);
});


test('a pilot turning through 180 degrees mid-transition keeps rotating in the same direction', () => {
  const cams = views(), blend = new ViewTransition();
  cams.chase.rotation.set(0, 0, 0);
  cams.chase.updateMatrixWorld();
  let last = blend.update('chase', cams.chase, player, 0, false).quaternion.clone();
  for (let i = 0; i <= 84; i++) {
    cams.cockpit.rotation.set(0, (159 + 0.55 * i) * Math.PI / 180, 0, 'YXZ');
    cams.cockpit.updateMatrixWorld();
    const current = blend.update('cockpit', cams.cockpit, player, i + 1, false).quaternion;
    assert.ok(last.angleTo(current) < 0.15, `camera jumped at ${i}`);
    last.copy(current);
  }
});

test('oblique TOP gives equal screen displacement to altitude and depth; the accessible flat view only shows depth', () => {
  const follow = new OverheadFollow(), camera = new OrthographicCamera(-1, 1, 1, -1, 0.5, 1200);
  follow.advance(0, 0, 0, true, false);
  for (const flat of [false, true]) {
    follow.frame(camera, player, player.altitude, 1.8, 90, 0, flat);
    camera.updateMatrixWorld();
    const y = offset => anchor.clone().add(offset).project(camera).y;
    const baseline = y(new Vector3());
    const up = y(new Vector3(0, 30, 0)) - baseline, forward = y(new Vector3(0, 0, -30)) - baseline;
    assert.ok(forward > 0.3);
    assert.ok(Math.abs(up - (flat ? 0 : forward)) < 1e-8);
  }
});
