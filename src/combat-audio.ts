import { FLIGHT_AUDIO } from './data/flight-audio.ts';
import { WingAudio } from './wing-audio.ts';
import type { WingFocus } from './wing-focus.ts';
import { ACE } from './data/ace.ts';
import type { WeaponId } from './data/items.ts';
import { FlightAudio, type FlightAudioState, type FlightSound } from './flight-audio.ts';
import { IMPACT_LAYERS, type ImpactCue } from './impact-audio.ts';
import { ROSTER_CUE_COOLDOWN, synthesizeRosterCues, type RosterSound } from './roster-audio.ts';
import { loadSfx, SFX_CUE_GAIN, type SfxCue, type SfxSamples, type WeaponCue } from './sfx-samples.ts';
import { SurvivorMusic } from './survivor-music.ts';
import type { AceTell, StageState } from './stage-types.ts';

const MUTE_KEY = 'aster-wing.sfx-muted.v1';
const DEFAULT_VOLUME = 0.30;
const CUE_HEADROOM = 0.85;
const SAMPLE_RATE = 24_000;
const TAU = 2 * Math.PI;
const EXPLOSION_VOICES = 4;
const WEAPON_VOICES = 8;
const WEAPON_COOLDOWN: Record<WeaponId, number> = {
  twin: 0.11, pods: 0.16, seeker: 0.22, rail: 0.22, flak: 0.27,
  ion: 0.30, drones: 0.18, phoenix: 0.25, 'bomb-bay': 0.35, arc: 0.22,
};
const XP_STREAK_SECONDS = 0.8;
const HEARTBEAT_THRESHOLD = 0.25;
const LEVEL_UP_NOTES = [392, 494, 659, 784] as const;
const ACE_LOCK_PULSE_TICKS = 10;
const ACE_LOCK_MIN_PULSE_TICKS = 5;
const ACE_LOCK_WINDOW_TICKS = 6;
const ACE_LOCK_WINDOW_PULSE_DELAY_TICKS = ACE_LOCK_WINDOW_TICKS + 2;
const ACE_LOCK_TICK_SECONDS = 1 / 60;
const ACE_LOCK_EFFECTS_DUCK = 0.06;
const ACE_LOCK_WINDOW_EFFECTS_DUCK = 0.02;
const ACE_LOCK_PULSE_GAIN = 2.0;
const ACE_LOCK_WINDOW_GAIN = 2.4;
const ACE_LOCK_PULSE_FREQUENCY = 1125;

const COOLDOWN_SECONDS = {
  hit: 0.20, graze: 0.08, warning: 1.5, muzzle: 0.09, roll: 0.21, parry: 0.12, ace_alert: 1.5,
  flyby: FLIGHT_AUDIO.cues.flyby.cooldown, cloud: FLIGHT_AUDIO.cues.cloud.cooldown,
  pickup_xp: 0.09, level_up: 0.30, ui_pick: 0.10,
};
type RewardSound = 'pickup_xp' | 'level_up' | 'ui_pick';
type SynthSound = Exclude<keyof typeof COOLDOWN_SECONDS, 'ace_alert' | RewardSound> | RosterSound;
export type CombatSound = SynthSound | RewardSound | 'ace_alert' | 'explosion';
type ExplosionVoice = { source: AudioBufferSourceNode; strength: number };
export type CacheCue = Extract<SfxCue, `cache_${string}`>;

interface AudioOutput {
  context: AudioContext;
  master: GainNode;
  effects: GainNode;
  rewards: GainNode;
  buffers: Record<SynthSound, AudioBuffer>;
  aceLockCues: { pulses: readonly AudioBuffer[]; window: AudioBuffer };
  samples: SfxSamples;
  flight?: FlightAudio;
  wing?: WingAudio;
  music?: SurvivorMusic;
  combatFilter?: BiquadFilterNode;
}

type HeartbeatVoice = { source: AudioBufferSourceNode; gain: GainNode; level: number };

const filterCeiling = (context: AudioContext) => Math.min(22_000, context.sampleRate * 0.48);

type AceLockCueKind = 'pulse' | 'window';
type AceLockVoice = {
  source: AudioBufferSourceNode;
  gain: GainNode;
  kind: AceLockCueKind;
  startAt: number;
  endAt: number;
};
type AceLockCueEvent = { tick: number; kind: AceLockCueKind; progress: number };

function lockPulseCues(context: AudioContext): AudioOutput['aceLockCues'] {
  const pulse = synthesize(context, 0.032, (elapsed, progress) => {
    const phase = TAU * ACE_LOCK_PULSE_FREQUENCY * elapsed;
    const envelope = Math.max(0, Math.min(1, elapsed / 0.0015, (1 - progress) / 0.125));
    const squareLike = Math.sin(phase) + Math.sin(3 * phase) / 3 + Math.sin(5 * phase) / 5;
    return 0.447 * squareLike * envelope;
  });
  const window = synthesize(context, 0.13, elapsed => {
    const second = elapsed >= 0.065;
    const noteTime = second ? elapsed - 0.065 : elapsed;
    if (!second && elapsed >= 0.05 || second && noteTime >= 0.05) return 0;
    const envelope = Math.max(0, Math.min(1, noteTime / 0.004, (0.05 - noteTime) / 0.008));
    return 0.46 * Math.sin(TAU * (second ? 2_200 : 1_650) * noteTime) * envelope;
  });
  return { pulses: [pulse], window };
}

