import { advanceBank, advanceBankDrive, advanceBankDrop, advanceBoostThrust, advancePitch, bankThrustFactor, bankYawRate, boostAirspeed,
  CRUISE_SPEED, pitchLimitScale, pitchSpeedFactor, pitchVerticalSpeed, playerFlightSpeeds } from './flight.ts';
import { fixedBand, SKIM, skimAltitude } from './bands.ts';
import { gnatBursts } from './combat-feedback.ts';
import { scaleTravel } from './data/speed.ts';
import { FLY_IN_WORLD, WORLD_SITES } from './data/world.ts';
import { isWater } from './world.ts';
import { advanceRoll, canRoll, rollBoltImmune, rollAltitude, rollLateralStep } from './roll.ts';
import { ROLL_CHORD_MS, ROLL_TURN_DEADZONE } from './data/roll.ts';
import { WAVE_FLY_IN_TICKS } from './fly-in.ts';
import type { CombatEvents } from './hostile-events.ts';
import { advanceManeuver, BODY_GRACE_TICKS, canManeuver, exitAltitude, MANEUVERS,
  flightCeiling, maneuverAllowsControl, TRAIL_SAMPLE_TICKS, turnExitBurst } from './maneuvers.ts';
import { ENEMY_KINDS, enemyContactDamage, isBodyHazard, isNewEnemyKind, type NewEnemyKind } from './enemy-kinds.ts';
import { addBomberEscort, advanceEnemies, formationIdForDefeat, makeEnemy, placeSkimEnemy, postponeEnemyShot, warnHarrier } from './stage-enemies.ts';
import { advancePhaseSpawns, relocateStragglers, spawnWave, trimEscorts, WAVES } from './spawn-director.ts';
import { advanceEchoWakes, recordWingBreak } from './wing-combat.ts';
import { advanceWingEncounters, launchWing } from './wing-encounters.ts';
import { setWingObserver } from './hostile-events.ts';
import { advancePhaseDirector } from './phase-director.ts';
import { random, rngStream } from './stage-random.ts';
import { GNAT, RUN_BOSS_SECONDS, RUN_END_SECONDS, SWARM_CAPS } from './data/phases.ts';
import { BILL_CREDIT_BONUS, LEGACY_BOSS_SECONDS, LEGACY_END_SECONDS, PICKUP_LIMIT,
  MAGNET_DROP_CHANCE, REGULAR_SALVAGE_MULTIPLIER, RUN_BEACON_LEAD_SECONDS, SALVAGE_CAPTURE_TICKS,
  SURVIVOR_START_HULL, SURVIVOR_XP_SCALE, WEAPON_FX_LIMIT } from './data/run-balance.ts';
import { HEAT_TIERS } from './data/meta.ts';
import { CHESTS, DRAFT_RULES } from './data/items.ts';
import { billXpScale, createBillState, finishBillTick, noteBillKill, noteBillPickup } from './bills.ts';
import { chestDefinition, chestEvolutions, collectChest, createChestState, dropCarrierChest, offerDeferredEvolution,
  rollChestRewards } from './chests.ts';
import { buffTuning } from './loadout.ts';
import { aceRank, createLegacyRunMetrics, createRunMetrics, draftPool, hangarLoadout, normalizeHeat, normalizeLegacyProfile,
  normalizeProfile, settleRun } from './meta.ts';
import { applyRunPick, banishRunCard, createProgression, evolveWeapon, openRunDraft,
  rerollRunDraft, rollBonusUpgrade, runStats, runXpCost, skipRunDraft, updateRunSlots, type DraftCard } from './progression.ts';
import { advanceRangedWeapons } from './ranged-weapons.ts';
import { advanceSupportWeapons } from './support-weapons.ts';
import type { SwarmObserver } from './swarm.ts';
import { advanceSwarmEvent } from './swarm-events.ts';
import { consumeMidbossCue, createMidbossSchedule, finishMidbossEncounter } from './midboss-schedule.ts';
import { createThreatBudget, trySpendThreat } from './threat-budget.ts';
import { advancePhasePacing, noteSortieKill } from './sortie-pacing.ts';
import { playerSpatialPoint, spheresOverlap3d } from './spatial.ts';
import { advanceSortieMiniboss, settleSortieMiniboss, startSortieMiniboss,
  type SortieBossHooks } from './sortie-bosses.ts';
import { assignEliteSquadChest, spawnEliteSquad } from './survivor-encounters.ts';
// --- S7e lane ---
import { advanceAce, beginAceDefeat, deployAce } from './ace.ts';
import { ACE } from './data/ace.ts';
import { stageAceFixture, stageRosterFixture } from './roster-fixture.ts';
import { ARENA, BEACON_SIGNAL_SECONDS, findRally, isLandmarkId, LANDMARKS, reachedWorldSite, updateWorldSites } from './reach.ts';
import {
  acquireAndFire, advanceAutoOrdnance, advanceEnemyHazards, advanceFlares, advanceRearBombs, advanceShots, angleTo, BANDS, BODY_RADIUS,
  clamp, fireHostile, HIT_WINDOW, hurtPlayer, inBand,
  MIN_ALTITUDE,
  openReversal, STEP, TICKS_PER_SECOND, WIPE_DURATION,
} from './stage-combat.ts';
import type { AcePhase, Band, ChestReward, DraftId, Ground, MagnetSourceKind, Maneuver, ManeuverKind, Outcome, Pickup,
  Position, StageInput, StageOptions, StageState } from './stage-types.ts';

export { activeAce } from './stage-combat.ts';
export const END_TICK = LEGACY_END_SECONDS * TICKS_PER_SECOND;
export const BOSS_TICK = LEGACY_BOSS_SECONDS * TICKS_PER_SECOND;
export const RUN_BOSS_TICK = RUN_BOSS_SECONDS * TICKS_PER_SECOND;
export const RUN_END_TICK = RUN_END_SECONDS * TICKS_PER_SECOND;
export const bossTick = (state: Pick<StageState, 'run'>): number => state.run ? RUN_BOSS_TICK : BOSS_TICK;
export const endTick = (state: Pick<StageState, 'run'>): number => state.run ? RUN_END_TICK : END_TICK;
export const beaconTick = (state: Pick<StageState, 'run'>): number =>
  state.run ? RUN_BOSS_TICK - RUN_BEACON_LEAD_SECONDS * TICKS_PER_SECOND : BEACON_SIGNAL_SECONDS * TICKS_PER_SECOND;
const LEGACY_VIEWS = ['overhead', 'chase', 'cockpit'] as const;
const seaLevel: Ground = () => 35;
const SURVIVOR_SPACE_SCALE = 1.5;
const SALVAGE_RANGE = {
  collect: scaleTravel(8), magnet: scaleTravel(32), legacyMagnet: scaleTravel(42), pullSpeed: scaleTravel(155),
  gain: scaleTravel(45), reversalGain: scaleTravel(75), altitudeWeight: scaleTravel(20) ** 2,
};

export function parseStageOptions(search: string): StageOptions {
  const q = new URLSearchParams(search);
  const v = q.get('view');
  const requestedFixture = q.get('fixture');
  const fixture = requestedFixture === 'warden' ? 'boss' : requestedFixture;
  const mode = q.get('mode');
  // --- S7e lane ---
  const phase = Number(q.get('phase'));
  const fixtureCue = q.get('cue');
  const survivorTime = mode === 'survivors' || (fixture === 'ace' || fixture === 'flare') && mode !== 'legacy';
  const seed = q.get('seed') ?? '';
  const time = q.has('t') ? Number(q.get('t')) : NaN;
  // --- S7d lane ---
  const fixtureCoordinate = (key: string) => {
    const value = Number(q.get(key));
    return Number.isFinite(value) ? clamp(value, -WORLD_SITES.fixtureExtent, WORLD_SITES.fixtureExtent) : 0;
  };
  return {
    seed: /^-?\d+$/.test(seed) && Number.isSafeInteger(Number(seed)) ? Number(seed) >>> 0 : 1,
    view: v === 'top' ? 'overhead' : v === 'overhead' || v === 'chase' || v === 'cockpit' ? v : null,
    fixture: fixture === 'stack' || fixture === 'draft' || fixture === 'boss' || fixture === 'pursuit' || fixture === 'flare'
      || fixture === 'reversal' || fixture === 'flyby' || fixture === 'rear-threat' || fixture === 'strafe'
      || fixture === 'ace' || fixture === 'roster' || fixture === 'world'
      || isLandmarkId(fixture) || isNewEnemyKind(fixture) ? fixture : null,
    time: Number.isFinite(time) ? clamp(time, 0, survivorTime ? RUN_END_SECONDS : LEGACY_END_SECONDS) : null,
    autoplay: q.get('autoplay') === '1',
    touch: q.get('touch') === '1',
    ...(fixture === 'ace' && (phase === 1 || phase === 2 || phase === 3) ? { acePhase: phase as AcePhase } : {}),
    ...((fixture === 'ace' || fixture === 'roster') && fixtureCue ? { fixtureCue } : {}),
    ...(mode === 'survivors' || mode === 'legacy' ? { mode } : {}),
    ...(fixture === 'world' ? { worldFixture: { x: fixtureCoordinate('x'), z: fixtureCoordinate('z'), skim: q.get('alt') === 'skim' } } : {}),
  };
}

