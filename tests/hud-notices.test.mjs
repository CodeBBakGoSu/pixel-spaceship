import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldShowSwarmNotice } from '../src/hud-notices.ts';

test('Survivors show flight hazards and silently pass through rest and recovery', () => {
  assert.equal(shouldShowSwarmNotice(true, 'recovery'), false);
  assert.equal(shouldShowSwarmNotice(true, 'ring'), true);
  assert.equal(shouldShowSwarmNotice(true, 'crossing'), true);
  assert.equal(shouldShowSwarmNotice(true, 'rest'), false);
  assert.equal(shouldShowSwarmNotice(false, 'recovery'), true);
  assert.equal(shouldShowSwarmNotice(false, 'rest'), true);
  assert.equal(shouldShowSwarmNotice(false, undefined), false);
});