function storedMute(): boolean {
  if (typeof window === 'undefined') return false;
  try { return window.localStorage.getItem(MUTE_KEY) === '1'; }
  catch { return false; }
}

function attackDecay(elapsed: number, progress: number, attack: number): number {
  const tail = 1 - progress;
  return Math.min(1, elapsed / attack) * tail * tail;
}

function synthesize(
  context: AudioContext,
  seconds: number,
  sample: (elapsed: number, progress: number) => number,
): AudioBuffer {
  const buffer = context.createBuffer(1, Math.round(seconds * SAMPLE_RATE), SAMPLE_RATE);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = CUE_HEADROOM * sample(i / SAMPLE_RATE, i / (data.length - 1));
  return buffer;
}

function synthesizeWhoosh(context: AudioContext, sound: FlightSound): AudioBuffer {
  const { seconds, attack, filter, sweep, gain, seed } = FLIGHT_AUDIO.cues[sound];
  let noiseSeed: number = seed;
  let lowPass = 0;
  return synthesize(context, seconds, (elapsed, progress) => {
    noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0;
    const noise = noiseSeed / 0x80000000 - 1;
    lowPass += (filter + sweep * (1 - progress)) * (noise - lowPass);
    return gain * lowPass * attackDecay(elapsed, progress, attack);
  });
}

// Compact local voices cover the first shot during loading and any unavailable sample.
const WEAPON_TONE = {
  twin:       { time: 0.14, pitch: 860, sweep: -0.48, overtone: 1.38, noise: 0.64, filter: 0.65, beat: 0.030 },
  pods:       { time: 0.15, pitch: 270, sweep: -0.54, overtone: 2.20, noise: 0.38, filter: 0.17, beat: 0.055 },
  seeker:     { time: 0.30, pitch: 480, sweep: 0.72, overtone: 2.72, noise: 0.66, filter: 0.32, beat: 0.055 },
  rail:       { time: 0.43, pitch: 138, sweep: -0.30, overtone: 9.27, noise: 0.74, filter: 0.82, beat: 0.063 },
  flak:       { time: 0.26, pitch: 106, sweep: -0.52, overtone: 3.10, noise: 0.72, filter: 0.20, beat: 0.048 },
  ion:        { time: 0.36, pitch: 292, sweep: 0.39, overtone: 1.49, noise: 0.38, filter: 0.11, beat: 0.070 },
  drones:     { time: 0.16, pitch: 1420, sweep: -0.48, overtone: 1.58, noise: 0.27, filter: 0.60, beat: 0.044 },
  phoenix:    { time: 0.33, pitch: 196, sweep: 0.37, overtone: 2.34, noise: 0.86, filter: 0.28, beat: 0.065 },
  'bomb-bay': { time: 0.44, pitch: 71, sweep: -0.43, overtone: 4.20, noise: 0.91, filter: 0.08, beat: 0.110 },
  arc:        { time: 0.25, pitch: 1030, sweep: -0.64, overtone: 3.48, noise: 0.81, filter: 0.89, beat: 0.035 },
} satisfies Record<WeaponId, { time: number; pitch: number; sweep: number; overtone: number; noise: number; filter: number; beat: number }>;

function synthesizeWeapon(context: AudioContext, weapon: WeaponId, evolved: boolean): AudioBuffer {
  const { time, pitch, sweep, overtone, noise, filter, beat } = WEAPON_TONE[weapon];
  let noiseSeed = 0x1a60b42d, low = 0;
  return synthesize(context, time + (evolved ? 0.13 : 0), (elapsed, progress) => {
    noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0;
    low += filter * (noiseSeed / 0x8000_0000 - 1 - low);
    const phase = TAU * pitch * elapsed * (1 + sweep * progress * 0.5);
    const pulseTime = elapsed - Math.min(Math.floor(elapsed / beat), evolved ? 2 : 0) * beat;
    const transient = Math.exp(-4 * pulseTime / beat) * Math.min(1, pulseTime / 0.002);
    const ring = 0.35 * Math.sin(phase) + 0.23 * Math.sin(overtone * phase);
    const evolution = evolved ? 0.21 * Math.sin((overtone + 0.5) * phase + 0.7 * Math.sin(TAU * 18 * elapsed)) : 0;
    return (ring * (0.45 + 0.55 * transient) + evolution + noise * low * (0.28 + 0.62 * transient))
      * attackDecay(elapsed, progress, weapon === 'ion' || weapon === 'phoenix' ? 0.025 : 0.003);
  });
}