export function requiredXp(level: number, survivor = false): number | null {
  return survivor ? runXpCost(level) : level === 1 ? 6 : level === 2 ? 10 : null;
}

function openDraft(state: StageState, pending: Outcome | null): void {
  if (state.run) {
    refreshDraftPool(state);
    state.draft = openRunDraft(state.run, state.hull > DRAFT_RULES.riskHull, state.chests.firstEvolutionPending).map(card => card.id);
  } else {
    const nextTwin: DraftId = state.twinRank === 1 ? 'twin-2' : 'twin-3';
    const choices: DraftId[] = [nextTwin];
    if (state.podRank === 1) choices.push('pods-2');
    if (state.twinDamage === 1) choices.push('twin-damage');
    if (state.podDamage === 1) choices.push('pods-damage');
    state.draft = choices.slice(0, 3);
  }
  state.phase = 'draft';
  state.resultPending = pending;
  state.boostRelease = true;
  state.boosting = false;
}

function finishDraft(state: StageState, id?: DraftId): void {
  const cost = requiredXp(state.level, !!state.run);
  if (cost === null) return;
  // A skip trades the card for keeping the XP toward the next level.
  if (id) state.xp -= cost;
  state.level++;
  if (id) state.picks.push(id);
  state.draft = [];
  state.graceUntil = state.tick + 18;
  resumePlay(state);
}

function resumePlay(state: StageState): void {
  const pending = state.resultPending;
  const nextCost = requiredXp(state.level, !!state.run);
  const captured = state.run && state.pickups.some(pickup => pickup.capture);
  if (pending && captured) {
    state.resultPending = null;
    finish(state, pending);
  } else if (offerDeferredEvolution(state)) {
    openChest(state, pending);
  } else if (nextCost !== null && state.xp >= nextCost) {
    openDraft(state, pending);
  } else {
    state.resultPending = null;
    if (pending) finish(state, pending);
    else state.phase = 'playing';
  }
}

export { chestEvolutions } from './chests.ts';

export function grantBonusUpgrade(state: StageState, rng: { rng: number }): ChestReward | null {
  if (!state.run) return null;
  refreshDraftPool(state);
  const hullBonus = runStats(state.run).maxHullBonus;
  const card = rollBonusUpgrade(state.run, rng);
  applyGearEffects(state, card, hullBonus);
  return { kind: 'upgrade', id: card.id, ...(card.nextLevel > card.currentLevel ? { level: card.nextLevel } : {}) };
}

function refreshDraftPool(state: StageState): void {
  if (state.run && !state.daily) Object.assign(state.run, draftPool(state.profile, state.metrics));
}

function openChest(state: StageState, pending: Outcome | null): void {
  if (state.chests.offer) state.hull = Math.min(state.maxHull, state.hull + chestDefinition(state.chests.offer).heal);
  state.phase = 'chest';
  state.resultPending = pending;
  state.boosting = false;
  state.boostRelease = true;
}

function resolveChest(state: StageState, choice: NonNullable<StageInput['chestPick']>): void {
  const { offer } = state.chests;
  const deferred = offer === 'first-evolution' && state.chests.firstEvolutionPending;
  if (!state.run) return;
  if (state.chestReveal) {
    if (choice === 'continue') {
      if (deferred && state.chestReveal.some(item => item.kind === 'evolution')) delete state.chests.firstEvolutionPending;
      else if (offer) state.chests.opened++;
      state.chests.offer = null;
      state.chestReveal = null;
      state.graceUntil = state.tick + 18;
      resumePlay(state);
    }
    return;
  }
  if (!offer || choice === 'continue') return;
  const candidates = chestEvolutions(state);
  if (candidates.length ? choice === 'open' || !candidates.includes(choice) : choice !== 'open') return;
  const evolved = choice === 'open' ? null : evolveWeapon(state.run, choice);
  const reward: ChestReward[] = evolved ? [{ kind: 'evolution', id: evolved }] : [];
  const upgrades = deferred ? 0 : rollChestRewards(state, offer, !!evolved);
  for (let i = 0; i < upgrades; i++) {
    const upgrade = grantBonusUpgrade(state, state.streams.chest);
    if (upgrade) reward.push(upgrade);
  }
  if (offer === 'first-evolution' && !evolved) state.chests.firstEvolutionPending = true;
  state.chestReveal = reward;
}

function selectDraft(state: StageState, id: DraftId): void {
  if (!state.draft.includes(id)) return;
  const run = state.run;
  if (run) {
    const offer = run.cards.find(card => card.id === id);
    if (!offer) return;
    const hullBonus = runStats(run).maxHullBonus;
    const card = applyRunPick(run, offer.id);
    if (!card) return;
    applyGearEffects(state, card, hullBonus);
  } else {
    if (id === 'twin-2') state.twinRank = 2;
    if (id === 'twin-3') state.twinRank = 3;
    if (id === 'pods-2') state.podRank = 2;
    if (id === 'twin-damage') state.twinDamage = 2;
    if (id === 'pods-damage') state.podDamage = 2;
  }
  finishDraft(state, id);
}

function applyGearEffects(state: StageState, card: DraftCard, previousHullBonus: number): void {
  const run = state.run!;
  const hullGain = runStats(run).maxHullBonus - previousHullBonus;
  const repair = card.id === 'repair' ? DRAFT_RULES.repairHull : 0;
  const risk = card.variant === 'risky' ? DRAFT_RULES.riskHull : 0;
  state.maxHull += hullGain;
  state.hull = Math.min(state.maxHull, state.hull + hullGain + repair - risk);
  if (card.id === 'refuel') state.boost = 1;
  state.twinRank = (run.weaponLevels.twin ?? 1) >= 3 ? 3 : run.weaponLevels.twin === 2 ? 2 : 1;
  state.podRank = (run.weaponLevels.pods ?? 0) >= 2 ? 2 : 1;
}

const fixtureBands: Record<NewEnemyKind, Band> = {
  skimmer: 0, spotter: 2, hound: 1, 'twin-chaser': 1, flanker: 2, crosswing: 1,
  harrier: 1, diver: 2, manta: 2, mender: 1, bomber: 1, turret: 1, electrode: 1, afterimage: 1,
};

