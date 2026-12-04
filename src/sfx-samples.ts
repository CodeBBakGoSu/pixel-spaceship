const SAMPLE_PATH = './audio/sfx/';

export const WING_GAIN = {
  wing_impact: 0.34, wing_ricochet: 0.49, wing_small_kill: 0.61, wing_heavy_kill: 0.76,
  wing_chain_kill: 0.62, wing_dash_warning: 0.77, wing_flyby: 0.72, wing_bomber_charge: 0.84,
  wing_bomber_volley: 0.50, wing_counter_open: 0.70,
} as const;
export type WingSample = keyof typeof WING_GAIN;

export const SFX_CUE_GAIN = {
  ...WING_GAIN,
  hit: 0.55, explosion: 1, graze: 0.32, parry: 0.50, roll: 0.44, warning: 0.48, ace_alert: 0.72,
  impact_tick: 0.27, impact_body: 0.24, impact_spark: 0.23,
  cache_single: 0.53, cache_triple: 0.55, cache_jackpot: 0.64, cache_evolution: 0.64,
  pickup_xp: 0.26, level_up: 0.44, ui_pick: 0.32,
  wpn_twin: 0.21, wpn_twin_evo: 0.25, wpn_pods: 0.22, wpn_pods_evo: 0.28,
  wpn_seeker: 0.30, wpn_seeker_evo: 0.40, wpn_rail: 0.40, wpn_rail_evo: 0.48,
  wpn_flak: 0.36, wpn_flak_evo: 0.44, wpn_ion: 0.27, wpn_ion_evo: 0.34,
  wpn_drones: 0.19, wpn_drones_evo: 0.25, wpn_phoenix: 0.32, wpn_phoenix_evo: 0.40,
  wpn_bomb: 0.42, wpn_bomb_evo: 0.50, wpn_arc: 0.36, wpn_arc_evo: 0.44,
} as const;
export type SfxCue = keyof typeof SFX_CUE_GAIN;
export type WeaponCue = Extract<SfxCue, `wpn_${string}`>;

const LOOPS = ['engine_loop', 'afterburner_loop', 'wind_loop', 'heartbeat_low'] as const;
export type SfxLoop = typeof LOOPS[number];
const FILES = [...LOOPS, ...Object.keys(SFX_CUE_GAIN) as SfxCue[]];

export type SampleMeta = { loop: boolean; samples: number; sampleRate: number };
type ManifestEntry = SampleMeta & { legacy?: SampleMeta };
type LoopRange = { start: number; end: number };
type SfxSample = { buffer: AudioBuffer; loop?: LoopRange };
export type SfxSamples = Partial<Record<SfxLoop | SfxCue, SfxSample>>;

export function sampleLoopRange(buffer: AudioBuffer, entry: SampleMeta): LoopRange {
  const duration = entry.samples / entry.sampleRate;
  const pcm = buffer.getChannelData(0);
  const first = pcm.findIndex(value => Math.abs(value) > 1e-4);
  // Gapless decoders can already return the exact source length, at the context's sample rate.
  const contentFrames = Math.round(duration * buffer.sampleRate);
  const maxPad = Math.max(0, buffer.length - contentFrames);
  const start = Math.min(Math.max(0, first), maxPad) / buffer.sampleRate;
  return { start, end: Math.min(buffer.duration, start + duration) };
}

/** Loads each voice independently so a missing file doesn't affect the other cues. */
export async function loadSfx(context: AudioContext, ready: SfxSamples, onReady: (name: SfxLoop | SfxCue) => void,
  survivors = false): Promise<void> {
  let warned = false;
  const warn = () => {
    if (warned) return;
    warned = true;
    console.warn('[audio] Some SFX samples are unavailable. Built-in fallbacks will be used where available.');
  };
  try {
    const response = await fetch(`${SAMPLE_PATH}manifest.json`);
    if (!response.ok) throw new Error('SFX manifest unavailable');
    const manifest = await response.json() as Partial<Record<SfxLoop | SfxCue, ManifestEntry>>;
    await Promise.all(FILES.map(async name => {
      try {
        const survivorOnly = name.startsWith('wpn_') || name === 'pickup_xp' || name === 'level_up'
          || name === 'ui_pick' || name === 'heartbeat_low';
        if (survivorOnly && (!survivors || !manifest[name])) return;
        const legacy = survivors ? undefined : manifest[name]?.legacy;
        const entry = legacy ?? manifest[name];
        if (!entry || !Number.isSafeInteger(entry.samples) || entry.samples <= 0
          || !Number.isSafeInteger(entry.sampleRate) || entry.sampleRate <= 0
          || entry.loop !== LOOPS.some(loop => loop === name)) throw new Error('Invalid SFX manifest entry');
        const response = await fetch(`${SAMPLE_PATH}${legacy ? 'legacy/' : ''}${name}.mp3`);
        if (!response.ok) throw new Error('SFX file unavailable');
        const buffer = await context.decodeAudioData(await response.arrayBuffer());
        if (!(buffer.duration > 0)) throw new Error('Empty SFX buffer');
        ready[name] = entry.loop ? { buffer, loop: sampleLoopRange(buffer, entry) } : { buffer };
        onReady(name);
      } catch {
        warn();
      }
    }));
  } catch {
    warn();
  }
}