function synthesizeReward(context: AudioContext, sound: RewardSound): AudioBuffer {
  switch (sound) {
    case 'pickup_xp': return synthesize(context, 0.12, (elapsed, progress) => {
      const phase = TAU * elapsed * (1150 + progress * 330);
      return (0.39 * Math.sin(phase) + 0.15 * Math.sin(2.5 * phase)) * attackDecay(elapsed, progress, 0.002);
    });
    case 'level_up': return synthesize(context, 0.58, (elapsed, progress) =>
      LEVEL_UP_NOTES.reduce((sum, hz, i) => {
        const age = elapsed - i * 0.064;
        return age < 0 ? sum : sum + 0.17 * Math.sin(TAU * hz * age) * Math.min(1, age / 0.006) * Math.exp(-4 * age);
      }, 0) * (1 - progress));
    case 'ui_pick': return synthesize(context, 0.13, (elapsed, progress) =>
      (0.34 * Math.sin(TAU * 495 * elapsed) + 0.26 * Math.sin(TAU * 1811 * elapsed) * Math.exp(-75 * elapsed))
      * attackDecay(elapsed, progress, 0.002));
  }
}

function synthesizeHeartbeat(context: AudioContext): AudioBuffer {
  const pulse = (age: number, hz: number) => age < 0 ? 0
    : Math.sin(TAU * hz * age) * Math.min(1, age / 0.018) * Math.exp(-19 * age);
  return synthesize(context, 2, elapsed => {
    const beat = elapsed % 1;
    return 0.5 * pulse(beat - 0.08, 51) + 0.32 * pulse(beat - 0.27, 59);
  });
}

function synthesizeCues(context: AudioContext): AudioOutput['buffers'] {
  // The cue generator has its own noise and filter state.
  let noiseSeed = 0x5fe4a91b;
  let lowPass = 0;
  let bass = 0;
  return {
    hit: synthesize(context, 0.18, (elapsed, progress) => {
      const phase = TAU * elapsed * (120 - 36 * progress);
      const tone = 0.40 * Math.sin(phase) + 0.10 * Math.sin(2 * phase);
      return tone * attackDecay(elapsed, progress, 0.004);
    }),
    graze: synthesize(context, 0.135, (elapsed, progress) => {
      noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0;
      const noise = noiseSeed / 0x80000000 - 1;
      lowPass += (0.10 + 0.37 * (1 - progress)) * (noise - lowPass);
      bass += 0.035 * (lowPass - bass);
      return 0.45 * (lowPass - bass) * attackDecay(elapsed, progress, 0.024);
    }),
    warning: synthesize(context, 0.15, elapsed => {
      const second = elapsed >= 0.082;
      const pulseTime = second ? elapsed - 0.082 : elapsed;
      const frequency = second ? 860 : 680;
      const envelope = Math.max(0, Math.min(1, pulseTime / 0.004, (0.056 - pulseTime) / 0.012));
      return 0.22 * Math.sin(TAU * frequency * pulseTime) * envelope;
    }),
    muzzle: synthesize(context, 0.025, (elapsed, progress) => {
      const phase = TAU * elapsed * (1600 - 500 * progress);
      return 0.05 * Math.sin(phase) * attackDecay(elapsed, progress, 0.0015);
    }),
    roll: synthesize(context, 0.195, (elapsed, progress) => {
      noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0;
      const noise = noiseSeed / 0x80000000 - 1;
      lowPass += (0.13 + Math.sin(progress * Math.PI) * 0.34) * (noise - lowPass);
      return 0.135 * lowPass * attackDecay(elapsed, progress, 0.043);
    }),
    parry: synthesize(context, 0.115, (elapsed, progress) => {
      const tone = Math.sin(TAU * 760 * elapsed) + 0.51 * Math.sin(TAU * 1340 * elapsed);
      return 0.073 * tone * attackDecay(elapsed, progress, 0.002);
    }),
    flyby: synthesizeWhoosh(context, 'flyby'),
    cloud: synthesizeWhoosh(context, 'cloud'),
    ...synthesizeRosterCues(context, synthesize),
  };
}

function mixLimiterCurve(knee: number) {
  // The odd sample count places a curve point at silence.
  const curve = new Float32Array(1025);
  const span = 1 - knee;
  for (let i = 0; i < curve.length; i++) {
    const input = 2 * i / (curve.length - 1) - 1;
    const magnitude = Math.abs(input);
    const aboveKnee = Math.max(0, magnitude - knee) / span;
    // Keep unity below the knee and ease the slope to zero at the ends of the curve.
    curve[i] = Math.sign(input) * (magnitude - span * aboveKnee ** 5 / 5);
  }
  return curve;
}

export class CombatAudio {
  private output: AudioOutput | undefined;
  private suspended = false;
  private isMuted = storedMute();
  private level = DEFAULT_VOLUME;
  private readonly nextPlayAt: Partial<Record<CombatSound, number>> = {};
  private readonly nextWeaponAt = new Map<WeaponId, number>();
  private readonly weaponVoices = new Set<AudioBufferSourceNode>();
  private readonly weaponFallbacks: Partial<Record<WeaponCue, AudioBuffer>> = {};
  private readonly rewardFallbacks: Partial<Record<RewardSound, AudioBuffer>> = {};
  private lastPickupAt = -Infinity;
  private pickupStep = 0;
  private heartbeat: HeartbeatVoice | undefined;
  private heartbeatFallback: AudioBuffer | undefined;
  private readonly explosions: ExplosionVoice[] = [];
  private readonly impactVoices: Partial<Record<ImpactCue, AudioBufferSourceNode>> = {};
  private cacheVoice: AudioBufferSourceNode | undefined;
  private pendingCache: { cue: CacheCue; until: number } | undefined;
  private warningUntil = 0;
  private readonly debugSamples: boolean;
  private readonly survivors: boolean;
  private detuneSeed = 0x3aa1197b;
  private weaponPitchSeed = 0x4f6b8962;
  private aceLockKey: string | null = null;
  private aceLockWindowPlayed = false;
  private aceLockWindowScheduled = false;
  private aceLockCueSchedulePending = false;
  private aceLockInitialPulsePending = false;
  private aceLockSuppressedThroughTick = -1;
  private aceLockScheduleAnchorTick = 0;
  private aceLockScheduleAnchorTime = 0;
  private aceLockScheduleAnchorPerformanceTime: number | undefined;
  private readonly aceLockVoices: AceLockVoice[] = [];
  private aceLockEffectsDucked = false;