function applyFixture(state: StageState, options: StageOptions, ground: Ground): void {
  const { fixture } = options;
  if (!fixture || fixture === 'world') return;
  const landmark = isLandmarkId(fixture) ? LANDMARKS[fixture] : null;
  const seconds = landmark ? BEACON_SIGNAL_SECONDS : fixture === 'draft' ? 45 : fixture === 'boss' ? 108
    : fixture === 'ace' ? bossTick(state) / TICKS_PER_SECOND : 30;
  state.tick = seconds * TICKS_PER_SECOND;
  state.nextWave = WAVES.findIndex(wave => wave.time > seconds);
  // --- S7e lane ---
  if (fixture === 'ace' || fixture === 'boss') {
    state.nextWave = WAVES.length;
    stageAceFixture(state, options.acePhase ?? 1, options.fixtureCue, fixture === 'boss');
  } else if (fixture === 'roster') {
    state.nextWave = WAVES.length;
    stageRosterFixture(state, ground, options.fixtureCue);
  } else if (landmark) {
    Object.assign(state.player, { x: landmark.x, z: landmark.z - scaleTravel(70), altitude: landmark.alt });
  } else if (fixture === 'electrode' || fixture === 'afterimage') {
    state.nextWave = WAVES.length;
    launchWing(state, fixture === 'electrode' ? 'barrier' : 'wake', ground);
  } else if (isNewEnemyKind(fixture)) {
    state.nextWave = WAVES.length;
    const p = state.player;
    if (fixture === 'skimmer') Object.assign(p, { x: LANDMARKS.strait.x, z: LANDMARKS.strait.z + 14 - scaleTravel(62) });
    if (fixture === 'turret') Object.assign(p, { x: LANDMARKS.ridge.x - scaleTravel(18),
      z: LANDMARKS.ridge.z - scaleTravel(65), altitude: 130 });
    const x = fixture === 'turret' ? LANDMARKS.ridge.x : p.x + (fixture === 'skimmer' ? 12 : fixture === 'hound' ? 0 : scaleTravel(12));
    const z = p.z + scaleTravel(fixture === 'spotter' ? 90 : fixture === 'turret' ? 65 : 62);
    const enemy = makeEnemy(state, x, z, fixtureBands[fixture], fixture);
    placeSkimEnemy(enemy, ground);
    state.enemies.push(enemy);
    if (fixture === 'crosswing') {
      const mate = makeEnemy(state, x + scaleTravel(18), z + scaleTravel(6), fixtureBands[fixture], fixture);
      placeSkimEnemy(mate, ground);
      enemy.crosswing = { mate: mate.id, side: -1 };
      mate.crosswing = { mate: enemy.id, side: 1 };
      state.enemies.push(mate);
    }
    if (fixture === 'bomber') addBomberEscort(state, enemy, ground);
  } else if (fixture === 'stack') {
    for (const band of [0, 1, 2] as const) {
      state.enemies.push(makeEnemy(state, state.player.x, state.player.z + scaleTravel(60), band));
    }
  } else if (fixture === 'pursuit') {
    const p = state.player;
    for (const [band, lateral, aft] of [[0, -10, 73], [1, -5, 66], [1, 5, 74], [2, 8, 81]] as const) {
      const enemy = makeEnemy(state, p.x + scaleTravel(lateral), p.z - scaleTravel(aft), band);
      enemy.yaw = p.yaw;
      state.enemies.push(enemy);
    }
  } else if (fixture === 'flare') {
    const p = state.player;
    state.nextWave = WAVES.length;
    if (state.run) state.run.weaponLevels.phoenix = 5;
    state.podsAt = state.tick + 150;
    for (const [band, lateral, aft, kind] of [
      [1, -6, 22, 'hound'], [1, 7, 29, 'hound'], [0, 52, 80, 'patrol'], [2, 10, 40, 'patrol'],
    ] as const) {
      const enemy = makeEnemy(state, p.x + scaleTravel(lateral), p.z - scaleTravel(aft), band, kind);
      enemy.yaw = p.yaw;
      state.enemies.push(enemy);
    }
  } else if (fixture === 'reversal') {
    const p = state.player;
    state.nextWave = WAVES.length;
    for (const [lateral, aft] of [[-18, 72], [-8, 76], [2, 82], [10, 88], [20, 94], [30, 100]]) {
      const enemy = makeEnemy(state, p.x + scaleTravel(lateral), p.z - scaleTravel(aft), 2);
      enemy.yaw = p.yaw;
      state.enemies.push(enemy);
    }
    state.enemies.push(makeEnemy(state, p.x - scaleTravel(15), p.z - scaleTravel(101), 0));
  } else if (fixture === 'flyby') {
    const p = state.player;
    p.z -= scaleTravel(48);
    p.altitude = BANDS[2] - 11;
    state.nextWave = WAVES.length;
    for (const [lateral, aft, band, kind] of [[-26, 53, 2, 'interceptor'], [31, 64, 1, 'patrol']] as const) {
      const enemy = makeEnemy(state, p.x + scaleTravel(lateral), p.z - scaleTravel(aft), band, kind);
      enemy.yaw = p.yaw;
      state.enemies.push(enemy);
    }
  } else if (fixture === 'rear-threat') {
    const p = state.player;
    state.speed = playerFlightSpeeds(state.run).cruise;
    state.nextWave = WAVES.length;
    state.enemies.push(makeEnemy(state, p.x - scaleTravel(17), p.z - scaleTravel(62), 2),
      makeEnemy(state, p.x + scaleTravel(16), p.z - scaleTravel(74), 0));
    fireHostile(state, { x: p.x, z: p.z - scaleTravel(48), alt: p.altitude }, scaleTravel(78));
  } else if (fixture === 'strafe') {
    const p = state.player;
    p.altitude = BANDS[2];
    state.nextWave = WAVES.length;
    state.enemies.push(
      makeEnemy(state, p.x + scaleTravel(8), p.z + scaleTravel(89), 1),
      makeEnemy(state, p.x - scaleTravel(60), p.z + scaleTravel(99), 1),
      makeEnemy(state, p.x - scaleTravel(18), p.z + scaleTravel(83), 0),
    );
  } else if (fixture === 'draft') {
    state.xp = state.salvage = requiredXp(1, !!state.run)!;
    state.salvageBands[1] = state.xp;
    openDraft(state, null);
  }
}

export function createStage(options: StageOptions = parseStageOptions(''), ground: Ground = seaLevel): StageState {
  const x = ARENA.x, z = ARENA.z - 85;
  const survivor = options.mode === 'survivors' || (options.fixture === 'ace' || options.fixture === 'flare') && options.mode !== 'legacy';
  const profile = survivor ? normalizeProfile(options.profile) : normalizeLegacyProfile(options.profile);
  const daily = survivor && !!options.daily;
  const hangar = hangarLoadout(profile, daily);
  const rank = options.aceRank ?? aceRank(profile);
  const run = survivor ? createProgression(options.seed, {
    ...draftPool(daily ? normalizeProfile(null) : profile),
    rank, rerolls: hangar.rerolls, banishes: hangar.banishes, skips: hangar.skips,
  }) : null;
  if (daily && run) run.weaponSlots = run.buffSlots = DRAFT_RULES.maxSlots;
  const hull = survivor ? SURVIVOR_START_HULL + hangar.hull : 8;
  const state: StageState = {
    phase: options.fixture || options.autoplay || options.time !== null ? 'playing' : 'title',
    paused: false, resultPending: null, seed: options.seed, rng: options.seed, nextId: 0, nextVolley: 0, tick: 0, nextWave: 0,
    run, profile, daily, hangar, metrics: run ? createRunMetrics() : createLegacyRunMetrics(),
    killBandTicks: [-1, -1, -1], ...(run ? { killAltitudeTicks: [] } : {}),
    ejectorUsed: false, summary: null, phaseNotice: null, bills: createBillState(), lastHitTick: -1,
    ...(run ? { phaseRepairMask: 0, threatBudget: createThreatBudget(), midbossSchedule: createMidbossSchedule() } : {}),
    chests: createChestState(!survivor), chestReveal: null,
    swarmCap: (options.mobile ?? options.touch) ? SWARM_CAPS.mobile : SWARM_CAPS.desktop,
    aceRank: rank,
    heat: daily ? 0 : normalizeHeat(options.heat),
    weaponFireAt: {}, railChargeAt: null, seekerEchoAt: -1, weaponFx: [], ionWake: [], orbitDrones: [], nextBayDrop: null,
    streams: { spawn: rngStream(options.seed, 'spawn'), chest: rngStream(options.seed, 'chest'),
      bills: rngStream(options.seed, 'bills'), combat: rngStream(options.seed, 'combat'),
      ...(run ? { magnetDrop: rngStream(options.seed, 'magnet-drop') } : {}) },
    view: options.view ?? (options.fixture === 'pursuit' || options.fixture === 'flare' ? 'chase' : 'overhead'), initialView: options.view, wipe: 0, viewTag: 0,
    arena: { ...ARENA, radius: ARENA.radius * (survivor ? SURVIVOR_SPACE_SCALE : 1) }, boundaryWarning: false,
    player: { x, z, altitude: survivor ? ground(x, z) + 90 : Math.max(BANDS[1], ground(x, z) + 22), yaw: 0, bank: 0, pitch: 0 },
    speed: 0, climbRate: 0, hull, maxHull: hull, hitsTaken: 0, rank: null, invulnerability: 0,
    boost: 1, boosting: false, boostTicks: 0, rearBombs: [], enemyMines: [],
    flares: [], flareHit: null, rearGlimpse: null,
    maneuver: null, maneuverTrail: null, maneuverReadyAt: 0, bodyGraceUntil: 0, reversal: null,
    xp: 0, xpRemainder: 0, level: 1, kills: 0, salvage: 0, salvageBands: [0, 0, 0],
    draft: [], picks: [], graceUntil: 0, boostRelease: false, twinRank: 1, podRank: 1, twinDamage: 1, podDamage: 1,
    twinAt: 0, strafeAt: 0, podsAt: 0, score: 0, enemies: [], pickups: [], shots: [], effects: [], boss: null,
    ...(run ? { sortieBoss: null, midbossSchedule: createMidbossSchedule() } : {}), lock: null,
    wrongLayer: null, altitudeHint: null,
  };
  applyFixture(state, options, ground);
  // --- S7d lane ---
  if (options.worldFixture) {
    const { x, z, skim } = options.worldFixture;
    const floor = ground(x, z);
    Object.assign(state.player, { x, z, altitude: skim ? skimAltitude(floor)
      : state.run ? floor + FLY_IN_WORLD.clearance : Math.max(BANDS[1], floor + FLY_IN_WORLD.clearance) });
    if (skim) state.player.skim = isWater(floor) ? 'water' : 'land';
  }
  updateWorldSites(state, ground);
  return state;
}

