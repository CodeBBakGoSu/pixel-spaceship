// Survivors engagement, damage, and kill attribution over the first N seconds.
// Usage: node --experimental-strip-types tools/engagement-probe.mjs [--seconds 120] [--seeds 8] [--profile all|skilled|average|weak] [--unlocked 1]
import { createBot } from '../src/bot.ts';
import { observeDamage } from '../src/combat-feedback.ts';
import { BOT_PROFILE_IDS } from '../src/data/bot-profiles.ts';
import { WEAPON_IDS } from '../src/data/items.ts';
import { UNLOCK_QUESTS } from '../src/data/meta.ts';
import { createProfile } from '../src/meta.ts';
import { createStage, parseStageOptions, stepStage } from '../src/stage.ts';
import { TICKS_PER_SECOND } from '../src/stage-combat.ts';
import { World } from '../src/world.ts';

const args = { seconds: 120, seeds: 8, profile: 'all' };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
const seconds = Number(args.seconds), seeds = Number(args.seeds);
const profiles = args.profile === 'all' ? BOT_PROFILE_IDS : [args.profile];
const unlocked = args.unlocked === '1';

function probe(profile, seed) {
  const world = new World(seed);
  const ground = (x, z) => world.height(x, z);
  const hangar = createProfile();
  if (unlocked) for (const { metric, target } of UNLOCK_QUESTS) hangar.metrics[metric] = target;
  const stage = createStage({ ...parseStageOptions('?autoplay=1&mode=survivors'), seed, mobile: false, heat: 0, profile: hangar }, ground);
  const pilot = createBot(profile, seed);
  const killDistances = [], gnatKillDistances = [];
  const timeToKill = [], damageLedger = new Map();
  let preHitId, preHitHull;
  const weapons = Object.fromEntries(WEAPON_IDS.map(id => [id, { kills: 0, damage: 0, ticks: 0 }]));
  observeDamage(stage, (id, damage, _critical, _target, weapon) => {
    const firstHit = damageLedger.get(id)?.firstHit ?? stage.tick;
    damageLedger.set(id, { firstHit, weapon });
    if (weapon) weapons[weapon].damage += preHitId === id ? Math.min(damage, preHitHull) : damage;
    preHitId = undefined;
  });
  const hits = { gnat: 0, enemyContact: 0, projectile: 0, other: 0 };
  let damageTaken = 0;
  const events = {
    wingCue({ kind, actorId }) {
      // The synchronous hit cue runs before the hull changes. Clip overkill out of DPS.
      if (kind !== 'hit') return;
      const actor = stage.boss?.id === actorId ? stage.boss : stage.enemies.find(enemy => enemy.id === actorId);
      preHitId = actorId;
      preHitHull = actor?.hp ?? Infinity;
    },
    destroyed(kind, _elite, id, position) {
      const hit = damageLedger.get(id);
      if (hit) {
        timeToKill.push((stage.tick - hit.firstHit) / TICKS_PER_SECOND);
        if (hit.weapon) weapons[hit.weapon].kills++;
        damageLedger.delete(id);
      }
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
    const previousTick = stage.tick;
    stepStage(stage, pilot(stage, ground), ground, undefined, events);
    if (stage.tick > previousTick) {
      for (const id of WEAPON_IDS) if (stage.run.weaponLevels[id]) weapons[id].ticks += stage.tick - previousTick;
    }
  }
  return { profile, seed, survived: stage.phase !== 'lost', kills: stage.kills, hitsTaken: stage.hitsTaken, hits,
    damageTaken, hull: stage.hull, level: stage.level, seconds: stage.tick / TICKS_PER_SECOND,
    killDistances, gnatKillDistances, timeToKill, weapons };
}

const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
const median = values => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const fixed = value => Number.isFinite(value) ? Number(value.toFixed(1)) : null;
const sum = values => values.reduce((total, value) => total + value, 0);

function combatSummary(runs) {
  const totalKills = sum(runs.map(run => run.kills));
  const times = runs.flatMap(run => run.timeToKill);
  const weapons = Object.fromEntries(WEAPON_IDS.map(id => {
    const kills = sum(runs.map(run => run.weapons[id].kills));
    const damage = sum(runs.map(run => run.weapons[id].damage));
    const ticks = sum(runs.map(run => run.weapons[id].ticks));
    return [id, { kills, sharePct: fixed(100 * kills / totalKills), equippedSeconds: fixed(ticks / TICKS_PER_SECOND),
      damagePerSecond: ticks ? fixed(damage * TICKS_PER_SECOND / ticks) : null }];
  }));
  return {
    timeToKill: { mean: fixed(mean(times)), median: fixed(median(times)), samples: times.length },
    unattributedKills: totalKills - sum(Object.values(weapons).map(weapon => weapon.kills)),
    weapons,
  };
}

const summary = {};
const allRuns = [];
for (const profile of profiles) {
  const runs = Array.from({ length: seeds }, (_, i) => probe(profile, i + 1));
  allRuns.push(...runs);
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
    ...combatSummary(runs),
  };
}
console.log(JSON.stringify({ seconds, seeds, unlocked, summary, combined: combatSummary(allRuns) }, null, 2));
