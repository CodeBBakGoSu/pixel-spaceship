import { SPEED_SCALE, scaleTravel } from './speed.ts';

const topScale = 1 + (SPEED_SCALE - 1) * 0.55;

export const FLIGHT_CAMERA = {
  far: scaleTravel(1060),
  rearFar: scaleTravel(640),
  top: { minHeight: 127 * topScale, phoneHalfWidth: 105 * topScale, desktopHalfWidth: 125 * topScale },
  chase: {
    shipScale: 0.9, distanceInLengths: 6, screenWidth: 0.1, screenY: 0.72,
    elevation: 38 * Math.PI / 180, pitchFollow: 0.18, yawRate: 3.4,
    boostCloser: 0.16, maxVerticalFov: 85,
  },
} as const;

export const ALTITUDE_CUES = {
  range: scaleTravel(110), minDelta: 18, maxCues: 16, width: 0.45, tickRadius: 2.6,
  above: 0x9fe3ff, below: 0xffb070,
} as const;

export const FLIGHT_FEEL = {
  boostAttackSeconds: 0.25,
  boostReleaseSeconds: 0.5,
  boostAttackRate: 5,
  boostReleaseRate: 2.4,
  phoneBankLimit: 25 * Math.PI / 180,
  shockDecay: 4.5,
  shockRate: 91,
  shockVertical: { size: 0.65, rate: 0.79 },
  shockSize: { hit: 0.86, parry: 0.57, explosion: 0.42 },
  explosionRange: scaleTravel(105),
  burstSize: 0.6,
  largeBurstMinimumLife: 0.65,
  rollTrailMinimumIntervals: 4,
  // Climb and dive presentation. Render-only: these read the sim, never write it.
  pitch: { rate: 14 },
  chaseAltitude: { carry: 0.6, steepCarry: 0.37, catchUp: 3, maneuverCatchUp: 8 },
} as const;
