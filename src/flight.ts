import { FLIGHT_MODEL } from './data/flight-model.ts';
import { scaleTravel } from './data/speed.ts';
import { runStats, type RunProgression } from './progression.ts';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const MAX_BANK_STEP = 0.05;

export const CRUISE_SPEED = scaleTravel(52);
export const BOOST_SPEED = scaleTravel(91);
export const BOOST_IGNITION_SPEED = scaleTravel(101);
export const BOOST_IGNITION_TICKS = 15;
export const TURN_RATE = 1.95;
export const BOOST_TURN_RATE = 2.3;

const LEGACY_FLIGHT_SPEEDS = { cruise: CRUISE_SPEED, boost: BOOST_SPEED, ignition: BOOST_IGNITION_SPEED };
const SURVIVOR_CRUISE_SPEED = 88;
const SURVIVOR_FLIGHT_SPEEDS = { cruise: SURVIVOR_CRUISE_SPEED, boost: SURVIVOR_CRUISE_SPEED * 1.8 };

export function playerFlightSpeeds(run: RunProgression | null) {
  if (!run) return LEGACY_FLIGHT_SPEEDS;
  const { spd } = runStats(run);
  if (spd === 1) return SURVIVOR_FLIGHT_SPEEDS;
  const { cruise, boost } = SURVIVOR_FLIGHT_SPEEDS;
  return { cruise: cruise * spd, boost: boost * spd };
}

export function boostAirspeed(ticks: number, speeds = LEGACY_FLIGHT_SPEEDS): number {
  const surge = 1 - clamp((ticks - 1) / (BOOST_IGNITION_TICKS - 1), 0, 1);
  return speeds.boost + surge * (speeds.ignition - speeds.boost);
}

export function advanceBoostThrust(current: number, boosting: boolean, dt: number): number {
  const rate = boosting ? 5 : 2.4;
  const thrust = current + (Number(boosting) - current) * -Math.expm1(-rate * dt);
  return !boosting && thrust < 0.0005 ? 0 : thrust;
}

export function advancePitch(current: number, climb: number, dt: number): number {
  const { maxClimbPitch, maxDivePitch, pitchRate, pitchResponse } = FLIGHT_MODEL;
  const target = clamp(climb, -1, 1) * (climb < 0 ? maxDivePitch : maxClimbPitch);
  const limit = pitchRate * dt;
  return current + clamp((target - current) * (1 - Math.exp(-pitchResponse * dt)), -limit, limit);
}

export function pitchLimitScale(direction: number, altitude: number, floor: number, ceiling: number): number {
  if (direction === 0) return 1;
  const room = direction < 0 ? altitude - floor : ceiling - altitude;
  const t = clamp(room / FLIGHT_MODEL.softAltitudeZone, 0, 1);
  // The slope reaches zero at the outer edge, joining free flight smoothly.
  return t * (2 - t);
}

export function pitchVerticalSpeed(speed: number, pitch: number, agility = 1): number {
  const max = FLIGHT_MODEL.maxVerticalSpeed;
  return clamp(speed * Math.sin(pitch) * agility, -max, max);
}

export function pitchSpeedFactor(pitch: number): number {
  const { maxClimbPitch, maxDivePitch, climbSpeedLoss, diveSpeedGain } = FLIGHT_MODEL;
  const sine = Math.sin(pitch);
  return pitch < 0 ? 1 - diveSpeedGain * sine / Math.sin(maxDivePitch)
    : 1 - climbSpeedLoss * sine / Math.sin(maxClimbPitch);
}

export function advanceBankDrive(current: number, turn: number, dt: number): number {
  const command = clamp(turn, -1, 1);
  // Roll authority earned in one direction does not carry into the opposite turn.
  const drive = current * command < 0 ? 0 : current;
  const strength = Math.abs(command);
  const rate = strength > Math.abs(drive)
    ? strength / FLIGHT_MODEL.fullBankHoldSeconds : FLIGHT_MODEL.bankDriveReleaseRate;
  const limit = clamp(dt, 0, MAX_BANK_STEP) * rate;
  return drive + clamp(command - drive, -limit, limit);
}

export function advanceBank(current: number, turn: number, dt: number, drive = 0): number {
  const command = clamp(turn, -1, 1);
  const { tapBank, maxBank, rollInRate, rollOutRate, rollInResponse, rollOutResponse } = FLIGHT_MODEL;
  const held = clamp(drive * Math.sign(command), 0, 1);
  const target = command * (tapBank + (maxBank - tapBank) * held);
  const leveling = command === 0 || current * target > 0 && Math.abs(target) < Math.abs(current);
  const seconds = clamp(dt, 0, MAX_BANK_STEP);
  const limit = seconds * (leveling ? rollOutRate : rollInRate);
  const blend = 1 - Math.exp(-seconds * (leveling ? rollOutResponse : rollInResponse));
  return current + clamp((target - current) * blend, -limit, limit);
}

export function bankYawRate(bank: number, turn: number, boosting: boolean): number {
  const command = clamp(turn, -1, 1);
  if (command === 0) return 0;
  const { maxBank, fullStickYawFloor, peakYawGain } = FLIGHT_MODEL;
  const alignedBank = clamp(bank * Math.sign(command), 0, maxBank);
  // Small commands retain their fine control. The aligned bank tightens a held turn.
  const levelGain = 1 - Math.abs(command) * (1 - fullStickYawFloor);
  const gain = levelGain + (peakYawGain - levelGain) * Math.sin(alignedBank) ** 3;
  return command * (boosting ? BOOST_TURN_RATE : TURN_RATE) * gain;
}

export function bankThrustFactor(bank: number, turn: number, deepTurnDrag: number = FLIGHT_MODEL.deepTurnDrag): number {
  const { maxBank, levelTurnDrag } = FLIGHT_MODEL;
  const progress = clamp(Math.abs(bank) / maxBank, 0, 1);
  const eased = progress ** 2 * (3 - 2 * progress);
  const drag = levelTurnDrag + (deepTurnDrag - levelTurnDrag) * eased;
  return 1 - Math.min(1, Math.abs(turn)) * drag;
}

export function advanceBankDrop(current: number, bank: number, dt: number): number {
  const { steepBank, maxBank, maxBankDrop, bankSinkRate, bankRecoveryRate } = FLIGHT_MODEL;
  const target = maxBankDrop * clamp((Math.abs(bank) - steepBank) / (maxBank - steepBank), 0, 1);
  const seconds = clamp(dt, 0, MAX_BANK_STEP);
  return current + clamp(target - current, -bankRecoveryRate * seconds, bankSinkRate * seconds);
}
