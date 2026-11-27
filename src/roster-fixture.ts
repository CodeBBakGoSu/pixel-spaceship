import { ACE_PHASES } from './data/ace.ts';
import { ROSTER } from './data/roster.ts';
import { scaleTravel } from './data/speed.ts';
import { beginAceDefeat, makeAce, setAceTell } from './ace.ts';
import { skimAltitude } from './bands.ts';
import { playerFlightSpeeds } from './flight.ts';
import { LANDMARKS } from './reach.ts';
import { BANDS } from './stage-combat.ts';
import { makeEnemy, placeSkimEnemy } from './stage-enemies.ts';
import type { EnemyKind } from './enemy-kinds.ts';
import type { AcePhase, Band, Enemy, Ground, StageState } from './stage-types.ts';

function stageReviewFlight(state: StageState): void {
  const { cruise } = playerFlightSpeeds(state.run);
  Object.assign(state.player, {
    x: LANDMARKS.strait.x, z: LANDMARKS.strait.z, yaw: 0, altitude: BANDS[1], vx: 0, vz: cruise,
  });
  state.speed = cruise;
}

export function stageAceFixture(state: StageState, phase: AcePhase, cue: string | undefined, legacy: boolean): void {
  const p = state.player;
  if (!legacy) stageReviewFlight(state);
  const tail = cue === 'tail';
  const attacking = !legacy && (cue === 'gun' || cue === 'missile' || !cue && phase !== 3);
  const x = tail ? 8 : attacking ? 0 : -16;
  const z = tail ? -57 : attacking ? scaleTravel(135) : 92;
  const ace = state.boss = makeAce(state, p.x + (legacy ? scaleTravel(x) : x), p.z + (legacy ? scaleTravel(z) : z));
  ace.phase = phase;
  if (phase === 2) ace.hp = Math.round(ace.maxHp * 0.52);
  if (phase === 3) ace.hp = Math.round(ace.maxHp * 0.24);
  ace.yaw = tail ? p.yaw : attacking ? Math.PI : -2.58;
  ace.bank = attacking ? 0 : phase === 3 ? 1.04 : phase === 2 ? -0.73 : 0.48;
  ace.pitch = phase === 3 ? 0.14 : 0;
  ace.tail = tail;
  ace.boosting = ACE_PHASES[phase].afterburner;
  if (cue === 'duel') {
    // A head-on approach acquires both locks through the live flight rules.
    Object.assign(ace, { x: p.x, z: p.z + 470, yaw: Math.PI, bank: 0, attackAt: state.tick,
      attacks: ACE_PHASES[phase].missileEvery - 1, rollReadyAt: state.tick + 180 });
  }
  if (legacy) {
    ace.band = ROSTER.bands.high;
    ace.alt = BANDS[ace.band];
  }
  if (cue === 'missile' || cue === 'roll' || cue === 'gun' || (!cue && !legacy)) {
    const kind = cue === 'missile' || cue === 'roll' || cue === 'gun' ? cue : phase === 1 ? 'gun' : phase === 2 ? 'missile' : 'roll';
    setAceTell(state, ace, kind, { x: p.x, z: p.z + 17, alt: ace.alt });
  }
  if (cue === 'rolling') {
    ace.roll = { kind: 'barrel', side: 1, elapsed: 17, altitude: ace.alt };
  }
  if (cue === 'down') {
    ace.hp = 0;
    beginAceDefeat(state, ace);
    ace.defeatedAt = state.tick - 24;
    ace.bank = 2.1;
    ace.pitch = -0.45;
  }
}

const roster: readonly (readonly [string, EnemyKind, Band, number, number])[] = [
  ['spotter', 'spotter', 1, -29, 105], ['flak', 'turret', 1, 25, 130],
  ['aegis', 'aegis', 1, 14, 80], ['hound', 'hound', 1, -8, -48],
  ['interceptor', 'interceptor', 1, 16, -70], ['diver', 'diver', 2, 52, 125],
  ['skimmer', 'skimmer', 0, -44, 83], ['bomber', 'bomber', 1, 54, 159],
  ['carrier', 'bomber', 2, -53, 155], ['flanker', 'flanker', 1, -63, 110],
  ['patrol', 'patrol', 1, 39, 88], ['harrier', 'harrier', 1, 38, -86],
  ['gnat', 'gnat', 1, 3, 115],
];

export function stageRosterFixture(state: StageState, ground: Ground, cue?: string): void {
  const p = state.player;
  stageReviewFlight(state);
  const selected = roster.find(([key]) => key === cue || key === 'flak' && cue === 'turret');
  const origin = { x: p.x, z: p.z + (selected ? 8 : 30), alt: p.altitude };
  const t = state.tick;
  const stage = ([key, kind, band, side, depth]: typeof roster[number]): void => {
    const x = p.x + (selected ? side * 0.35 : side), z = p.z + (selected && depth > 0 ? Math.min(depth, 100) : depth);
    const enemy = makeEnemy(state, x, z, band, kind);
    placeSkimEnemy(enemy, ground);
    enemy.yaw = depth < 0 ? 0 : Math.PI + (key === 'aegis' ? 0.23 : 0);
    const warn = (kind: Exclude<NonNullable<Enemy['tell']>['kind'], 'snipe' | 'flak'>, ticks: number) => {
      const timing = { started: t - Math.floor(ticks / 3), until: t + Math.ceil(ticks * 2 / 3) };
      switch (kind) {
        case 'repair':
          enemy.tell = { ...timing, kind, targetId: state.enemies.find(candidate => candidate.kind === 'aegis')?.id ?? enemy.id };
          break;
        case 'charge':
        case 'crossing':
        case 'pass':
          enemy.tell = { ...timing, kind, target: origin };
          break;
        default:
          enemy.tell = { ...timing, kind };
      }
    };
    switch (key) {
      case 'spotter':
        enemy.tell = { kind: 'snipe', started: t - 16, until: t + 32, target: origin };
        break;
      case 'flak':
        enemy.tell = { kind: 'flak', x: origin.x + 12, z: origin.z + 27,
          alt: skimAltitude(ground(origin.x + 12, origin.z + 27)),
          started: t - 39, until: t + ROSTER.flak.warningTicks - 39 };
        break;
      case 'diver':
        enemy.maneuver = { phase: 'warning', band: 0, diveAt: t + 32 };
        break;
      case 'hound':
      case 'interceptor':
        warn('tail', ROSTER.hound.warningTicks);
        break;
      case 'gnat':
        warn('gnat', ROSTER.gnat.warningTicks);
        break;
      case 'aegis':
        warn('aegis', ROSTER.aegis.warningTicks);
        break;
      case 'carrier':
        enemy.carrier = 'first-evolution';
        warn('carrier', ROSTER.carrier.warningTicks);
        break;
      case 'bomber':
        warn('mine', ROSTER.bomber.warningTicks);
        break;
      case 'flanker':
      case 'harrier':
      case 'skimmer':
        warn('strafe', ROSTER.flanker.warningTicks);
        break;
      default:
        warn('gun', ROSTER.patrol.warningTicks);
        break;
    }
    state.enemies.push(enemy);
  };
  for (const setup of selected ? [selected] : roster) stage(setup);
  if (!selected || selected[0] === 'gnat') {
    for (const side of [-24, -12, 12, 24]) {
      const enemy = makeEnemy(state, p.x + side, p.z + 115 - Math.abs(side), 1, 'gnat');
      enemy.yaw = Math.PI;
      state.enemies.push(enemy);
    }
  }
}