function finish(state: StageState, outcome: Outcome, terminalTick = state.tick): void {
  if (state.run && state.pickups.some(pickup => pickup.capture)) {
    state.pendingFinish = { outcome, terminalTick, settlementTick: terminalTick };
    state.resultPending = null;
    state.phase = 'playing';
    state.boosting = false;
    state.paused = false;
    return;
  }
  state.phase = outcome;
  state.boosting = false;
  state.resultPending = null;
  const hits = state.hitsTaken;
  state.rank = hits === 0 ? 'S' : hits <= 2 ? 'A' : hits === 3 ? 'B' : 'C';
  if (outcome === 'clear') state.score += ACE.defeat.score;
  if (state.run && !state.summary) {
    const settlement = settleRun(state.profile, state.metrics, {
      outcome, score: state.score, credits: state.run.credits, heat: state.heat,
    });
    state.summary = { seconds: terminalTick / TICKS_PER_SECOND, aceCache: outcome === 'clear',
      credits: state.daily ? 0 : settlement.credits, unlocked: state.daily ? [] : settlement.unlocked };
    if (!state.daily) state.profile = settlement.profile;
  }
}

function startManeuver(state: StageState, kind: ManeuverKind, turn: number, ground: Ground, events?: CombatEvents): void {
  if (state.run) state.metrics.maneuvers++;
  const p = state.player, spec = MANEUVERS[kind];
  // --- S7d lane ---
  const skimExit = kind === 'split-s' && (state.run ? !!p.skim : p.skim || fixedBand(p.altitude) === 0);
  const maneuver: Maneuver = {
    kind, elapsed: 0, yaw: p.yaw,
    altitude: p.altitude, exitAltitude: exitAltitude(p.altitude, kind, ground(p.x, p.z), !!p.skim,
      !!state.run, flightCeiling(ground(p.x, p.z), !!state.run)), side: turn < 0 ? -1 : 1,
    ...(state.run ? { altitudeFloor: Math.max(MIN_ALTITUDE, skimAltitude(ground(p.x, p.z))),
      altitudeCeiling: flightCeiling(ground(p.x, p.z), true) } : {}),
    ...(skimExit ? { skimExit: true as const } : {}),
  };
  if (kind === 'immelmann') delete p.skim;
  state.maneuver = maneuver;
  const trail = state.maneuverTrail = {
    kind, startTick: state.tick, yaw: p.yaw, side: maneuver.side, exitAltitude: maneuver.exitAltitude,
    limited: (kind === 'immelmann' || kind === 'split-s') && maneuver.exitAltitude === p.altitude,
    points: [{ x: p.x, z: p.z, alt: p.altitude }], pursuers: [] as number[],
  };
  state.boost -= spec.boost;
  state.boostRelease = true;
  state.lock = state.wrongLayer = state.altitudeHint = null;

  const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  const until = state.tick + (kind === 'immelmann' || kind === 'split-s' ? spec.flipTick : spec.ticks) + 30;
  for (const enemy of state.enemies) {
    if (enemy.entry || enemy.kind === 'gnat') continue;
    const dx = enemy.x - p.x, dz = enemy.z - p.z;
    const aft = -dx * fx - dz * fz, lateral = dx * fz - dz * fx;
    if (enemy.hp && enemy.kind !== 'turret' && aft > scaleTravel(3) && Math.hypot(dx, dz) <= scaleTravel(190)) trail.pursuers.push(enemy.id);
    warnHarrier(state, enemy, maneuver, aft, lateral, events);
    const matchesExit = state.run ? Math.abs(enemy.alt - maneuver.exitAltitude) <= BODY_RADIUS * 2
      : inBand(enemy.alt, maneuver.exitAltitude);
    if (enemy.kind === 'turret' || enemy.kind === 'skimmer' || enemy.maneuver || !matchesExit) continue;
    if (aft <= 0 || Math.abs(lateral) > aft * Math.tan(25 * Math.PI / 180)) continue;
    if (aft >= scaleTravel(34) && aft <= scaleTravel(140)) {
      const targetAft = scaleTravel(64);
      const lane = clamp(lateral + (enemy.id % 3 - 1) * scaleTravel(3), -scaleTravel(28), scaleTravel(28));
      enemy.course = { target: { x: p.x - fx * targetAft + fz * lane, z: p.z - fz * targetAft - fx * lane },
        speed: scaleTravel(enemy.kind === 'interceptor' ? 40 : 32), until };
    }
    if (enemy.course) {
      enemy.maneuverAt = Math.max(enemy.maneuverAt, until);
    }
  }
}

function reverseHeading(state: StageState, entryYaw: number): void {
  const p = state.player, fx = Math.sin(entryYaw), fz = Math.cos(entryYaw);
  p.yaw = Math.atan2(-fx, -fz);
  for (const enemy of state.enemies) {
    const dx = enemy.x - p.x, dz = enemy.z - p.z;
    if (dx * fx + dz * fz < 0 && Math.hypot(dx, dz) <= scaleTravel(160)) postponeEnemyShot(enemy, state.tick + 25);
  }
}

