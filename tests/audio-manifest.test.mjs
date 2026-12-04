import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';

const directory = new URL('../public/audio/sfx/', import.meta.url);
const original = {
  engine_loop: { loop: true, samples: 253575 },
  afterburner_loop: { loop: true, samples: 165375 },
  wind_loop: { loop: true, samples: 196245 },
  hit: { loop: false, samples: 28953 },
  explosion: { loop: false, samples: 74472 },
  graze: { loop: false, samples: 12533 },
  parry: { loop: false, samples: 19957 },
  roll: { loop: false, samples: 30777 },
  warning: { loop: false, samples: 39929 },
  ace_alert: { loop: false, samples: 88309 },
  impact_tick: { loop: false, samples: 6174 },
  impact_body: { loop: false, samples: 7497 },
  impact_spark: { loop: false, samples: 7938 },
  cache_single: { loop: false, samples: 14333 },
  cache_triple: { loop: false, samples: 23373 },
  cache_jackpot: { loop: false, samples: 42336 },
  cache_evolution: { loop: false, samples: 42777 },
  wing_impact: { loop: false, samples: 5954 },
  wing_ricochet: { loop: false, samples: 16317 },
  wing_small_kill: { loop: false, samples: 14553 },
  wing_heavy_kill: { loop: false, samples: 49392 },
  wing_chain_kill: { loop: false, samples: 9261 },
  wing_dash_warning: { loop: false, samples: 26019 },
  wing_flyby: { loop: false, samples: 22932 },
  wing_bomber_charge: { loop: false, samples: 41895 },
  wing_bomber_volley: { loop: false, samples: 21168 },
  wing_counter_open: { loop: false, samples: 12789 },
};

const sfx = {
  wpn_twin: 0.25, wpn_twin_evo: 0.35, wpn_pods: 0.20, wpn_pods_evo: 0.45,
  wpn_seeker: 0.45, wpn_seeker_evo: 0.65, wpn_rail: 0.70, wpn_rail_evo: 0.85,
  wpn_flak: 0.55, wpn_flak_evo: 0.75, wpn_ion: 0.60, wpn_ion_evo: 0.75,
  wpn_drones: 0.25, wpn_drones_evo: 0.40, wpn_phoenix: 0.55, wpn_phoenix_evo: 0.80,
  wpn_bomb: 0.80, wpn_bomb_evo: 1.10, wpn_arc: 0.45, wpn_arc_evo: 0.70,
  pickup_xp: 0.20, level_up: 0.80, ui_pick: 0.30, impact_body: 0.18, wing_small_kill: 0.45,
  wing_heavy_kill: 0.85, hit: 0.35, roll: 0.35, parry: 0.35, cache_evolution: 1.40,
  heartbeat_low: 2, engine_loop: 8, afterburner_loop: 8,
};
const sfxLoops = new Set(['heartbeat_low', 'engine_loop', 'afterburner_loop']);
const music = {
  bgm_title: 45, bgm_combat_early: 60, bgm_combat_late: 60, bgm_ace: 60,
  bgm_victory: 5, bgm_defeat: 4,
};

function verifyFiles(folder, keys) {
  const expected = [...keys].sort();
  assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.mp3')).sort(), expected.map(key => `${key}.mp3`));
}

function verifyClip(folder, key, entry, samples, loop, model) {
  assert.ok(entry, key);
  const file = statSync(new URL(`${key}.mp3`, folder));
  assert.equal(entry.loop, loop, key);
  assert.equal(entry.samples, samples, key);
  assert.equal(entry.sampleRate, 44100, key);
  assert.equal(entry.durationSec, Number((samples / 44100).toFixed(5)), key);
  assert.equal(file.isFile(), true, key);
  assert.equal(entry.bytes, file.size, key);
  assert.ok(file.size > 0, key);
  if (model) {
    assert.equal(entry.source_model, model, key);
    assert.match(entry.source_take, /^[A-Za-z0-9]{20}$/);
  }
}

test('Survivors SFX and original Legacy samples match the shipped manifest', () => {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', directory), 'utf8'));
  const keys = new Set([...Object.keys(original), ...Object.keys(sfx)]);
  const legacy = new URL('legacy/', directory);
  const replacements = Object.keys(sfx).filter(name => Object.hasOwn(original, name));
  verifyFiles(directory, keys);
  verifyFiles(legacy, replacements);
  assert.deepEqual(Object.keys(manifest).sort(), [...keys].sort());
  for (const [name, seconds] of Object.entries(sfx)) {
    verifyClip(directory, name, manifest[name], Math.round(seconds * 44100), sfxLoops.has(name), 'eleven_text_to_sound_v3');
  }
  for (const [name, { loop, samples }] of Object.entries(original)) {
    const replaced = Object.hasOwn(sfx, name);
    verifyClip(replaced ? legacy : directory, name, replaced ? manifest[name].legacy : manifest[name], samples, loop,
      name.startsWith('wing_') ? 'eleven_text_to_sound_v2' : undefined);
  }
});

test('Survivors music ships six registered instrumental tracks including four loops', () => {
  const folder = new URL('../public/audio/bgm/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', folder), 'utf8'));
  verifyFiles(folder, Object.keys(music));
  assert.deepEqual(Object.keys(manifest).sort(), Object.keys(music).sort());
  for (const [name, seconds] of Object.entries(music)) {
    const loop = name !== 'bgm_victory' && name !== 'bgm_defeat';
    verifyClip(folder, name, manifest[name], seconds * 44100, loop, 'eleven_music_v2_5');
  }
});
