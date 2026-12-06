import { normalizeMetrics } from './meta.ts';
import { boostAirspeed } from './flight.ts';
import { aceHull, deployAce } from './ace.ts';
import { ACE } from './data/ace.ts';
import { GNAT, PHASES, PHASE_SECONDS, RUN_BOSS_SECONDS } from './data/phases.ts';
import { PHASE_REPAIR_SECONDS, SURVIVOR_START_HULL } from './data/run-balance.ts';
import { TICKS_PER_SECOND } from './stage-combat.ts';
import { BANDS } from './bands.ts';
import { BILLS, DRAFT_RULES, STAT_UPGRADES } from './data/items.ts';
import { HANGAR, HEAT_TIERS } from './data/meta.ts';
import { ENEMY_KINDS, SURVIVOR_ENEMY_STATS, survivorEnemyHull } from './enemy-kinds.ts';
import { openRunDraft, restoreRunDraft, runStats } from './progression.ts';
import { rngStream } from './stage-random.ts';
import type { Ground, StageState } from './stage-types.ts';
import { restoreWorldState } from './stage.ts';
import { groundAt } from './world.ts';
import { createMidbossScheduleAtTick } from './midboss-schedule.ts';
import { createPhaseDirectorAtTick } from './phase-director.ts';
import { createThreatBudget } from './threat-budget.ts';

export const CHECKPOINT_KEY = 'aster-wing.checkpoint.v1';
const VERSION = 3;
const phaseStarts = new Set(PHASES.slice(1).map(phase => phase.starts * TICKS_PER_SECOND));

function migrateIonCooldown(target: { ionReadyAt?: number | [number, number, number] }): void {
  const readyAt = target.ionReadyAt;
  if (typeof readyAt === 'number') target.ionReadyAt = [readyAt, readyAt, readyAt];
}

function rescaleHull(hull: number, before: number, after: number): number {
  return hull > 0 ? Math.max(1, Math.round(after * Math.min(1, hull / before))) : 0;
}

function migrateCombatBalance(state: StageState): void {
  const run = state.run! as NonNullable<StageState['run']> & { damageUpgrades?: number };
  const attack = STAT_UPGRADES['stat-atk'];
  const stacks = Math.min(attack.maxLevel, Math.round((run.damageUpgrades ?? 0) * 0.05 / attack.perLevel));
  run.statLevels = stacks > 0 ? { 'stat-atk': stacks } : {};
  delete run.damageUpgrades;
  state.hangar.hull *= HANGAR.hull.perLevel;
  const maxHull = SURVIVOR_START_HULL + state.hangar.hull + runStats(run).maxHullBonus;
  state.hull = rescaleHull(state.hull, state.maxHull, maxHull);
  state.maxHull = maxHull;

  if (state.phase === 'draft') {
    run.cards = [];
    state.draft = openRunDraft(run, state.hull > DRAFT_RULES.riskHull).map(card => card.id);
  }
  for (const reward of state.chestReveal ?? []) {
    if (reward.kind === 'upgrade' && String(reward.id) === 'damage') {
      reward.id = 'stat-atk';
      reward.level = stacks;
    }
  }
  delete (state.chests as { next?: number }).next;
  state.midbossSchedule = createMidbossScheduleAtTick(state.tick);

  const heat = HEAT_TIERS[state.heat];
  for (const enemy of state.enemies) {
    const seconds = (enemy.entry?.startedAt ?? state.tick - 1) / TICKS_PER_SECOND;
    const armored = enemy.gnatVariant === 'armored';
    const oldScale = 1.12 ** Math.min(3, Math.floor(seconds / PHASE_SECONDS));
    const before = enemy.maxHp ?? (enemy.kind === 'gnat' ? (armored ? GNAT.armored.hp : GNAT.hp)
      : Math.round(ENEMY_KINDS[enemy.kind].hp * oldScale * heat.armorScale));
    const after = survivorEnemyHull(enemy.kind, seconds, state.heat, enemy.gnatVariant);
    enemy.hp = rescaleHull(enemy.hp, before, after);
    if (enemy.maxHp !== undefined) enemy.maxHp = after;
  }
  for (const shot of state.shots) {
    if (shot.kind === 'hostile') {
      shot.damage = shot.hostileKind ? ACE.survivors.shotDamage : SURVIVOR_ENEMY_STATS.patrol.shot;
    }
  }
}

export function encodeCheckpoint(state: StageState): string | null {
  const active = state.phase === 'playing' || state.phase === 'draft' || state.phase === 'chest';
  if (!state.run || state.summary || !active || !phaseStarts.has(state.tick)) return null;
  return JSON.stringify({ version: VERSION, state });
}