function fly(state: StageState, input: StageInput, ground: Ground, grace: boolean, controlled: boolean): void {
  const p = state.player, maneuver = state.maneuver, roll = state.roll;
  const speeds = playerFlightSpeeds(state.run);
  const ceiling = flightCeiling(ground(p.x, p.z), !!state.run);
  if (!input.boost) state.boostRelease = false;
  const boostHeld = controlled && !grace && !!input.boost && !state.boostRelease;
  const priorBoost = state.boosting;
  const agility = buffTuning(state, 'vector-thrusters')?.agilityScale ?? 1;
  state.boosting = boostHeld && state.boost > 0;
  state.boostTicks = state.boosting ? (priorBoost ? state.boostTicks + 1 : 1) : 0;
  if (state.run && (state.boosting || priorBoost || state.boostThrust)) {
    // A staged boost fixture can start at full thrust before the first simulated input.
    state.boostThrust = advanceBoostThrust(state.boostThrust ?? Number(priorBoost), state.boosting, STEP);
  }
  if (maneuver?.kind !== 'j-turn') state.boost = clamp(state.boost + (boostHeld ? -0.5 : 0.35 * agility) * STEP, 0, 1);
  const climb = clamp(input.climb ?? 0, -1, 1);
  let altitude = p.altitude + (p.bankDrop ?? 0);
  let skimOnExit = false;
  if (maneuver && !controlled) {
    const motion = advanceManeuver(maneuver);
    const travelScale = speeds.cruise / CRUISE_SPEED;
    state.speed = motion.speed * travelScale;
    p.pitch = 0;
    p.bank = 0;
    if (p.bankDrive) p.bankDrive = 0;
    const fx = Math.sin(maneuver.yaw), fz = Math.cos(maneuver.yaw);
    p.x += (fx * motion.distance + fz * motion.slide) * travelScale;
    p.z += (fz * motion.distance - fx * motion.slide) * travelScale;
    altitude = motion.altitude;
    if (motion.reverse) {
      skimOnExit = !!maneuver.skimExit;
      reverseHeading(state, maneuver.yaw);
      state.maneuverReadyAt = state.tick + MANEUVERS[maneuver.kind].cooldown;
      if (maneuver.kind !== 'j-turn' && state.maneuverTrail) openReversal(state, state.maneuverTrail.pursuers);
    }
  } else {
    if (maneuver) maneuver.elapsed++;
    const turn = roll ? 0 : clamp(input.turn ?? 0, -1, 1);
    const drive = advanceBankDrive(p.bankDrive ?? 0, turn, STEP);
    if (drive || p.bankDrive !== undefined) p.bankDrive = drive;
    p.bank = advanceBank(p.bank, turn, STEP, drive);
    if (!roll) {
      const yaw = p.yaw + bankYawRate(p.bank, turn, state.boosting) * agility * STEP;
      p.yaw = angleTo(0, Math.sin(yaw), Math.cos(yaw));
    }
    if (roll || (p.skim && climb <= SKIM.inputThreshold)) {
      p.pitch = 0;
    } else {
      // Round out the commanded angle using the clearance at the start of the tick.
      const follow = skimAltitude(ground(p.x, p.z));
      const floor = climb < -SKIM.inputThreshold ? follow - SKIM.entryDepth : climb < 0 ? Math.max(MIN_ALTITUDE, follow) : MIN_ALTITUDE;
      const command = climb * pitchLimitScale(climb, p.altitude, floor, ceiling);
      p.pitch = advancePitch(p.pitch, command, STEP);
    }
    let thrust = speeds.cruise * (1 + turnExitBurst(state));
    if (state.run) {
      const boosted = speeds.cruise + (speeds.boost - speeds.cruise) * (state.boostThrust ?? 0);
      thrust = Math.max(thrust, boosted);
    } else if (state.boosting) {
      thrust = boostAirspeed(state.boostTicks);
    }
    state.speed = thrust * bankThrustFactor(p.bank, turn);
    if (!maneuver && !roll) state.speed *= pitchSpeedFactor(p.pitch);
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    p.x += fx * state.speed * STEP;
    p.z += fz * state.speed * STEP;
    if (roll) {
      const lateral = rollLateralStep(roll);
      p.x += fz * lateral;
      p.z -= fx * lateral;
      altitude = rollAltitude(roll);
    }
  }
  // --- S7d lane ---
  state.boundaryWarning = false;
  const prior = p.altitude;
  const groundHeight = ground(p.x, p.z);
  const follow = skimAltitude(groundHeight);
  const floor = Math.max(MIN_ALTITUDE, follow);
  if (controlled && !roll) {
    // The residual pitch can still point at the limit after the stick reverses.
    const limit = climb < -SKIM.inputThreshold ? follow - SKIM.entryDepth : floor;
    const scale = pitchLimitScale(p.pitch, prior, limit, ceiling);
    altitude = (p.skim ? follow : altitude) + pitchVerticalSpeed(state.speed, p.pitch, agility) * scale * STEP;
  }
  const descending = controlled && !roll && climb < -SKIM.inputThreshold && altitude <= follow;
  if (skimOnExit || descending || (p.skim && (!controlled || roll || climb <= SKIM.inputThreshold))) {
    const clearance = clamp(SKIM.clearance + (roll ? altitude - roll.altitude : 0), SKIM.minClearance, SKIM.maxClearance);
    p.altitude = groundHeight + clearance;
    p.skim = isWater(groundHeight) ? 'water' : 'land';
    p.pitch = 0;
    if (p.bankDrop) p.bankDrop = 0;
    state.climbRate = (p.altitude - prior) / STEP;
    return;
  }
  if (p.skim) delete p.skim;
  const hold = clamp(altitude, floor, ceiling);
  if (controlled && !roll) {
    const drop = advanceBankDrop(p.bankDrop ?? 0, p.bank, STEP);
    p.altitude = clamp(hold - drop, floor, ceiling);
    // Retain only the drop the terrain clamp allowed, so leveling cannot climb above the hold altitude.
    if (drop || p.bankDrop !== undefined) p.bankDrop = hold - p.altitude;
  } else {
    p.altitude = hold;
    if (p.bankDrop) p.bankDrop = 0;
  }
  state.climbRate = (p.altitude - prior) / STEP;
}

export function dropMagnet(state: StageState, source: { sourceEventId: number; sourceKind: MagnetSourceKind; position: Position },
  events?: CombatEvents): Pickup | null {
  const stream = state.streams.magnetDrop;
  if (!state.run || !stream || random(stream) >= MAGNET_DROP_CHANCE) return null;
  const pickup: Pickup = { ...source.position, id: ++state.nextId, kind: 'magnet', xp: 0, born: state.tick,
    source: { eventId: source.sourceEventId, kind: source.sourceKind } };
  state.pickups.push(pickup);
  events?.pickupDropped?.(pickupEvent(pickup, state.tick));
  return pickup;
}

export const SORTIE_BOSS_HOOKS: SortieBossHooks = {
  consumeMidbossCue,
  finishMidbossEncounter,
  trySpendThreat,
  dropMagnet,
};

function pickupEvent(pickup: Pickup, tick: number, sourceEventId?: number) {
  const eventSource = sourceEventId ?? pickup.source?.eventId;
  return { pickupId: pickup.id, kind: pickup.kind ?? 'salvage', position: { x: pickup.x, z: pickup.z, alt: pickup.alt }, tick,
    ...(eventSource === undefined ? {} : { sourceEventId: eventSource }) };
}

function mergeSalvage(state: StageState): void {
  const pickups = state.pickups;
  while (pickups.length > PICKUP_LIMIT) {
    let addedIndex = -1;
    for (let i = pickups.length - 1; i >= 0; i--) {
      if (pickups[i].kind !== 'magnet' && !pickups[i].capture) {
        addedIndex = i;
        break;
      }
    }
    if (addedIndex < 0) break;
    const added = pickups[addedIndex];
    if (!added) break;
    pickups.splice(addedIndex, 1);
    let closest: Pickup | undefined, distance = Infinity;
    for (const pickup of pickups) {
      if (pickup.kind === 'magnet' || pickup.capture || !!added.recovery !== !!pickup.recovery) continue;
      const range = (added.x - pickup.x) ** 2 + (added.z - pickup.z) ** 2
        + (added.alt - pickup.alt) ** 2 * SALVAGE_RANGE.altitudeWeight;
      if (range < distance) {
        closest = pickup;
        distance = range;
      }
    }
    if (!closest) {
      pickups.splice(addedIndex, 0, added);
      break;
    }
    closest.xp += added.xp;
    closest.born = Math.max(closest.born, added.born);
    if (added.captureRequestTicks !== undefined) {
      closest.captureRequestTicks = Math.min(closest.captureRequestTicks ?? added.captureRequestTicks, added.captureRequestTicks);
      closest.pulling = true;
    }
  }
}

