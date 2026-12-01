import { COMBAT_FEEDBACK } from './data/combat-feedback.ts';
import { TICKS_PER_SECOND } from './simulation-time.ts';
import type { WingCombatCue } from './hostile-events.ts';
import type { Position, StageState } from './stage-types.ts';
import { SFX_CUE_GAIN, type SfxSamples, type WingSample } from './sfx-samples.ts';
import type { WingFocus } from './wing-focus.ts';

type Voice = { source: AudioBufferSourceNode; gain: GainNode; pan?: StereoPannerNode; rearFilter?: BiquadFilterNode; priority: number };
type Placement = { pan: number; level: number; cutoff: number };

/** World +Z is forward at yaw zero. Use the camera heading even halfway through a J-turn. */
function placement(state: StageState, point: Position, yaw: number): Placement {
  const dx = point.x - state.player.x, dz = point.z - state.player.z;
  const distance = Math.hypot(dx, dz, point.alt - state.player.altitude);
  const horizontal = Math.max(8, Math.hypot(dx, dz));
  const forward = (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / horizontal;
  return {
    cutoff: 3_000 + 8_000 * (forward + 1) / 2,
    pan: Math.max(-0.95, Math.min(0.95, (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / horizontal)),
    level: Math.max(0.24, 1 / (1 + distance / 145)),
  };
}

export class WingAudio {
  private readonly context: AudioContext;
  private readonly alerts: AudioNode;
  private readonly battle: GainNode;
  private readonly samples: SfxSamples;
  private readonly voices: Voice[] = [];
  private readonly groups = new Map<number, { tick: number; when: number; count: number }>();
  private lastImpact = -Infinity;
  private lastShield = -Infinity;
  private lastPass?: { actor: number; when: number };
  private focusKey = '';
  private focusVoice?: Voice;
  private focusActor?: number;
  private ducked = false;

  constructor(context: AudioContext, effects: AudioNode, alerts: AudioNode, samples: SfxSamples) {
    this.context = context;
    this.alerts = alerts;
    this.samples = samples;
    this.battle = context.createGain();
    this.battle.connect(effects);
  }

  private play(name: WingSample | 'warning', at: Placement, priority: number, rate = 1, when = this.context.currentTime,
    offset = 0): Voice | undefined {
    const buffer = this.samples[name]?.buffer;
    if (!buffer || offset >= buffer.duration) return;
    // Five body/impact voices and three separately budgeted warning/maneuver voices.
    const alert = priority >= 4;
    const pool = this.voices.filter(v => (v.priority >= 4) === alert);
    if (pool.length >= (alert ? 3 : 5)) {
      const weakest = pool.reduce((a, b) => a.priority <= b.priority ? a : b);
      if (weakest.priority > priority) return;
      this.stop(weakest);
    }
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const gain = this.context.createGain();
    gain.gain.value = SFX_CUE_GAIN[name] * (alert ? 0.76 + 0.24 * at.level : at.level);
    const pan = this.context.createStereoPanner?.();
    const rearFilter = alert ? this.context.createBiquadFilter() : undefined;
    const destination = alert ? this.alerts : this.battle;
    if (rearFilter) {
      rearFilter.type = 'lowpass';
      rearFilter.frequency.value = at.cutoff;
      rearFilter.connect(destination);
    }
    source.connect(gain);
    if (pan) {
      pan.pan.value = at.pan;
      gain.connect(pan);
      pan.connect(rearFilter ?? destination);
      if (name === 'wing_ricochet') {
        pan.pan.setValueAtTime(at.pan, when);
        pan.pan.linearRampToValueAtTime(Math.max(-1, Math.min(1, at.pan + (at.pan < 0 ? -0.35 : 0.35))), when + 0.15);
      }
    } else gain.connect(rearFilter ?? destination);
    const voice: Voice = { source, gain, pan, rearFilter, priority };
    this.voices.push(voice);
    source.onended = () => {
      const index = this.voices.indexOf(voice);
      if (index >= 0) this.voices.splice(index, 1);
      source.disconnect();
      gain.disconnect();
      pan?.disconnect();
      rearFilter?.disconnect();
    };
    source.start(when, offset);
    return voice;
  }

  private stop(voice?: Voice): void {
    if (!voice) return;
    const index = this.voices.indexOf(voice);
    if (index < 0) return;
    this.voices.splice(index, 1);
    const now = this.context.currentTime;
    voice.gain.gain.setTargetAtTime(0, now, 0.002);
    voice.source.stop(now + 0.008);
  }

  private clearWarning(): void {
    this.stop(this.focusVoice);
    this.focusVoice = undefined;
    this.focusActor = undefined;
    this.focusKey = '';
    if (this.ducked) this.battle.gain.setTargetAtTime(1, this.context.currentTime, 0.045);
    this.ducked = false;
  }

  reset(): void {
    this.clearWarning();
    while (this.voices.length) this.stop(this.voices[this.voices.length - 1]);
    this.groups.clear();
    this.lastPass = undefined;
    this.lastShield = this.lastImpact = -Infinity;
  }

  focus(state: StageState, focus: WingFocus | null, yaw: number): void {
    if (!focus || focus.phase !== 'warning' || focus.action === 'wing.flank') {
      this.clearWarning();
      return;
    }
    const battery = focus.role === 'bomber' && focus.action === 'wing.battery';
    const key = battery ? [focus.actorId, focus.until].join('/') : [focus.group, focus.action].join('/');
    const at = placement(state, focus.point, yaw);
    if (this.focusKey === key) {
      const now = this.context.currentTime;
      this.focusVoice?.pan?.pan.setTargetAtTime(at.pan, now, 0.025);
      this.focusVoice?.rearFilter?.frequency.setTargetAtTime(at.cutoff, now, 0.025);
      return;
    }
    this.clearWarning();
    const specialized = focus.role === 'twin-chaser' || focus.role === 'electrode' || focus.role === 'afterimage';
    const sample = battery ? 'wing_bomber_charge' : specialized ? 'wing_dash_warning' : 'warning';
    const buffer = this.samples[sample]?.buffer;
    if (!buffer) return;
    const span = Math.max(1, focus.until - focus.since);
    // Match the illuminated battery's countdown, including a resume in mid-charge.
    let rate = 1;
    if (battery) rate = buffer.duration * 60 / span;
    else if (focus.role === 'electrode') rate = 0.72;
    else if (focus.role === 'afterimage') rate = 1.24;
    else if (!specialized) rate = 1.5;
    const offset = battery ? buffer.duration * Math.max(0, state.tick - focus.since) / span : 0;
    this.focusVoice = this.play(sample, at, 6, rate, this.context.currentTime, offset);
    if (!this.focusVoice) return;
    this.focusKey = key;
    this.focusActor = focus.actorId;
    this.ducked = true;
    this.battle.gain.setTargetAtTime(0.30, this.context.currentTime, 0.012);
  }

  cue(event: WingCombatCue, state: StageState, yaw: number): void {
    const { kind, tick, actorId } = event;
    // All warning starts come from the same prioritized post-step focus as the HUD.
    if (kind !== 'hit' && kind !== 'shield' && kind !== 'charge-pass' && kind !== 'counter' && kind !== 'bomber-volley') return;
    if (kind === 'hit' && tick - this.lastImpact < 3 || kind === 'shield' && tick - this.lastShield < 5) return;
    const at = placement(state, event.position, yaw);
    const now = this.context.currentTime;
    if (kind === 'hit') {
      this.lastImpact = tick;
      this.play('wing_impact', at, 0);
    } else if (kind === 'shield') {
      this.lastShield = tick;
      this.play('wing_ricochet', at, 2);
    } else if (kind === 'charge-pass') {
      this.lastPass = { actor: actorId, when: now };
      this.play('wing_flyby', at, 4);
    } else if (kind === 'counter') {
      const when = this.lastPass?.actor === actorId ? Math.max(now, this.lastPass.when + 0.19) : now;
      this.play('wing_counter_open', at, 5, 1, when);
    } else {
      if (this.focusActor === actorId) this.clearWarning();
      this.play('wing_bomber_volley', at, 3);
    }
  }

  defeat(id: number, pos: Position, tick: number, formation: number | undefined, heavy: boolean,
    state: StageState, yaw: number): void {
    if (this.focusActor === id) this.clearWarning();
    const at = placement(state, pos, yaw);
    let index = 1, when = this.context.currentTime;
    if (formation !== undefined) {
      const gapTicks = COMBAT_FEEDBACK.formationKillGapSeconds * TICKS_PER_SECOND;
      for (const [group, last] of this.groups) if (tick - last.tick > gapTicks) this.groups.delete(group);
      const prior = this.groups.get(formation);
      if (prior && tick >= prior.tick) {
        index = prior.count + 1;
        // Preserve inter-kill spacing when multiple simulation ticks share a render frame.
        when = tick === prior.tick ? Math.min(when + 0.024, Math.max(when, prior.when + 0.012))
          : Math.max(when, prior.when + (tick - prior.tick) / 60);
      }
      this.groups.set(formation, { tick, when, count: index });
    }
    const chainStep = (index - 1) % 3;
    if (heavy || chainStep === 0) this.play(heavy ? 'wing_heavy_kill' : 'wing_small_kill', at, heavy ? 3 : 1, 1, when);
    if (chainStep > 0) this.play('wing_chain_kill', at, 2, chainStep === 1 ? 1.08 : 1.34, when);
  }
}
