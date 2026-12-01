import { FLIGHT_CAMERA, FLIGHT_FEEL } from './data/flight-feel.ts';
import { clamp, STEP } from './stage-combat.ts';
import type { StageState } from './stage-types.ts';

type FlightSample = Pick<StageState, 'tick' | 'speed' | 'boosting' | 'boostTicks' | 'boostThrust'>;
type Shock = keyof typeof FLIGHT_FEEL.shockSize;

export function easedBoost(from: number, active: boolean, elapsed: number): number {
  const duration = active ? FLIGHT_FEEL.boostAttackSeconds : FLIGHT_FEEL.boostReleaseSeconds;
  const rate = active ? FLIGHT_FEEL.boostAttackRate : FLIGHT_FEEL.boostReleaseRate;
  const phase = clamp(elapsed, 0, duration);
  const progress = Math.expm1(-rate * phase) / Math.expm1(-rate * duration);
  const eased = progress * progress * (3 - 2 * progress);
  return from + (Number(active) - from) * eased;
}

export function cameraBank(roll: number, view: 'chase' | 'cockpit', phone: boolean, reducedMotion = false,
  spinning = false, cockpitHorizonLock = true): number {
  if (reducedMotion || view === 'chase' || cockpitHorizonLock) return 0;
  if (!phone) return roll;
  const limit = FLIGHT_FEEL.phoneBankLimit;
  return clamp(spinning ? Math.sin(roll) : roll, -limit, limit);
}

export function laggedYaw(previous: number, target: number, seconds: number): number {
  const angle = target - previous;
  const difference = Math.atan2(Math.sin(angle), Math.cos(angle));
  return target - difference * Math.exp(-FLIGHT_CAMERA.chase.yawRate * seconds);
}

export function shockEnvelope(amplitude: number, age: number): number {
  return age < 0 ? 0 : amplitude * Math.exp(-FLIGHT_FEEL.shockDecay * age);
}

export type FlightAttitudeSample = { altitude: number; pitch: number; climbRate: number; controlled: boolean };

export class FlightMotion {
  boost = 0;
  /** Smoothed path angle, rad (nose up positive). */
  pitch = 0;
  /** Altitude the chase camera follows: it lags a climb or dive so the ship moves in the frame. */
  followAlt = NaN;
  /** How far the chase camera looks up the sky (positive) or down at the ground, rad. */
  chaseTilt = 0;
  chaseYaw = 0;
  shake = 0;
  shakeVertical = 0;
  private lastTick = -1;
  private boostFrom = 0;
  private boostAt = 0;
  private boostGoal = false;
  private shockAt = 0;
  private shockAmplitude = 0;
  shakeScale = 1;

  shock(kind: Shock, tick: number, strength = 1): void {
    this.shockAmplitude = Math.max(FLIGHT_FEEL.shockSize[kind] * strength, this.shockAtTick(tick));
    this.shockAt = tick;
  }

  advance(state: FlightSample, yaw: number, reducedMotion: boolean,
    flight?: FlightAttitudeSample): void {
    const { tick, boosting, boostTicks, speed } = state;
    const delta = tick - this.lastTick;
    const snap = this.lastTick < 0 || delta < 0 || delta > 60;
    const seconds = Math.max(0, delta) * STEP;
    this.lastTick = tick;
    this.chaseYaw = snap || reducedMotion ? yaw : laggedYaw(this.chaseYaw, yaw, seconds);
    if (flight) this.advanceAttitude(flight, speed, seconds, snap || reducedMotion, reducedMotion);

    if (tick < this.shockAt) this.shockAmplitude = 0;
    const { shockVertical } = FLIGHT_FEEL;
    const shock = this.shockAtTick(tick) * clamp(this.shakeScale, 0, 1);
    const phase = (tick - this.shockAt) * STEP * FLIGHT_FEEL.shockRate;

    this.shake = shock * Math.cos(phase);
    this.shakeVertical = shockVertical.size * shock * Math.sin(phase * shockVertical.rate);
    if (reducedMotion) {
      this.boost = this.boostFrom = 0;
      this.boostGoal = false;
      return;
    }
    if (state.boostThrust !== undefined) {
      this.boost = state.boostThrust;
      return;
    }
    if (snap || this.boostGoal !== boosting) {
      this.boostFrom = snap ? 0 : this.boost;
      this.boostAt = tick - (boosting ? Math.max(1, boostTicks) : 1);
      this.boostGoal = boosting;
    }
    this.boost = easedBoost(this.boostFrom, this.boostGoal, (tick - this.boostAt) * STEP);
  }

  private advanceAttitude(flight: FlightAttitudeSample, speed: number, seconds: number, snap: boolean, still: boolean): void {
    const { pitch, chaseAltitude } = FLIGHT_FEEL;
    const target = flight.controlled ? flight.pitch : 0;
    const ease = (rate: number) => 1 - Math.exp(-rate * seconds);
    this.pitch = snap ? target : this.pitch + (target - this.pitch) * ease(pitch.rate);
    if (snap || !Number.isFinite(this.followAlt)) {
      this.followAlt = flight.altitude;
    } else {
      // Carry most of the climb at once, then close the remaining gap: the ship drifts up or down the frame.
      const steep = clamp(Math.abs(flight.climbRate) * 1.5 / Math.max(20, speed), 0, 1);
      const carry = flight.controlled ? chaseAltitude.carry + chaseAltitude.steepCarry * steep : 1;
      this.followAlt += flight.climbRate * seconds * carry;
      this.followAlt += (flight.altitude - this.followAlt)
        * ease(flight.controlled ? chaseAltitude.catchUp : chaseAltitude.maneuverCatchUp);
    }
    this.chaseTilt = still ? 0 : FLIGHT_CAMERA.chase.pitchFollow * Math.sin(this.pitch);
  }

  private shockAtTick(tick: number): number {
    return shockEnvelope(this.shockAmplitude, (tick - this.shockAt) * STEP);
  }
}