// --- S7d lane ---
function creditSalvage(state: StageState, pickup: Pick<Pickup, 'alt' | 'xp' | 'skim'>,
  tick = state.tick): { xp: number; credits: number } {
  const beacon = buffTuning(state, 'salvage-beacon');
  const xpScale = state.run ? SURVIVOR_XP_SCALE * billXpScale(state) * state.hangar.xpScale : 1;
  const adjusted = pickup.xp * (beacon?.xpScale ?? 1) * xpScale + state.xpRemainder;
  const whole = Math.floor(adjusted + 1e-9);
  state.xp += whole;
  state.xpRemainder = Math.max(0, adjusted - whole);
  state.salvage += pickup.xp;
  const credits = state.run ? pickup.xp * (beacon?.creditScale ?? 1) : 0;
  if (state.run) {
    state.run.credits += credits;
    state.metrics.orbs++;
    noteBillPickup(state, pickup, tick);
  }
  const band = pickup.skim ? 0 : fixedBand(pickup.alt);
  state.salvageBands[band] += pickup.xp;
  return { xp: whole, credits };
}

function reportPickupContact(events: CombatEvents | undefined, pickup: Pickup, tick: number): void {
  events?.pickupContacted?.(pickupEvent(pickup, tick));
}

function reportPickupCollected(state: StageState, pickup: Pickup, events: CombatEvents | undefined,
  sourceAlt = pickup.capture?.origin.alt ?? pickup.alt, tick = state.tick): void {
  const reward = creditSalvage(state, { ...pickup, alt: sourceAlt }, tick);
  events?.pickupCollected?.({ ...pickupEvent(pickup, tick), ...reward,
    playerPosition: { x: state.player.x, z: state.player.z, alt: state.player.altitude } });
}

const SALVAGE_TRAIL_START = 0.75;

function capturePickup(state: StageState, pickup: Pickup, range: number, requestedTicks?: number): void {
  const p = state.player;
  const wingX = Math.cos(p.yaw), wingZ = -Math.sin(p.yaw);
  const side = (pickup.x - p.x) * wingX + (pickup.z - p.z) * wingZ < 0 ? -1 : 1;
  const ordinaryTicks = Math.max(1, Math.ceil(SALVAGE_CAPTURE_TICKS * Math.min(range, SALVAGE_RANGE.magnet) / SALVAGE_RANGE.magnet));
  const durationTicks = Math.min(ordinaryTicks, Math.max(1, Math.trunc(requestedTicks ?? ordinaryTicks)));
  pickup.capture = { capturedAtTick: state.tick,
    arriveAtTick: state.tick + durationTicks,
    origin: { x: pickup.x, z: pickup.z, alt: pickup.alt },
    curve: { x: wingX * side, z: wingZ * side, amount: Math.min(3.5, range * 0.06) } };
  delete pickup.captureRequestTicks;
  pickup.pulling = false;
  delete pickup.collected;
}

function advanceCapturedPickup(state: StageState, pickup: Pickup, events?: CombatEvents, tick = state.tick): boolean {
  const p = state.player, { capturedAtTick, arriveAtTick, origin, curve } = pickup.capture!;
  const duration = Math.max(1, arriveAtTick - capturedAtTick);
  const progress = clamp((tick - capturedAtTick) / duration, 0, 1);
  const arc = Math.sin(Math.PI * progress) * curve.amount;
  pickup.x = origin.x + (p.x - origin.x) * progress + curve.x * arc;
  pickup.z = origin.z + (p.z - origin.z) * progress + curve.z * arc;
  pickup.alt = origin.alt + (p.altitude - origin.alt) * progress;
  pickup.pulling = progress >= SALVAGE_TRAIL_START;
  if (tick < arriveAtTick) return true;
  pickup.x = p.x;
  pickup.z = p.z;
  pickup.alt = p.altitude;
  reportPickupCollected(state, pickup, events, undefined, tick);
  return false;
}

function advanceCapturedPickups(state: StageState, events?: CombatEvents, tick = state.tick): void {
  state.pickups = state.pickups.filter(pickup => !pickup.capture || advanceCapturedPickup(state, pickup, events, tick));
}

function activateMagnet(state: StageState, magnets: Pickup[], events?: CombatEvents): void {
  const ids = new Set(magnets.map(pickup => pickup.id));
  for (const pickup of magnets) {
    const event = pickupEvent(pickup, state.tick);
    events?.pickupContacted?.(event);
    events?.pickupCollected?.({ ...event, xp: 0, credits: 0,
      playerPosition: { x: state.player.x, z: state.player.z, alt: state.player.altitude } });
  }
  for (const pickup of state.pickups) {
    if (ids.has(pickup.id)) continue;
    if (pickup.kind === 'magnet' || pickup.capture) continue;
    if (state.tick - pickup.born >= 60 * TICKS_PER_SECOND) continue;
    capturePickup(state, pickup, Math.hypot(state.player.x - pickup.x, state.player.z - pickup.z));
    reportPickupContact(events, pickup, state.tick);
  }
  state.pickups = state.pickups.filter(pickup => !ids.has(pickup.id));
}

function advanceLegacyPickups(state: StageState, ground: Ground): void {
  const p = state.player;
  const horizontalSpeed = Math.hypot(p.vx ?? 0, p.vz ?? 0);
  const magnet = buffTuning(state, 'magnet-core');
  const magnetScale = (state.run ? state.hangar.magnetScale * HEAT_TIERS[state.heat].magnetScale : 1)
    * (p.skim ? SKIM.magnetScale : 1);
  state.pickups = state.pickups.filter(pickup => {
    if (pickup.recovery) {
      const { until, sourceAlt } = pickup.recovery;
      const fraction = 1 / Math.max(1, until - state.tick);
      pickup.x += (p.x - pickup.x) * fraction;
      pickup.z += (p.z - pickup.z) * fraction;
      pickup.alt += (p.altitude - pickup.alt) * fraction;
      if (!pickup.collected && Math.hypot(p.x - pickup.x, p.z - pickup.z, p.altitude - pickup.alt) > SALVAGE_RANGE.collect) return true;
      creditSalvage(state, { ...pickup, alt: sourceAlt });
      return false;
    }
    if (state.tick - pickup.born >= 60 * TICKS_PER_SECOND) return false;
    const pickupWindow = HIT_WINDOW + (state.run ? 0 : magnet?.extraWindow ?? 0);
    if (!pickup.collected && !(p.skim && pickup.skim) && !inBand(p.altitude, pickup.alt, pickupWindow)) {
      pickup.pulling = false;
      return true;
    }
    const dx = p.x - pickup.x, dz = p.z - pickup.z;
    const range = Math.hypot(dx, dz);
    if (!pickup.collected && range > SALVAGE_RANGE.collect
      && (pickup.pulling || range <= SALVAGE_RANGE.legacyMagnet * (magnet?.radiusScale ?? 1) * magnetScale)) {
      const speed = Math.min(SALVAGE_RANGE.pullSpeed, horizontalSpeed + (pickup.reversal ? SALVAGE_RANGE.reversalGain : SALVAGE_RANGE.gain));
      const pull = Math.min(range, speed * STEP) / range;
      const x = pickup.x + dx * pull, z = pickup.z + dz * pull;
      pickup.pulling = true;
      const floor = ground(x, z);
      if (pickup.skim || (floor < pickup.alt && ground((pickup.x + x) / 2, (pickup.z + z) / 2) < pickup.alt)) {
        pickup.x = x;
        pickup.z = z;
        if (pickup.skim) pickup.alt = skimAltitude(floor);
      }
    }
    if (pickup.collected || Math.hypot(p.x - pickup.x, p.z - pickup.z) <= SALVAGE_RANGE.collect) {
      creditSalvage(state, pickup);
      return false;
    }
    return true;
  });
}