  constructor(debugSamples = false, survivors = false) {
    this.debugSamples = debugSamples;
    this.survivors = survivors;
  }

  get wing(): WingAudio | undefined {
    const output = this.output;
    if (!output || this.isMuted || this.level === 0 || this.suspended || output.context.state !== 'running') return;
    return output.wing ??= new WingAudio(output.context, output.effects, output.master, output.samples);
  }

  updateWingFocus(state: StageState, focus: WingFocus | null, yaw: number): void {
    if (state.run && (focus || this.output?.wing)) this.wing?.focus(state, focus, yaw);
  }

  get muted(): boolean { return this.isMuted; }
  get volume(): number { return this.level; }

  aceLockPerformanceTimeForTick(tick: number): number | undefined {
    if (this.aceLockScheduleAnchorPerformanceTime === undefined) return undefined;
    return this.aceLockScheduleAnchorPerformanceTime
      + (tick - this.aceLockScheduleAnchorTick) * ACE_LOCK_TICK_SECONDS * 1000;
  }

  aceLockPerformanceTimeForAudioTime(audioTime: number): number | undefined {
    if (this.aceLockScheduleAnchorPerformanceTime === undefined) return undefined;
    return this.aceLockScheduleAnchorPerformanceTime
      + (audioTime - this.aceLockScheduleAnchorTime) * 1000;
  }

