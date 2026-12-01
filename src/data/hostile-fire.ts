import type { EnemyKind } from '../enemy-kinds.ts';
import { scaleTravel } from './speed.ts';

export const BODY_RADIUS = 7;
export const HOSTILE_HIT_RADIUS = 5.5;
export const HOSTILE_GRAZE_RADIUS = HOSTILE_HIT_RADIUS * 1.6;
export const HOSTILE_IFRAME_TICKS = 60;
export const HOSTILE_BOLT_LIFE = 3.75;
export const SURVIVOR_BOLT_SPEED_SCALE = 1.3;
export const MINE_RADIUS = scaleTravel(12);
export const FLAK_RADIUS = scaleTravel(22);

export type HostileShape = 'orb' | 'needle' | 'diamond';
export type HostileSourceKind = EnemyKind;

const HOSTILE_SHAPES = {
  patrol: 'orb', skimmer: 'orb', hound: 'orb', flanker: 'orb', gnat: 'orb',
  'twin-chaser': 'orb', crosswing: 'needle', manta: 'needle', mender: 'orb',
  interceptor: 'needle', spotter: 'needle', harrier: 'needle', diver: 'needle',
  turret: 'diamond', bomber: 'diamond', electrode: 'diamond', afterimage: 'needle',
  // --- S7e lane ---
  aegis: 'diamond',
} as const satisfies Record<HostileSourceKind, HostileShape>;

export function hostileShape(kind?: HostileSourceKind): HostileShape {
  return kind === undefined ? 'orb' : HOSTILE_SHAPES[kind];
}