function advanceSalvage(state: StageState, ground: Ground, events: CombatEvents | undefined,
  sortieHooks: SortieBossHooks): void {
  const p = state.player;
  for (const enemy of state.enemies) {
    if (enemy.sortieBoss) settleSortieMiniboss(state, enemy, sortieHooks, events);
    if (!enemy.shotDown) continue;
    if (enemy.eliteSquad) assignEliteSquadChest(state, enemy);
    const chest = enemy.carrier && CHESTS.find(chest => chest.id === enemy.carrier);
    const xp = chest ? chest.carrierXp : enemy.kind === 'gnat' ? (enemy.gnatVariant === 'armored' ? GNAT.armored.xp : GNAT.xp)
      : ENEMY_KINDS[enemy.kind].xp * (state.run ? REGULAR_SALVAGE_MULTIPLIER : 1);
    if (chest) dropCarrierChest(state, enemy, ground);
    noteSortieKill(state, enemy);
    if (state.run) noteBillKill(state, enemy);
    state.kills++;
    state.score += xp * 100;
    const position = { x: enemy.x, z: enemy.z, alt: enemy.kind === 'turret' ? skimAltitude(ground(enemy.x, enemy.z)) : enemy.alt };
    const id = ++state.nextId;
    const salvage: Pickup = state.run
      ? { ...position, id, kind: 'salvage', ...(enemy.skim ? { skim: true as const } : {}), xp, born: state.tick, reversal: enemy.reversalKill }
      : { id, x: position.x, z: position.z, alt: position.alt, ...(enemy.skim ? { skim: true as const } : {}),
        xp, born: state.tick, reversal: enemy.reversalKill };
    state.pickups.push(salvage);
    events?.pickupDropped?.(pickupEvent(salvage, state.tick, enemy.id));
    if (state.run && (enemy.carrier || enemy.elite) && !enemy.sortieBoss) {
      sortieHooks.dropMagnet(state, { sourceEventId: enemy.id, sourceKind: 'elite', position }, events);
    }
    state.effects.push({ kind: 'burst', x: enemy.x, z: enemy.z, alt: enemy.alt, life: 0.42 });
    if (enemy.kind === 'gnat') gnatBursts.add(state.effects[state.effects.length - 1]);
    if (state.run && enemy.packId && enemy.packId === state.wingBeat?.groupId
      && (enemy.kind === 'electrode' || !state.enemies.some(e => e.packId === enemy.packId && e.hp > 0))) {
      recordWingBreak(state, enemy);
    }
    events?.destroyed?.(enemy.kind, !!enemy.carrier, enemy.id, { x: enemy.x, z: enemy.z, alt: enemy.alt }, state.tick,
      formationIdForDefeat(enemy), enemy.kind === 'aegis' || enemy.kind === 'bomber' || !!enemy.eliteSquad || enemy.gnatVariant === 'armored', enemy.yaw);
  }
  if (state.run) mergeSalvage(state);
  state.enemies = state.enemies.filter(enemy => enemy.hp > 0);
  if (!state.run) {
    advanceLegacyPickups(state, ground);
    return;
  }
  const magnet = buffTuning(state, 'magnet-core');
  const magnetScale = (state.run ? state.hangar.magnetScale * HEAT_TIERS[state.heat].magnetScale : 1)
    * (p.skim ? SKIM.magnetScale : 1);
  const touchedMagnets = state.pickups.filter(pickup => pickup.kind === 'magnet' && state.tick - pickup.born < 60 * TICKS_PER_SECOND
    && inBand(p.altitude, pickup.alt, HIT_WINDOW)
    && Math.hypot(p.x - pickup.x, p.z - pickup.z) <= SALVAGE_RANGE.collect);
  if (touchedMagnets.length) activateMagnet(state, touchedMagnets, events);
  state.pickups = state.pickups.filter(pickup => {
    if (pickup.kind === 'magnet') return state.tick - pickup.born < 60 * TICKS_PER_SECOND;
    if (!pickup.capture && state.tick - pickup.born >= 60 * TICKS_PER_SECOND) return false;
    if (pickup.capture) {
      return advanceCapturedPickup(state, pickup, events);
    }
    const range = Math.hypot(p.x - pickup.x, p.z - pickup.z);
    if (Math.hypot(p.x - pickup.x, p.z - pickup.z, p.altitude - pickup.alt) <= SALVAGE_RANGE.collect) {
      reportPickupContact(events, pickup, state.tick);
      reportPickupCollected(state, pickup, events);
      return false;
    }
    const baseMagnetRange = SALVAGE_RANGE.magnet * magnetScale;
    const expandedMagnetRange = range <= baseMagnetRange * (magnet?.radiusScale ?? 1);
    if (pickup.collected || pickup.pulling || expandedMagnetRange) {
      capturePickup(state, pickup, range, pickup.captureRequestTicks);
      reportPickupContact(events, pickup, state.tick);
    }
    return true;
  });
}

function applyBillReward(state: StageState): void {
  const event = finishBillTick(state);
  const run = state.run;
  if (!event?.paid || !run) return;
  const { repair, rerolls, upgrades, chestPicks } = event.definition.reward;
  if (repair) state.hull = repair === 'full' ? state.maxHull : Math.min(state.maxHull, state.hull + repair);
  if (rerolls) run.rerolls = Math.min(DRAFT_RULES.maxRerolls, run.rerolls + rerolls);
  run.credits += BILL_CREDIT_BONUS;
  if (upgrades || chestPicks) {
    const cards = Array.from({ length: upgrades ?? chestPicks ?? 0 }, () => grantBonusUpgrade(state, state.streams.bills));
    state.chestReveal = cards.filter((card): card is ChestReward => card !== null);
  }
}

// --- S7d lane ---
export function restoreWorldState(state: StageState, ground: Ground): void {
  if (!state.worldRegion) {
    Object.assign(state.arena, ARENA, { radius: ARENA.radius * (state.run ? SURVIVOR_SPACE_SCALE : 1) });
    state.boundaryWarning = false;
    for (const enemy of state.enemies) {
      placeSkimEnemy(enemy, ground);
      const tell = enemy.tell;
      if (tell?.kind === 'flak') tell.alt = skimAltitude(ground(tell.x, tell.z));
    }
    for (const effect of state.effects) {
      if (effect.kind === 'flak') effect.alt = skimAltitude(ground(effect.x, effect.z));
    }
  }
  updateWorldSites(state, ground);
}

function advanceDestinations(state: StageState, ground: Ground): void {
  if (state.worldRegion) updateWorldSites(state, ground);
  else restoreWorldState(state, ground);
  const site = reachedWorldSite(state);
  if (site?.kind === 'supply') {
    state.boost = Math.min(1, state.boost + WORLD_SITES.boost);
  } else if (site?.kind === 'xp') {
    creditSalvage(state, { alt: site.alt, xp: WORLD_SITES.wellXp });
  }
  if (!state.rally && !state.boss && state.tick >= beaconTick(state)) state.rally = findRally(state, ground);
}

