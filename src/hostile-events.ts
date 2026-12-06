import type { HostileShape } from './data/hostile-fire.ts';
import type { EnemyKind } from './enemy-kinds.ts';
import type { WeaponId } from './data/items.ts';
import type { StageState, Ace, Enemy, AceTell, PickupCollectedEvent, PickupEvent, Position, Shot } from './stage-types.ts';

export type { PickupCollectedEvent, PickupEvent } from './stage-types.ts';
export type AceDefeatEvent = { id: number; position: Position; tick: number; outcome: 'defeated' };

// --- S7e lane ---
export type CombatTell = 'snipe' | 'flak' | 'dive' | 'tail' | 'strafe' | 'mine' | 'aegis' | 'carrier' | 'gnat'
  | 'gun' | 'missile' | 'roll' | 'ace-down';

export type WingCombatCue = {
  kind: 'charge-warning' | 'charge-pass' | 'bomber-charge' | 'bomber-volley' | 'counter'
    | 'barrier-warning' | 'wake-warning' | 'hit' | 'shield';
  actorId: number;
  position: Position;
  tick: number;
  targetKind: EnemyKind | 'ace';
  groupId?: number;
};

/** Observers only. These events and their bookkeeping are outside the saved simulation state. */
export type CombatEvents = {
  wingCue?(cue: WingCombatCue): void;
  weaponFired?(id: WeaponId, evolved: boolean): void;
  muzzle?(shot: Shot, shape: HostileShape, x: number, z: number, alt: number): void;
  impact?(shot: Shot, x: number, z: number, alt: number, kind?: 'flare-decoy'): void;
  graze?(shot: Shot, x: number, z: number, alt: number): void;
  hit?(damage: number, fromX: number, fromZ: number, fromAlt: number, shot?: Shot): void;
  roll?(side: -1 | 1, barrel: boolean): void;
  parry?(shot: Shot, x: number, z: number, alt: number): void;
  tell?(kind: CombatTell, x: number, z: number, alt: number): void;
  aceTellFired?(tell: AceTell): void;
  destroyed?(kind: EnemyKind, elite: boolean, id?: number, position?: Position, tick?: number, formationId?: number, armored?: boolean, yaw?: number): void;
  pickupDropped?(event: PickupEvent): void;
  pickupContacted?(event: PickupEvent): void;
  pickupCollected?(event: PickupCollectedEvent): void;
  aceDefeated?(event: AceDefeatEvent): void;
  aceArrival?(): void;
};

export function emitWeaponFire(state: StageState, events: CombatEvents | undefined, id: WeaponId): void {
  if (state.run) events?.weaponFired?.(id, !!state.run.evolutions[id]);
}

// Deep weapon paths share the current tick's optional observer. Never store callbacks in a checkpoint.
const wingObservers = new WeakMap<StageState, NonNullable<CombatEvents['wingCue']>>();
export function setWingObserver(state: StageState, observer?: CombatEvents['wingCue']): void {
  if (observer) wingObservers.set(state, observer);
  else wingObservers.delete(state);
}
export function wingCue(state: StageState, kind: WingCombatCue['kind'], actor: Enemy | Ace,
  position: Position = actor, events?: CombatEvents): void {
  const observer = events?.wingCue ?? wingObservers.get(state);
  if (!observer || !state.run) return;
  const { x, z, alt } = position;
  observer({ kind, actorId: actor.id, targetKind: actor.kind, tick: state.tick, position: { x, z, alt },
    groupId: actor.kind === 'ace' ? undefined : actor.wingAttack?.groupId ?? actor.packId ?? actor.formation?.leader });
}
