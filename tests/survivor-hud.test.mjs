import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProgression } from '../src/progression.ts';
import { survivorStatLabels } from '../src/survivor-hud.ts';

test('the Survivors HUD supplies separate accessible meters and live combat readouts', () => {
  const markup = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const id of ['xp', 'hp', 'encounter-hp']) {
    assert.match(markup, new RegExp(`id="survivor-${id}"[^>]*role="progressbar"`));
  }
  for (const id of ['level', 'time', 'kills', 'credits', 'weapons', 'buffs', 'atk', 'def', 'aspd', 'spd']) {
    assert.match(markup, new RegExp(`id="survivor-${id}"`));
  }
  assert.doesNotMatch(markup, /class="survivor-combat"/);
});

test('the HUD formats effective attack, armor, cooldown and movement multipliers from the run', () => {
  const run = createProgression(1);
  assert.deepEqual(survivorStatLabels(run), { atk: '1.00', def: '0', aspd: '1.00', spd: '1.00' });
  run.statLevels = { 'stat-atk': 2, 'stat-def': 3, 'stat-aspd': 11, 'stat-spd': 6 };
  assert.deepEqual(survivorStatLabels(run), { atk: '1.16', def: '3', aspd: '0.35', spd: '1.36' });
});
