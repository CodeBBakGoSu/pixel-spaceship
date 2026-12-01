import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';

const directory = new URL('../public/audio/sfx/', import.meta.url);
const expected = {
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

test('the shipped SFX match the entries in the playback manifest', () => {
  const files = readdirSync(directory).filter(name => name.endsWith('.mp3')).sort();
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', directory), 'utf8'));
  const keys = Object.keys(expected).sort();

  assert.deepEqual(files, keys.map(key => `${key}.mp3`));
  assert.deepEqual(Object.keys(manifest).sort(), keys);

  for (const [key, { loop, samples }] of Object.entries(expected)) {
    const entry = manifest[key];
    const file = statSync(new URL(`${key}.mp3`, directory));
    if (key.startsWith('wing_')) {
      assert.equal(entry.source_model, 'eleven_text_to_sound_v2');
      assert.match(entry.source_take, /^[A-Za-z0-9]{20}$/);
    }
    assert.equal(entry.loop, loop, key);
    assert.equal(entry.samples, samples, key);
    assert.equal(entry.sampleRate, 44100, key);
    assert.equal(file.isFile(), true, key);
    assert.equal(entry.bytes, file.size, key);
    assert.ok(file.size > 0, key);
  }
});
