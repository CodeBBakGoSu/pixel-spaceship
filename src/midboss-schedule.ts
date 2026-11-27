import { SURVIVOR_MINIBOSSES, type MidbossId } from './data/encounters.ts';
import { TICKS_PER_SECOND } from './simulation-time.ts';
import type { StageState } from './stage-types.ts';

export type MidbossCue = {
  id: MidbossId;
  kind: 'midboss';
  startTick: number;
  maxDurationTicks: number;
  threatSource: `midboss:${MidbossId}`;
};
export type MidbossOutcome = 'defeated' | 'escaped';
export type MidbossResult = { id: MidbossId; endedAt: number; outcome: MidbossOutcome };
export type MidbossScheduleState = {
  next: number;
  active: MidbossCue | null;
  lastResult: MidbossResult | null;
};

const MAX_DURATION_TICKS = 75 * TICKS_PER_SECOND;
export const SORTIE_MINIBOSS_CUES: readonly MidbossCue[] = (Object.keys(SURVIVOR_MINIBOSSES) as MidbossId[]).map(id => ({
  id, kind: 'midboss', startTick: SURVIVOR_MINIBOSSES[id].second * TICKS_PER_SECOND,
  maxDurationTicks: MAX_DURATION_TICKS, threatSource: `midboss:${id}`,
}));

export function createMidbossSchedule(): MidbossScheduleState {
  return { next: 0, active: null, lastResult: null };
}

export function createMidbossScheduleAtTick(tick: number): MidbossScheduleState {
  return { ...createMidbossSchedule(), next: SORTIE_MINIBOSS_CUES.filter(cue => cue.startTick < tick).length };
}

export function consumeMidbossCue(state: StageState): MidbossCue | null {
  const midboss = state.midbossSchedule;
  if (!state.run || !midboss || midboss.active) return null;
  while (midboss.next < SORTIE_MINIBOSS_CUES.length && SORTIE_MINIBOSS_CUES[midboss.next].startTick < state.tick) midboss.next++;
  const cue = SORTIE_MINIBOSS_CUES[midboss.next];
  if (!cue || state.tick !== cue.startTick) return null;
  midboss.next++;
  midboss.active = cue;
  return cue;
}

export function finishMidbossEncounter(state: StageState, result: MidbossResult): MidbossResult | null {
  const midboss = state.midbossSchedule;
  const active = midboss?.active;
  if (!active || active.id !== result.id || state.tick !== result.endedAt
    || result.endedAt < active.startTick || result.endedAt > active.startTick + active.maxDurationTicks) return null;
  midboss.active = null;
  midboss.lastResult = result;
  return result;
}