/** Advance a stage tick or a capture-only terminal step; modals consume input without ticking the sortie. */
export function stepStage(state: StageState, input: StageInput = {}, ground: Ground = seaLevel,
  observeSwarm?: SwarmObserver, events?: CombatEvents,
  sortieHooks: SortieBossHooks = SORTIE_BOSS_HOOKS): void {
  if (state.pendingFinish) {
    if (input.pause) {
      state.paused = !state.paused;
      state.boosting = false;
      return;
    }
    if (state.paused) return;
    const pending = state.pendingFinish;
    pending.settlementTick++;
    advanceCapturedPickups(state, events, pending.settlementTick);
    if (!state.pickups.some(pickup => pickup.capture)) {
      delete state.pendingFinish;
      finish(state, pending.outcome, pending.terminalTick);
    }
    return;
  }
  if (state.phase === 'chest') {
    if (input.chestPick) resolveChest(state, input.chestPick);
    return;
  }
  if (state.phase === 'draft') {
    const run = state.run;
    const focusEvolution = state.chests.firstEvolutionPending;
    if (run && input.reroll && rerollRunDraft(run, focusEvolution)) state.draft = run.cards.map(card => card.id);
    else if (run && input.banish && banishRunCard(run, input.banish, focusEvolution)) state.draft = run.cards.map(card => card.id);
    else if (run && input.skip && skipRunDraft(run)) finishDraft(state);
    else if (input.pick) selectDraft(state, input.pick);
    return;
  }
  if (state.phase !== 'playing') {
    if (input.start) {
      const launch = input.launch;
      delete state.roll;
      delete state.rollReadyAt;
      delete state.lastStandReadyAt;
      delete state.swarmNotice;
      // --- S7d lane ---
      delete state.rally;
      delete state.claimedSites;
      delete state.phaseDirector;
      delete state.echoWakes;
      delete state.wingBeat;
      delete state.swarmBreakUntil;
      Object.assign(state, createStage({ ...parseStageOptions(''), seed: launch?.seed ?? state.seed,
        view: state.initialView, time: 0, mode: state.run ? 'survivors' : 'legacy', mobile: state.swarmCap === SWARM_CAPS.mobile,
        profile: launch?.profile ?? state.profile, daily: launch?.daily ?? state.daily, heat: launch?.heat ?? state.heat,
        aceRank: launch ? undefined : Math.max(aceRank(state.profile), state.aceRank) }, ground));
    }
    return;
  }
  if (input.retreat && state.run && state.boss?.defeatedAt == null) {
    state.paused = false;
    finish(state, 'retreated');
    return;
  }
  if (input.pause) {
    state.paused = !state.paused;
    state.boosting = false;
    return;
  }
  if (state.paused) return;

  setWingObserver(state, events?.wingCue);
  state.tick++;
  // --- S7e lane ---
  if (state.boss && state.boss.defeatedAt !== null) {
    for (const effect of state.effects) effect.life -= STEP;
    state.effects = state.effects.filter(effect => effect.life > 0);
    advanceAce(state, ground);
    advanceCapturedPickups(state, events);
    if (state.boss.crashed || state.tick >= endTick(state)) finish(state, 'clear');
    return;
  }
  if (state.run) {
    advancePhasePacing(state);
  }
  const grace = state.tick <= state.graceUntil;
  const glimpse = state.rearGlimpse;
  if (glimpse && state.tick >= glimpse.until) state.rearGlimpse = null;
  if (input.toggleView && !grace) {
    state.view = state.run ? (state.view === 'overhead' ? 'chase' : 'overhead')
      : LEGACY_VIEWS[(LEGACY_VIEWS.indexOf(state.view) + 1) % LEGACY_VIEWS.length];
    state.wipe = WIPE_DURATION;
    state.viewTag = 1.12;
  } else {
    state.wipe = Math.max(0, state.wipe - STEP);
    state.viewTag = Math.max(0, state.viewTag - STEP);
  }
  state.invulnerability = Math.max(0, state.invulnerability - STEP);
  for (const effect of state.effects) effect.life -= STEP;
  state.effects = state.effects.filter(effect => effect.life > 0);
  if (state.weaponFx.length) state.weaponFx = state.weaponFx.filter(effect => state.tick < effect.until);
  const pendingSpace = input.spacePending === undefined ? undefined : {
    active: true,
    graceTicks: canManeuver(state, input.spacePending) || canRoll(state)
      ? Math.ceil(ROLL_CHORD_MS * TICKS_PER_SECOND / 1000) : 0,
  };
  const turn = input.turn ?? 0;
  advanceRoll(state, input.roll ? input.rollTurn ?? turn : undefined, events);
  if (Math.abs(turn) >= ROLL_TURN_DEADZONE) state.player.lastTurn = turn < 0 ? -1 : 1;
  if (!input.roll && input.maneuver && canManeuver(state, input.maneuver)) {
    startManeuver(state, input.maneuver, input.maneuverTurn ?? turn, ground, events);
  }
  const maneuver = state.maneuver;
  const { x, z } = state.player;
  const controlled = maneuverAllowsControl(maneuver);
  fly(state, input, ground, grace, controlled);
  advanceDestinations(state, ground);
  if (state.run && state.boosting) state.metrics.boostTicks++;
  state.player.vx = (state.player.x - x) / STEP;
  state.player.vz = (state.player.z - z) / STEP;
  if (maneuver && state.maneuverTrail && (maneuver.elapsed % TRAIL_SAMPLE_TICKS === 0 || maneuver.elapsed === MANEUVERS[maneuver.kind].ticks)) {
    const { x, z, altitude } = state.player;
    state.maneuverTrail.points.push({ x, z, alt: altitude });
  }

  if (state.tick === bossTick(state) && !state.boss) {
    state.boss = deployAce(state, ground);
    trimEscorts(state);
    if (state.run) events?.aceArrival?.();
  }
  if (state.run) {
    startSortieMiniboss(state, ground, sortieHooks);
    spawnEliteSquad(state, ground);
    updateRunSlots(state.run, state.tick, !!state.boss);
    advancePhaseDirector(state, ground);
    advanceWingEncounters(state, ground);
    const ringActive = advanceSwarmEvent(state, ground, observeSwarm);
    advancePhaseSpawns(state, ground, observeSwarm, ringActive);
  } else {
    const wave = WAVES[state.nextWave];
    if (wave && state.tick >= wave.time * TICKS_PER_SECOND - WAVE_FLY_IN_TICKS) {
      spawnWave(state, wave, ground);
      state.nextWave++;
    }
  }

  relocateStragglers(state, ground);
  advanceSortieMiniboss(state, ground, sortieHooks, events);
  advanceEnemies(state, ground, events, observeSwarm);
  advanceAce(state, ground, events, observeSwarm, pendingSpace, sortieHooks.trySpendThreat);
  advanceRearBombs(state, ground);
  advanceFlares(state, ground);
  if (controlled) {
    acquireAndFire(state, events);
    if (state.run) advanceRangedWeapons(state, ground, events);
  }
  const maneuverEnded = maneuver && maneuver.elapsed === MANEUVERS[maneuver.kind].ticks;
  if (maneuverEnded) {
    if (state.maneuverTrail) {
      state.maneuverTrail.actualExit = state.player.altitude;
      if (maneuver.kind === 'j-turn') openReversal(state, state.maneuverTrail.pursuers);
    }
    state.maneuver = null;
    state.bodyGraceUntil = state.tick + BODY_GRACE_TICKS;
  }
  if (state.run) {
    advanceSupportWeapons(state, ground, events);
    advanceAutoOrdnance(state, !!maneuverEnded && maneuver.kind === 'j-turn', events);
  }
  advanceShots(state, ground, events);
  if (state.run) {
    state.metrics.peakAceWipe = Math.max(state.metrics.peakAceWipe, state.reversal?.streak ?? 0);
    // Keep the stored quest key so existing hangar progress carries over.
    if (state.boss) state.metrics.weakPointHits = state.boss.hits;
  }
  if (state.weaponFx.length > WEAPON_FX_LIMIT) state.weaponFx.splice(0, state.weaponFx.length - WEAPON_FX_LIMIT);
  advanceEnemyHazards(state, ground, events);
  advanceEchoWakes(state, events);

  if (state.tick > state.bodyGraceUntil) {
    const p = state.player;
    for (const enemy of state.enemies) {
      const contact = state.run ? spheresOverlap3d(playerSpatialPoint(p), 0, enemy, BODY_RADIUS)
        : inBand(enemy.alt, p.altitude) && Math.hypot(enemy.x - p.x, enemy.z - p.z) < BODY_RADIUS;
      if (enemy.kind === 'twin-chaser' && enemy.charge?.phase === 'charging' && rollBoltImmune(state.roll)) continue;
      if (enemy.hp && !enemy.entry && isBodyHazard(enemy, !!state.run) && contact) {
        hurtPlayer(state, enemy, events, enemyContactDamage(enemy, !!state.run, state.tick));
        if (!enemy.carrier && !enemy.eliteSquad) enemy.hp = 0;
      }
    }
  }
  advanceSalvage(state, ground, events, sortieHooks);
  if (state.run && state.hull) applyBillReward(state);
  // --- S7e lane ---
  const defeated = state.hull > 0 && state.boss?.hp === 0;
  const firstDefeat = defeated && state.boss?.defeatedAt === null;
  if (defeated && state.boss) {
    beginAceDefeat(state, state.boss, events);
    if (firstDefeat) events?.aceDefeated?.({ id: state.boss.id,
      position: { x: state.boss.x, z: state.boss.z, alt: state.boss.alt }, tick: state.tick, outcome: 'defeated' });
  }
  const outcome = state.tick >= endTick(state) ? defeated ? 'clear' : 'timeout' : null;
  const cost = requiredXp(state.level, !!state.run);
  if (!state.hull) finish(state, 'lost');
  else if (state.run && (state.chestReveal || offerDeferredEvolution(state) || collectChest(state))) openChest(state, outcome);
  else if (outcome && state.run && state.pickups.some(pickup => pickup.capture)) finish(state, outcome);
  else if (cost !== null && state.xp >= cost) openDraft(state, outcome);
  else if (outcome) finish(state, outcome);
}
