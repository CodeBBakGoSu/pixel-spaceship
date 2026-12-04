// Survivors opening engagement probe: kill distance, kills, and hits by source over the first N seconds.
// Usage: node --experimental-strip-types tools/engagement-probe.mjs [--seconds 120] [--seeds 8] [--profile all|skilled|average|weak]
import { createBot } from '../src/bot.ts';
import { BOT_PROFILE_IDS } from '../src/data/bot-profiles.ts';
import { createStage, parseStageOptions, stepStage } from '../src/stage.ts';
import { TICKS_PER_SECOND } from '../src/stage-combat.ts';
import { World } from '../src/world.ts';

const args = { seconds: 120, seeds: 8, profile: 'all' };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
const seconds = Number(args.seconds), seeds = Number(args.seeds);
const profiles = args.profile === 'all' ? BOT_PROFILE_IDS : [args.profile];

function probe(profile, seed) {
  const world = new World(seed);
  const ground = (x, z) => world.height(x, z);
  const stage = createStage({ ...parseStageOptions('?autoplay=1&mode=survivors'), seed, mobile: false, heat: 0 }, ground);
  const pilot = createBot(profile, seed);
  const killDistances = [], gnatKillDistances = [];
  const hits = { gnat: 0, enemyContact: 0, projectile: 0, other: 0 };
  let damageTaken = 0;
  const events = {
    destroyed(kind, _elite, _id, position) {
      if (!position) return;
      const p = stage.player;
      const distance = Math.hypot(position.x - p.x, position.z - p.z, position.alt - p.altitude);
      (kind === 'gnat' ? gnatKillDistances : killDistances).push(distance);
    },
    hit(damage, x, z, _alt, shot) {
      damageTaken += damage;
      if (shot) { hits.projectile++; return; }
      const source = stage.enemies.find(enemy => enemy.x === x && enemy.z === z);
      if (!source) hits.other++;
      else if (source.kind === 'gnat') hits.gnat++;
      else hits.enemyContact++;
    },
  };
  const endTick = seconds * TICKS_PER_SECOND;
  let guard = 0;
  while ((stage.phase === 'playing' || stage.phase === 'draft' || stage.phase === 'chest') && stage.tick < endTick) {
    if (++guard > endTick * 4) throw new Error('probe stalled');
    stepStage(stage, pilot(stage, ground), ground, undefined, events);
  }
  return { profile, seed, survived: stage.phase !== 'lost', kills: stage.kills, hitsTaken: stage.hitsTaken, hits,
    damageTaken, hull: stage.hull, level: stage.level, seconds: stage.tick / TICKS_PER_SECOND, killDistances, gnatKillDistances };
}

const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
const median = values => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const fixed = value => Number.isFinite(value) ? Number(value.toFixed(1)) : null;

const summary = {};
for (const profile of profiles) {
  const runs = Array.from({ length: seeds }, (_, i) => probe(profile, i + 1));
  const kills = runs.flatMap(run => run.killDistances), gnats = runs.flatMap(run => run.gnatKillDistances);
  summary[profile] = {
    runs: runs.length, survival: `${runs.filter(run => run.survived).length}/${runs.length}`,
    kills: fixed(mean(runs.map(run => run.kills))),
    hitsTaken: fixed(mean(runs.map(run => run.hitsTaken))),
    gnatContactHits: fixed(mean(runs.map(run => run.hits.gnat))),
    enemyContactHits: fixed(mean(runs.map(run => run.hits.enemyContact))),
    projectileHits: fixed(mean(runs.map(run => run.hits.projectile))),
    otherHits: fixed(mean(runs.map(run => run.hits.other))),
    damageTaken: fixed(mean(runs.map(run => run.damageTaken))),
    endHull: fixed(mean(runs.map(run => run.hull))),
    level: fixed(mean(runs.map(run => run.level))),
    survivedSeconds: fixed(mean(runs.map(run => run.seconds))),
    killDistance: { mean: fixed(mean(kills)), median: fixed(median(kills)), samples: kills.length },
    gnatKillDistance: { mean: fixed(mean(gnats)), median: fixed(median(gnats)), samples: gnats.length },
  };
}
console.log(JSON.stringify({ seconds, seeds, summary }, null, 2));