export function decodeCheckpoint(raw: string | null, ground?: Ground): StageState | null {
  if (!raw) return null;
  try {
    const { version, state } = JSON.parse(raw) as { version: number; state?: StageState };
    if ((version !== 1 && version !== 2 && version !== VERSION)
      || !state || state.summary !== null || !phaseStarts.has(state.tick)) return null;
    if (state.phase !== 'playing' && state.phase !== 'draft' && state.phase !== 'chest') return null;
    if (state.run && state.streams && !state.streams.magnetDrop) state.streams.magnetDrop = rngStream(state.seed, 'magnet-drop');
    if (!state.run?.weaponLevels || !state.run.buffLevels || !state.run.evolutions || !state.run.draftRng
      || !state.streams?.spawn || !state.streams.chest || !state.streams.bills || !state.streams.combat || !state.streams.magnetDrop
      || !state.profile || !state.bills || !state.chests || !state.player || !state.arena
      || ![state.enemies, state.shots, state.pickups, state.effects, state.draft, state.picks].every(Array.isArray)
      || ![state.seed, state.rng, state.player.x, state.player.z, state.player.altitude, state.hull, state.maxHull, state.level]
        .every(Number.isFinite) || state.maxHull <= 0) return null;
    if (state.boosting && state.boostThrust === undefined) {
      // These saves used the old 172 → 155 m/s ignition curve; SPD scaled both speeds equally.
      const oldSpeed = boostAirspeed(state.boostTicks, { cruise: 88, boost: 155, ignition: 172 });
      state.boostThrust = Math.min(1, (oldSpeed - 88) / (88 * 0.8));
    }
    if (!state.run.statLevels) {
      if (version === VERSION) return null;
      migrateCombatBalance(state);
    }
    if (state.phase === 'draft' && Array.isArray(state.run.cards)) state.draft = restoreRunDraft(state.run).map(card => card.id);
    if (state.player.pitch === undefined) state.player.pitch = 0;
    else if (!Number.isFinite(state.player.pitch)) return null;
    if (state.lastStandReadyAt !== undefined
      && (!Number.isSafeInteger(state.lastStandReadyAt) || state.lastStandReadyAt < 0)) return null;
    state.profile.metrics = normalizeMetrics(state.profile.metrics);
    state.metrics = normalizeMetrics(state.metrics);
    if (!Array.isArray(state.killAltitudeTicks)) {
      state.killAltitudeTicks = (state.killBandTicks ?? [-1, -1, -1]).flatMap((tick, band) =>
        tick >= state.tick - 5 * TICKS_PER_SECOND ? [{ tick, alt: BANDS[band] }] : []);
    }
    if (version === 1 && state.bills.active) {
      const legacyTarget = state.bills.active.id === 'first-levy' ? 3
        : state.bills.active.id === 'high-recovery' ? 10 : null;
      const target = BILLS.find(bill => bill.id === state.bills.active!.id)?.demand;
      if (legacyTarget !== null && target && 'count' in target) {
        state.bills.active.progress = Math.round(state.bills.active.progress * target.count / legacyTarget);
      }
    }
    for (const enemy of state.enemies) migrateIonCooldown(enemy);
    if (state.boss?.kind === 'ace') migrateIonCooldown(state.boss);
    if (state.weaponFx?.length) state.weaponFx = state.weaponFx.filter(effect => effect.kind !== 'ground-fire');
    state.nextBayDrop = null;
    const oldWorld = !state.worldRegion;
    const terrain: Ground = ground ?? ((x, z) => groundAt(state.seed, x, z));
    restoreWorldState(state, terrain);
    if (state.tick === RUN_BOSS_SECONDS * TICKS_PER_SECOND && state.boss?.kind !== 'ace') {
      state.boss = deployAce(state, terrain);
      state.lock = null;
      if (state.phaseNotice) state.phaseNotice.phase = 'ace';
    } else if (oldWorld && state.boss?.entry) {
      state.boss = deployAce(state, terrain, state.boss);
    }
    if (state.boss?.kind === 'ace') {
      const maxHp = aceHull(state);
      if (state.boss.maxHp !== maxHp) {
        state.boss.hp = rescaleHull(state.boss.hp, state.boss.maxHp, maxHp);
        state.boss.maxHp = maxHp;
      }
    }
    if (state.run) {
      state.threatBudget ??= createThreatBudget();
      state.midbossSchedule ??= createMidbossScheduleAtTick(state.tick);
      state.phaseDirector ??= createPhaseDirectorAtTick(state.tick);
      state.phaseRepairMask ??= PHASE_REPAIR_SECONDS.reduce((mask, seconds, index) =>
        seconds * TICKS_PER_SECOND <= state.tick ? mask | (1 << index) : mask, 0);
    }
    return state;
  } catch {
    return null;
  }
}