  setMuted(muted: boolean): void {
    if (this.isMuted === muted) return;
    this.isMuted = muted;
    if (muted) { this.pendingCache = undefined; this.output?.wing?.reset(); this.stopWeapons(); }
    this.updateGain();
    if (muted) {
      this.stopAceLockVoice();
      this.pauseSurvivorAudio();
    }
    if (typeof window !== 'undefined') {
      try { window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); }
      catch { /* Keep the preference in memory when storage is unavailable. */ }
    }
  }

  setVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;
    this.level = Math.max(0, Math.min(1, volume));
    if (this.level === 0) { this.pendingCache = undefined; this.output?.wing?.reset(); this.stopWeapons(); }
    this.updateGain();
    if (this.level === 0) {
      this.stopAceLockVoice();
      this.pauseSurvivorAudio();
    }
  }

  // Call synchronously from a user gesture so browsers can allow playback.
  unlock(event: Event): void {
    if (!event.isTrusted || typeof window === 'undefined' || this.suspended) return;
    if (window.navigator?.userActivation?.hasBeenActive === false) return;
    let context = this.output?.context;
    if (!context) {
      const Context = window.AudioContext
        ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      try {
        context = new Context();
        const master = context.createGain();
        master.gain.value = this.isMuted ? 0 : this.level;
        const effects = context.createGain();
        effects.gain.value = 1;
        let combatFilter: BiquadFilterNode | undefined;
        let music: SurvivorMusic | undefined;
        if (this.survivors) {
          combatFilter = context.createBiquadFilter();
          combatFilter.type = 'lowpass';
          combatFilter.frequency.value = filterCeiling(context);
          combatFilter.Q.value = Math.SQRT1_2;
          combatFilter.connect(master);
          music = new SurvivorMusic(context, combatFilter);
        }
        effects.connect(combatFilter ?? master);
        const rewards = context.createGain();
        rewards.connect(master);
        const headroom = context.createGain();
        headroom.gain.value = FLIGHT_AUDIO.mixHeadroom;
        const limiter = context.createWaveShaper();
        limiter.curve = mixLimiterCurve(FLIGHT_AUDIO.mixLimiterKnee);
        master.connect(headroom);
        headroom.connect(limiter);
        limiter.connect(context.destination);
        const samples: SfxSamples = {};
        this.output = { context, master, effects, rewards, buffers: synthesizeCues(context), aceLockCues: lockPulseCues(context), samples,
          combatFilter, music };
        if (this.survivors) {
          // Prep the first weapon and pickup off the gesture's synchronous work.
          const warm = () => {
            if (context && context.state !== 'closed') {
              this.weaponFallbacks.wpn_twin ??= synthesizeWeapon(context, 'twin', false);
              this.rewardFallbacks.pickup_xp ??= synthesizeReward(context, 'pickup_xp');
            }
          };
          if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 250 });
          else window.setTimeout?.(warm, 0);
        }
        if (typeof context.decodeAudioData === 'function') {
          void loadSfx(context, samples, name => {
            if (name === this.pendingCache?.cue) this.flushCache();
          }, this.survivors).then(() => {
            if (this.debugSamples) console.info('[audio] Decoded SFX', Object.keys(samples).sort().join(', '));
          });
        }
      } catch {
        void context?.close().catch(() => {});
        return;
      }
    }
    if (context.state !== 'running' && context.state !== 'closed') {
      void context.resume().then(() => this.flushCache()).catch(() => {});
    }
  }

  setSuspended(suspended: boolean): void {
    if (suspended === this.suspended) return;
    this.suspended = suspended;
    if (suspended) {
      this.stopAceLockVoice();
      this.pauseSurvivorAudio();
    }
    if (suspended) { this.pendingCache = undefined; this.output?.wing?.reset(); this.stopWeapons(); }
    const context = this.output?.context;
    if (!context || context.state === 'closed') return;
    // Submit both requests, even if a quick visibility reversal races the state change.
    void (suspended ? context.suspend() : context.resume()).catch(() => {});
  }

  playWeapon(weaponId: WeaponId, evolved: boolean): void {
    const output = this.output;
    if (!output || this.isMuted || this.level === 0 || this.suspended || output.context.state !== 'running') return;
    const { context, samples } = output;
    const now = context.currentTime;
    if (this.weaponVoices.size >= WEAPON_VOICES || now < (this.nextWeaponAt.get(weaponId) ?? 0)) return;
    const stem = weaponId === 'bomb-bay' ? 'bomb' : weaponId;
    const cue = evolved ? `wpn_${stem}_evo` as const : `wpn_${stem}` as const;
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = samples[cue]?.buffer ?? (this.weaponFallbacks[cue] ??= synthesizeWeapon(context, weaponId, evolved));
    this.weaponPitchSeed = (Math.imul(this.weaponPitchSeed, 1664525) + 1013904223) >>> 0;
    source.playbackRate.value = 0.96 + 0.08 * this.weaponPitchSeed / 0x1_0000_0000;
    gain.gain.value = SFX_CUE_GAIN[cue];
    source.connect(gain);
    gain.connect(output.effects);
    source.onended = () => {
      this.weaponVoices.delete(source);
      source.disconnect();
      gain.disconnect();
    };
    this.weaponVoices.add(source);
    this.nextWeaponAt.set(weaponId, now + WEAPON_COOLDOWN[weaponId]);
    source.start(now);
  }

  stopWeapons(): void {
    for (const source of this.weaponVoices) source.stop();
    this.weaponVoices.clear();
    this.nextWeaponAt.clear();
  }

  playPickupXp(): void {
    const output = this.output;
    if (!output || this.isMuted || this.level === 0 || this.suspended || output.context.state !== 'running') return;
    const now = output.context.currentTime;
    this.pickupStep = now - this.lastPickupAt < XP_STREAK_SECONDS ? Math.min(7, this.pickupStep + 1) : 0;
    this.lastPickupAt = now;
    this.play('pickup_xp', 1, 2 ** (this.pickupStep / 12));
  }

  duckMusic(level: number, seconds: number): void {
    this.output?.music?.duck(level, seconds);
  }

  muffleHit(): void {
    const output = this.output;
    const filter = output?.combatFilter;
    if (!output || !filter || output.context.state !== 'running') return;
    const now = output.context.currentTime;
    const cutoff = filter.frequency;
    cutoff.cancelScheduledValues(now);
    cutoff.setValueAtTime(700, now);
    cutoff.exponentialRampToValueAtTime(filterCeiling(output.context), now + 0.35);
  }

  play(sound: CombatSound, strength = 1, playbackRate = 1): void {
    if (this.isMuted || this.level === 0 || this.suspended || !this.output) return;
    const { context, buffers, samples } = this.output;
    if (context.state !== 'running') return;
    const now = context.currentTime;
    const sampleCue = sound === 'tell:missile' ? 'warning' : sound as SfxCue;
    const decoded = samples[sampleCue];
    const voice = decoded && sound === 'tell:missile' ? 'warning' : sound;
    if (now < (this.nextPlayAt[voice] ?? 0)) return;
    const reward = sound === 'pickup_xp' || sound === 'level_up' || sound === 'ui_pick';
    const destination = sound === 'flyby' || sound === 'cloud' ? this.output.flight?.bus
      : reward ? this.output.rewards : this.output.effects;
    if (!destination) return;

    if (sound === 'explosion' && this.explosions.length === EXPLOSION_VOICES) {
      let quietest = 0;
      for (let i = 1; i < this.explosions.length; i++) {
        if (this.explosions[i].strength < this.explosions[quietest].strength) quietest = i;
      }
      if (strength <= this.explosions[quietest].strength) return;
      const [replaced] = this.explosions.splice(quietest, 1);
      replaced.source.stop(now);
    }

    const buffer = decoded?.buffer ?? (reward ? this.rewardFallbacks[sound] ??= synthesizeReward(context, sound)
      : sound === 'explosion' ? buffers.hit : sound === 'ace_alert' ? buffers.warning : buffers[sound]);
    const source = context.createBufferSource();
    source.buffer = buffer;
    if (playbackRate !== 1) source.playbackRate.value = playbackRate;
    const gain = decoded || reward || sound === 'explosion' ? context.createGain() : undefined;
    if (gain) {
      gain.gain.value = (decoded || reward ? SFX_CUE_GAIN[sampleCue] : 1) * strength;
      source.connect(gain);
      gain.connect(destination);
    } else source.connect(destination);

    if (sound === 'explosion') {
      // This generator belongs exclusively to the audio mixer.
      this.detuneSeed = (Math.imul(this.detuneSeed, 1664525) + 1013904223) >>> 0;
      source.detune.value = (this.detuneSeed / 0x1_0000_0000 - 0.5) * 160;
      this.explosions.push({ source, strength });
    }
    source.onended = () => {
      if (sound === 'explosion') {
        const index = this.explosions.findIndex(voice => voice.source === source);
        if (index >= 0) this.explosions.splice(index, 1);
      }
      source.disconnect();
      gain?.disconnect();
    };
    source.start(now);
    if (sound === 'warning' || sound === 'ace_alert' || (sound.startsWith('tell:') && sound !== 'tell:ace-down')) {
      this.warningUntil = Math.max(this.warningUntil, now + buffer.duration);
      const rewardGain = this.output.rewards.gain;
      rewardGain.cancelScheduledValues(now);
      rewardGain.setTargetAtTime(0.29, now, 0.012);
      rewardGain.setTargetAtTime(1, this.warningUntil, 0.06);
    }
    if (sound === 'explosion') return;
    const cooldown = COOLDOWN_SECONDS[voice as keyof typeof COOLDOWN_SECONDS] ?? ROSTER_CUE_COOLDOWN;
    const rapidCue = voice === 'graze' || voice === 'hit' || voice === 'pickup_xp';
    this.nextPlayAt[voice] = now + (rapidCue ? cooldown : Math.max(cooldown, buffer.duration));
  }

  updateAceLock(state: StageState, active: boolean, performanceTime = performance.now()): void {
    const boss = state.boss;
    const tell = boss?.tell;
    if (!boss || boss.hp <= 0 || boss.entry || boss.defeatedAt != null || state.phase !== 'playing'
      || !tell || tell.kind === 'roll') {
      this.stopAceLockVoice();
      this.aceLockKey = null;
      this.aceLockWindowPlayed = false;
      this.aceLockWindowScheduled = false;
      this.aceLockCueSchedulePending = false;
      this.aceLockInitialPulsePending = false;
      this.aceLockSuppressedThroughTick = -1;
      this.aceLockScheduleAnchorPerformanceTime = undefined;
      return;
    }

    const key = `${boss.id}:${tell.kind}:${tell.since}:${tell.until}`;
    const windowTick = tell.until - ACE.lock.dodgeTicks;
    const audible = active && !this.isMuted && this.level > 0 && !this.suspended
      && !!this.output && this.output.context.state === 'running';
    const keyChanged = key !== this.aceLockKey;
    if (keyChanged) {
      this.stopAceLockVoice(false);
      this.aceLockKey = key;
      this.aceLockWindowPlayed = false;
      this.aceLockWindowScheduled = false;
      this.aceLockCueSchedulePending = true;
      this.aceLockInitialPulsePending = true;
      this.aceLockSuppressedThroughTick = tell.since - 1;
    }

    if (!audible) {
      this.aceLockSuppressedThroughTick = Math.max(this.aceLockSuppressedThroughTick, state.tick);
      this.stopAceLockVoice();
      this.aceLockScheduleAnchorPerformanceTime = undefined;
      return;
    }
    this.setAceLockEffectsDuck(true, false, keyChanged);
    const now = this.output?.context.currentTime;
    if (!this.aceLockCueSchedulePending && now !== undefined) {
      const predictedTick = this.aceLockScheduleAnchorTick
        + (now - this.aceLockScheduleAnchorTime) / ACE_LOCK_TICK_SECONDS;
      if (Math.abs(state.tick - predictedTick) > 1.5) {
        this.cancelFutureAceLockCues(now);
        this.setAceLockEffectsDuck(true, false, true);
        this.aceLockCueSchedulePending = true;
      }
    }
    if (this.aceLockCueSchedulePending) this.scheduleAceLockCues(tell, state.tick, windowTick, performanceTime);
  }

  finishAceLockFire(): void {
    this.stopAceLockVoice(false);
    this.setAceLockEffectsDuck(false, true);
  }

  private aceLockInterval(progress: number): number {
    return Math.round(ACE_LOCK_PULSE_TICKS - (ACE_LOCK_PULSE_TICKS - ACE_LOCK_MIN_PULSE_TICKS) * progress);
  }

  private aceLockCueTimeline(tell: AceTell, windowTick: number): AceLockCueEvent[] {
    const cues: AceLockCueEvent[] = [];
    const span = Math.max(1, windowTick - tell.since);
    let tick = tell.since;
    while (tick < windowTick) {
      const progress = Math.max(0, Math.min(1, (tick - tell.since) / span));
      cues.push({ tick, kind: 'pulse', progress });
      tick += this.aceLockInterval(progress);
    }
    cues.push({ tick: windowTick, kind: 'window', progress: 1 });
    for (tick = windowTick + ACE_LOCK_WINDOW_PULSE_DELAY_TICKS; tick <= tell.until; tick += ACE_LOCK_WINDOW_TICKS) {
      cues.push({ tick, kind: 'pulse', progress: 1 });
    }
    return cues;
  }

  private scheduleAceLockCues(tell: AceTell, stateTick: number, windowTick: number, performanceTime: number): void {
    const output = this.output;
    if (!output) return;
    const now = output.context.currentTime;
    this.aceLockScheduleAnchorTick = stateTick;
    this.aceLockScheduleAnchorTime = now;
    this.aceLockScheduleAnchorPerformanceTime = performanceTime;
    if (stateTick <= tell.until) {
      const windowAt = now + Math.max(0, windowTick - stateTick) * ACE_LOCK_TICK_SECONDS;
      output.effects.gain.setTargetAtTime(ACE_LOCK_WINDOW_EFFECTS_DUCK, windowAt, 0.004);
    }
    let previous = this.aceLockVoices.filter(voice => voice.endAt > now).pop();
    for (const cue of this.aceLockCueTimeline(tell, windowTick)) {
      if (cue.tick <= this.aceLockSuppressedThroughTick) {
        if (cue.kind === 'window') this.aceLockWindowPlayed = true;
        continue;
      }
      const missedInitialPulse = cue.kind === 'pulse' && cue.tick === tell.since
        && this.aceLockInitialPulsePending && stateTick < windowTick;
      if (cue.tick < stateTick && !missedInitialPulse && (cue.kind !== 'window' || stateTick > tell.until)) continue;
      if (cue.kind === 'window' && (this.aceLockWindowPlayed || this.aceLockWindowScheduled)) continue;
      const when = now + Math.max(0, cue.tick - stateTick) * ACE_LOCK_TICK_SECONDS;
      let startAt = when;
      if (previous && previous.endAt > when) {
        previous.gain.gain.setTargetAtTime(0, when, 0.002);
        previous.source.stop(when + 0.006);
        previous.endAt = when + 0.006;
        startAt += 0.006;
      }
      const voice = this.playAceLockCue(cue.kind, cue.progress, startAt);
      if (!voice) continue;
      if (cue.kind === 'window') this.aceLockWindowScheduled = true;
      previous = voice;
    }
    this.aceLockCueSchedulePending = false;
    this.aceLockInitialPulsePending = false;
  }

  private cancelFutureAceLockCues(now: number): void {
    for (let index = this.aceLockVoices.length - 1; index >= 0; index--) {
      const voice = this.aceLockVoices[index];
      if (voice.startAt <= now) continue;
      this.aceLockVoices.splice(index, 1);
      if (voice.kind === 'window') this.aceLockWindowScheduled = false;
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setTargetAtTime(0, now, 0.002);
      voice.source.stop(now + 0.006);
    }
  }

  private playAceLockCue(kind: AceLockCueKind, progress: number, startAt: number): AceLockVoice | undefined {
    const output = this.output;
    if (!output || output.context.state !== 'running') return undefined;
    const source = output.context.createBufferSource();
    const gain = output.context.createGain();
    const buffer = kind === 'window'
      ? output.aceLockCues.window
      : output.aceLockCues.pulses[Math.round(progress * (output.aceLockCues.pulses.length - 1))];
    const voice: AceLockVoice = { source, gain, kind, startAt, endAt: startAt + buffer.duration };
    source.buffer = buffer;
    gain.gain.value = kind === 'window' ? ACE_LOCK_WINDOW_GAIN : ACE_LOCK_PULSE_GAIN;
    source.connect(gain);
    gain.connect(output.master);
    source.onended = () => {
      const index = this.aceLockVoices.indexOf(voice);
      if (index >= 0) {
        this.aceLockVoices.splice(index, 1);
        if (voice.kind === 'window') {
          this.aceLockWindowScheduled = false;
          if (output.context.currentTime >= voice.startAt) this.aceLockWindowPlayed = true;
        }
      }
      source.disconnect();
      gain.disconnect();
    };
    this.aceLockVoices.push(voice);
    source.start(startAt);
    return voice;
  }

  private stopAceLockVoice(restoreEffects = true): void {
    const voices = this.aceLockVoices.splice(0);
    const output = this.output;
    this.aceLockCueSchedulePending = true;
    this.aceLockInitialPulsePending = false;
    if (output) {
      const now = output.context.currentTime;
      for (const voice of voices) {
        if (voice.kind === 'window') {
          this.aceLockWindowScheduled = false;
          if (voice.startAt <= now) this.aceLockWindowPlayed = true;
        }
        voice.gain.gain.setTargetAtTime(0, now, 0.002);
        voice.source.stop(now + 0.006);
      }
    }
    if (restoreEffects) this.setAceLockEffectsDuck(false);
  }

  private setAceLockEffectsDuck(ducked: boolean, immediate = false, force = false): void {
    if (this.aceLockEffectsDucked === ducked && !(immediate && !ducked) && !force) return;
    this.aceLockEffectsDucked = ducked;
    const output = this.output;
    if (!output) return;
    const now = output.context.currentTime;
    output.effects.gain.cancelScheduledValues(now);
    if (ducked) output.effects.gain.setTargetAtTime(ACE_LOCK_EFFECTS_DUCK, now, 0.004);
    else if (immediate) {
      output.effects.gain.setValueAtTime(1, now);
    } else this.restoreEffects(output, now);
  }

  private restoreEffects(output: AudioOutput, now: number): void {
    output.effects.gain.setTargetAtTime(1, now, 0.018);
  }

  playImpacts(layers: number): void {
    for (const [i, cue] of IMPACT_LAYERS.entries()) {
      if (!(layers & (1 << i))) continue;
      const source = this.playReward(cue, this.impactVoices[cue], () => {
        if (this.impactVoices[cue] === source) delete this.impactVoices[cue];
      });
      if (source) this.impactVoices[cue] = source;
    }
  }

  playCache(cue: CacheCue, maxDelayMs: number): void {
    this.stopCache();
    if (!this.output || this.isMuted || this.level === 0 || this.suspended) return;
    this.pendingCache = { cue, until: performance.now() + maxDelayMs };
    this.flushCache();
  }

  private flushCache(): void {
    const pending = this.pendingCache;
    if (!pending) return;
    if (performance.now() > pending.until) {
      this.pendingCache = undefined;
      return;
    }
    const { cue } = pending;
    const source = this.playReward(cue, undefined, () => {
      if (this.cacheVoice === source) this.cacheVoice = undefined;
    });
    if (!source) return;
    this.pendingCache = undefined;
    this.cacheVoice = source;
  }

  stopCache(): void {
    this.pendingCache = undefined;
    this.cacheVoice?.stop();
    this.cacheVoice = undefined;
  }

  private playReward(cue: ImpactCue | CacheCue, previous: AudioBufferSourceNode | undefined,
    ended: () => void): AudioBufferSourceNode | undefined {
    const output = this.output;
    if (!output || this.isMuted || this.level === 0 || this.suspended || output.context.state !== 'running') return;
    const buffer = output.samples[cue]?.buffer;
    if (!buffer) return;
    previous?.stop();
    const source = output.context.createBufferSource();
    const gain = output.context.createGain();
    gain.gain.value = SFX_CUE_GAIN[cue];
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(output.rewards);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      ended();
    };
    source.start();
    return source;
  }

  updateFlight(state: FlightAudioState, boostAmount: number, clearance: number, cloudPass: number, active: boolean): void {
    const output = this.output;
    if (!output) return;
    const audible = active && state.phase === 'playing' && !state.paused && !this.isMuted && this.level > 0 && !this.suspended
      && output.context.state === 'running';
    if (audible && !output.flight) output.flight = new FlightAudio(output.context, output.master, this.play.bind(this), output.samples);
    output.flight?.update(state, boostAmount, clearance, cloudPass, audible);
  }

  updateSurvivorAudio(state: Pick<StageState, 'run' | 'phase' | 'tick' | 'paused' | 'hull' | 'maxHull'>, active: boolean): void {
    const output = this.output;
    if (!output || !state.run) return;
    const audible = active && !state.paused && !this.isMuted && this.level > 0 && !this.suspended
      && output.context.state === 'running';
    output.music?.update(state, audible);

    const combat = state.phase === 'playing' || state.phase === 'draft' || state.phase === 'chest';
    const ratio = state.hull / state.maxHull;
    if (!audible || !combat || !(ratio > 0 && ratio <= HEARTBEAT_THRESHOLD)) {
      this.stopHeartbeat();
      return;
    }
    const sample = output.samples.heartbeat_low;
    const buffer = sample?.buffer ?? (this.heartbeatFallback ??= synthesizeHeartbeat(output.context));
    const strength = 0.32 + 0.68 * (1 - ratio / HEARTBEAT_THRESHOLD);
    const level = strength * 0.18;
    const now = output.context.currentTime;
    let voice = this.heartbeat;
    if (voice?.source.buffer !== buffer) {
      this.stopHeartbeat();
      const source = output.context.createBufferSource(), gain = output.context.createGain();
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = sample?.loop?.start ?? 0;
      source.loopEnd = sample?.loop?.end ?? buffer.duration;
      gain.gain.value = 0;
      source.connect(gain);
      gain.connect(output.master);
      source.onended = () => { source.disconnect(); gain.disconnect(); };
      this.heartbeat = voice = { source, gain, level: 0 };
      source.start(now, source.loopStart);
    }
    if (voice && voice.level !== level) {
      voice.level = level;
      voice.gain.gain.setTargetAtTime(level, now, 0.10);
    }
  }

  private stopHeartbeat(): void {
    const voice = this.heartbeat;
    const output = this.output;
    if (!voice || !output) return;
    this.heartbeat = undefined;
    const now = output.context.currentTime;
    voice.gain.gain.setTargetAtTime(0, now, 0.02);
    voice.source.stop(now + 0.08);
  }

  private pauseSurvivorAudio(): void {
    this.output?.music?.pause();
    this.stopHeartbeat();
  }

  private updateGain(): void {
    const output = this.output;
    if (output) output.master.gain.setTargetAtTime(this.isMuted ? 0 : this.level, output.context.currentTime, 0.006);
  }
}
