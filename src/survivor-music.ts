import { PHASE_SECONDS, RUN_BOSS_SECONDS } from './data/phases.ts';
import { TICKS_PER_SECOND } from './simulation-time.ts';
import { sampleLoopRange, type SampleMeta } from './sfx-samples.ts';
import type { StageState } from './stage-types.ts';

const PATH = './audio/bgm/';
const MUSIC_GAIN = 0.22;
const CROSSFADE = 1.2;
const RESUME_FADE = 0.12;
const TRACKS = {
  bgm_title: true, bgm_combat_early: true, bgm_combat_late: true, bgm_ace: true,
  bgm_victory: false, bgm_defeat: false,
} as const;
type Track = keyof typeof TRACKS;
const NEXT_TRACK: Partial<Record<Track, Track>> = {
  bgm_title: 'bgm_combat_early', bgm_combat_early: 'bgm_combat_late', bgm_combat_late: 'bgm_ace',
};
type MusicState = Pick<StageState, 'phase' | 'tick'>;
type Sample = { buffer: AudioBuffer; loop?: { start: number; end: number } };
type Playhead = { track: Track; offset: number };
type Voice = Playhead & { source: AudioBufferSourceNode; gain: GainNode; start: number; fade: number };

export function survivorMusicTrack({ phase, tick }: MusicState): Track {
  if (phase === 'title') return 'bgm_title';
  if (phase === 'clear') return 'bgm_victory';
  if (phase !== 'playing' && phase !== 'draft' && phase !== 'chest') return 'bgm_defeat';
  const elapsed = tick / TICKS_PER_SECOND;
  return elapsed >= RUN_BOSS_SECONDS ? 'bgm_ace' : elapsed >= 2 * PHASE_SECONDS ? 'bgm_combat_late' : 'bgm_combat_early';
}

export class SurvivorMusic {
  private readonly context: AudioContext;
  private readonly music: GainNode;
  private readonly duckGain: GainNode;
  private readonly manifest: Promise<Partial<Record<Track, SampleMeta>>>;
  private readonly loading = new Set<Track>();
  private readonly tracks = new Map<Track, Sample | null>();
  private readonly retiring = new Set<Voice>();
  private current: Voice | undefined;
  private paused: Playhead | undefined;
  private desired: Track | undefined;
  private lastTick = -1;
  private draft = false;
  private finishedStinger = false;
  private duckUntil = 0;
  private duckLevel = 1;

  constructor(context: AudioContext, destination: AudioNode) {
    this.context = context;
    this.music = context.createGain();
    this.music.gain.value = MUSIC_GAIN;
    this.duckGain = context.createGain();
    this.music.connect(this.duckGain);
    this.duckGain.connect(destination);
    this.manifest = typeof context.decodeAudioData === 'function'
      ? fetch(`${PATH}manifest.json`).then(async response => response.ok ? await response.json() : {}).catch(() => ({}))
      : Promise.resolve({});
  }

  private warm(track: Track): void {
    if (this.tracks.has(track) || this.loading.has(track)) return;
    this.loading.add(track);
    void this.load(track).then(sample => this.tracks.set(track, sample), () => this.tracks.set(track, null))
      .finally(() => this.loading.delete(track));
  }

  private async load(track: Track): Promise<Sample | null> {
    const entry = (await this.manifest)[track];
    if (!entry || entry.loop !== TRACKS[track] || !Number.isSafeInteger(entry.samples) || entry.samples <= 0
      || !Number.isSafeInteger(entry.sampleRate) || entry.sampleRate <= 0) return null;
    const response = await fetch(`${PATH}${track}.mp3`);
    if (!response.ok) return null;
    const buffer = await this.context.decodeAudioData(await response.arrayBuffer());
    if (!(buffer.duration > 0)) return null;
    return { buffer, loop: entry.loop ? sampleLoopRange(buffer, entry) : undefined };
  }

  update(state: MusicState, active: boolean): void {
    const track = survivorMusicTrack(state);
    const now = this.context.currentTime;
    if (state.tick < this.lastTick) {
      this.pause();
      this.paused = undefined;
      this.finishedStinger = false;
    }
    this.lastTick = state.tick;
    if (this.desired !== track) {
      this.desired = track;
      this.paused = undefined;
      this.finishedStinger = false;
      this.warm(track);
      const next = NEXT_TRACK[track];
      if (next) this.warm(next);
      if (track === 'bgm_combat_early') {
        this.warm('bgm_victory');
        this.warm('bgm_defeat');
      }
    }
    const draft = state.phase === 'draft';
    if (this.draft !== draft) {
      this.draft = draft;
      this.music.gain.setTargetAtTime(MUSIC_GAIN * (draft ? 0.55 : 1), now, 0.06);
    }
    if (!active) {
      this.pause();
      return;
    }
    if (this.current?.track === track || this.finishedStinger) return;
    const sample = this.tracks.get(track);
    if (!sample) {
      if (sample === null && !TRACKS[track] && this.current) this.retire(this.current);
      return;
    }
    const offset = this.paused?.offset ?? sample.loop?.start ?? 0;
    const fade = this.current ? CROSSFADE : RESUME_FADE;
    if (this.current) this.retire(this.current);
    this.paused = undefined;
    const source = this.context.createBufferSource(), gain = this.context.createGain();
    source.buffer = sample.buffer;
    if (sample.loop) {
      source.loop = true;
      source.loopStart = sample.loop.start;
      source.loopEnd = sample.loop.end;
    }
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + fade);
    source.connect(gain);
    gain.connect(this.music);
    const voice: Voice = { track, source, gain, start: now, offset, fade };
    this.current = voice;
    source.onended = () => {
      this.retiring.delete(voice);
      if (this.current === voice) {
        this.current = undefined;
        this.finishedStinger = !TRACKS[track];
      }
      source.disconnect();
      gain.disconnect();
    };
    source.start(now, offset);
  }

  duck(level: number, duration: number): void {
    const now = this.context.currentTime;
    this.duckLevel = Math.min(now < this.duckUntil ? this.duckLevel : 1, level);
    this.duckUntil = Math.max(this.duckUntil, now + duration);
    const gain = this.duckGain.gain;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(this.duckLevel, now, 0.012);
    gain.setTargetAtTime(1, this.duckUntil, 0.055);
  }

  pause(): void {
    const current = this.current;
    this.current = undefined;
    if (current) {
      const { source, start, offset, track } = current;
      const position = offset + Math.max(0, this.context.currentTime - start);
      if (track === this.desired && source.loop) {
        const duration = source.loopEnd - source.loopStart;
        this.paused = { track, offset: source.loopStart + (position - source.loopStart) % duration };
      } else if (track === this.desired && position < (source.buffer?.duration ?? 0)) {
        this.paused = { track, offset: position };
      } else if (track === this.desired) this.finishedStinger = true;
      source.stop();
    }
    for (const voice of this.retiring) voice.source.stop();
    this.retiring.clear();
  }

  private retire(voice: Voice): void {
    this.current = undefined;
    this.retiring.add(voice);
    const now = this.context.currentTime;
    const gain = voice.gain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(Math.min(1, (now - voice.start) / voice.fade), now);
    gain.linearRampToValueAtTime(0, now + CROSSFADE);
    voice.source.stop(now + CROSSFADE);
  }
}
