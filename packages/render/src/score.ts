/**
 * Deterministic stereo score synthesis: a musical bed plus frame-synced foley and impact cues
 * rendered on the same clock as the picture. Pure Node, no native dependencies, so the in-app chat
 * tools and the MCP motion tools can both produce the same WAV from one implementation.
 */

const SAMPLE_RATE = 48_000;
const CHANNELS = 2;

const ROOT_MIDI: Record<string, number> = {
  C: 48,
  D: 50,
  Eb: 51,
  E: 52,
  F: 53,
  G: 55,
  A: 57,
  Bb: 58,
};

export type ScoreKey = keyof typeof ROOT_MIDI;
export type ScoreMood = 'warm-pulse' | 'crisp-minimal' | 'cinematic-swell' | 'kinetic-groove';
export type ScoreCueKind = 'hit' | 'whoosh' | 'click' | 'type' | 'chime' | 'riser' | 'drop';

export type ScoreCue = {
  /** When the cue lands, in seconds on the film clock. */
  at: number;
  kind: ScoreCueKind;
  /** Relative loudness, 0.2 to 1.5; defaults to 1. */
  gain?: number;
};

export type ScoreOptions = {
  duration: number;
  bpm: number;
  key: ScoreKey;
  mood: ScoreMood;
  cues: ScoreCue[];
};

export const SCORE_KEYS: readonly ScoreKey[] = ['C', 'D', 'Eb', 'E', 'F', 'G', 'A', 'Bb'];
export const SCORE_MOODS: readonly ScoreMood[] = ['warm-pulse', 'crisp-minimal', 'cinematic-swell', 'kinetic-groove'];
export const SCORE_CUE_KINDS: readonly ScoreCueKind[] = ['hit', 'whoosh', 'click', 'type', 'chime', 'riser', 'drop'];

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Deterministic PRNG so synthesized noise textures render identically every run. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Synthesize a broadcast-headroom stereo 48 kHz 16-bit PCM WAV buffer with a musical bed and
 * sample-accurate foley/impact cues on the same clock as the video.
 */
export function synthesizeScore(options: ScoreOptions): { wav: Buffer; peakDbfs: number; rmsDbfs: number } {
  const totalSamples = Math.max(SAMPLE_RATE, Math.round(options.duration * SAMPLE_RATE));
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const root = ROOT_MIDI[options.key] ?? 48;
  const beatSec = 60 / options.bpm;
  const barSec = beatSec * 4;
  const rand = mulberry32(Math.round(options.duration * 1000) ^ (root * 97) ^ Math.round(options.bpm * 13));

  /* Chord progressions as semitone offsets from the root: warm major vs cinematic minor-lift. */
  const progressions: Record<ScoreMood, number[][]> = {
    'warm-pulse': [
      [0, 4, 7, 11],
      [9, 12, 16, 19],
      [5, 9, 12, 16],
      [7, 11, 14, 19],
    ],
    'crisp-minimal': [
      [0, 7, 12, 14],
      [5, 12, 16, 19],
      [9, 12, 16, 19],
      [7, 11, 14, 19],
    ],
    'cinematic-swell': [
      [0, 3, 7, 14],
      [-4, 0, 3, 10],
      [-2, 2, 5, 12],
      [0, 7, 12, 19],
    ],
    'kinetic-groove': [
      [0, 3, 7, 10],
      [5, 8, 12, 15],
      [7, 10, 14, 17],
      [3, 7, 10, 14],
    ],
  };
  const chords = progressions[options.mood];
  const padGain = options.mood === 'cinematic-swell' ? 0.24 : options.mood === 'crisp-minimal' ? 0.14 : 0.19;
  const pulseGain = options.mood === 'kinetic-groove' ? 0.28 : options.mood === 'cinematic-swell' ? 0.16 : 0.22;

  /* 1. Warm harmonic pad with stereo detune and dramatic arc across the film duration. */
  const chordCount = Math.ceil(options.duration / barSec);
  for (let bar = 0; bar < chordCount; bar += 1) {
    const startSec = bar * barSec;
    const endSec = Math.min(options.duration, (bar + 1) * barSec);
    const startIdx = Math.floor(startSec * SAMPLE_RATE);
    const endIdx = Math.min(totalSamples, Math.floor(endSec * SAMPLE_RATE));
    const notes = chords[bar % chords.length]!;
    for (let i = startIdx; i < endIdx; i += 1) {
      const t = i / SAMPLE_RATE;
      const local = t - startSec;
      const len = Math.max(0.1, endSec - startSec);
      /* Smooth crossfade per bar so chords glide without clicking. */
      const env = Math.min(1, local / 0.18) * Math.min(1, (len - local) / 0.22);
      /* Overall energy curve: opens confident, swells through the middle, resolves cleanly. */
      const progress = t / options.duration;
      const arc = 0.72 + 0.28 * Math.sin(Math.min(1, progress * 1.15) * Math.PI);
      const breath = 0.88 + 0.12 * Math.sin(2 * Math.PI * (t / (beatSec * 2)));
      let sL = 0;
      let sR = 0;
      for (let n = 0; n < notes.length; n += 1) {
        const hz = midiToHz(root + notes[n]!);
        const detune = (n % 2 === 0 ? 1 : -1) * 0.0022;
        const fundamentalL = Math.sin(2 * Math.PI * hz * (1 + detune) * t);
        const fundamentalR = Math.sin(2 * Math.PI * hz * (1 - detune) * t);
        const second = 0.22 * Math.sin(4 * Math.PI * hz * t);
        const pan = 0.35 + 0.3 * (n / Math.max(1, notes.length - 1));
        sL += (fundamentalL + second) * (1 - pan * 0.5);
        sR += (fundamentalR + second) * (0.5 + pan * 0.5);
      }
      const scale = (padGain * env * arc * breath) / notes.length;
      left[i]! += sL * scale;
      right[i]! += sR * scale;
    }
  }

  /* 2. Beat-locked sub-pulse, muted pluck arpeggio, and gentle high-frequency groove. */
  const totalBeats = Math.floor(options.duration / beatSec);
  for (let beat = 0; beat < totalBeats; beat += 1) {
    const beatTime = beat * beatSec;
    const progress = beatTime / options.duration;
    /* Leave the final 1.2 s open for a clean musical resolve. */
    if (options.duration - beatTime < 1.0) continue;

    const chord = chords[Math.floor(beat / 4) % chords.length]!;
    const isDownbeat = beat % 4 === 0;
    const isKick =
      options.mood === 'kinetic-groove'
        ? true
        : options.mood === 'cinematic-swell'
          ? isDownbeat
          : beat % 2 === 0;

    if (isKick) {
      const kickLen = Math.floor(0.22 * SAMPLE_RATE);
      const startIdx = Math.floor(beatTime * SAMPLE_RATE);
      const accent = isDownbeat ? 1 : 0.72;
      for (let k = 0; k < kickLen && startIdx + k < totalSamples; k += 1) {
        const u = k / SAMPLE_RATE;
        const freq = 48 + 75 * Math.exp(-u * 26);
        const env = Math.exp(-u * 14) * Math.min(1, u / 0.003);
        const sample = Math.sin(2 * Math.PI * freq * u) * env * pulseGain * accent;
        left[startIdx + k]! += sample;
        right[startIdx + k]! += sample;
      }
    }

    /* Gentle eighth-note pluck / shimmer for momentum. */
    const stepsPerBeat = options.mood === 'crisp-minimal' ? 1 : 2;
    for (let sub = 0; sub < stepsPerBeat; sub += 1) {
      const t0 = beatTime + (sub * beatSec) / stepsPerBeat;
      const startIdx = Math.floor(t0 * SAMPLE_RATE);
      const noteMidi = root + 12 + chord[(beat * stepsPerBeat + sub) % chord.length]!;
      const hz = midiToHz(noteMidi);
      const pluckLen = Math.floor(0.24 * SAMPLE_RATE);
      const pan = (beat + sub) % 2 === 0 ? 0.38 : 0.62;
      const level = (options.mood === 'cinematic-swell' ? 0.06 : 0.095) * (0.7 + 0.3 * progress);
      for (let k = 0; k < pluckLen && startIdx + k < totalSamples; k += 1) {
        const u = k / SAMPLE_RATE;
        const env = Math.exp(-u * 13) * Math.min(1, u / 0.004);
        const tone = (Math.sin(2 * Math.PI * hz * u) + 0.25 * Math.sin(4 * Math.PI * hz * u)) * env * level;
        left[startIdx + k]! += tone * (1 - pan * 0.45);
        right[startIdx + k]! += tone * (0.55 + pan * 0.45);
      }

      /* Soft brushed hat on off-beats so the groove breathes without sounding harsh. */
      if (sub === 1 && options.mood !== 'cinematic-swell') {
        const hatLen = Math.floor(0.045 * SAMPLE_RATE);
        let prev = 0;
        for (let k = 0; k < hatLen && startIdx + k < totalSamples; k += 1) {
          const u = k / SAMPLE_RATE;
          const white = rand() * 2 - 1;
          const hp = white - prev;
          prev = white * 0.65;
          const env = Math.exp(-u * 75) * 0.032;
          left[startIdx + k]! += hp * env * 0.9;
          right[startIdx + k]! += hp * env * 1.1;
        }
      }
    }
  }

  /* 3. Frame-synced foley & impact cues on the exact picture clock. */
  for (const cue of options.cues) {
    const gain = cue.gain ?? 1;
    const centerIdx = Math.round(cue.at * SAMPLE_RATE);
    if (cue.kind === 'hit' || cue.kind === 'drop') {
      const len = Math.floor((cue.kind === 'drop' ? 0.55 : 0.34) * SAMPLE_RATE);
      const shimmerHz = midiToHz(root + 24);
      for (let k = 0; k < len; k += 1) {
        const idx = centerIdx + k;
        if (idx < 0 || idx >= totalSamples) continue;
        const u = k / SAMPLE_RATE;
        const freq = 42 + 125 * Math.exp(-u * 30);
        const sub = Math.sin(2 * Math.PI * freq * u) * Math.exp(-u * 9) * 0.42;
        const snap = (rand() * 2 - 1) * Math.exp(-u * 140) * 0.16;
        const shimmer = cue.kind === 'drop' ? Math.sin(2 * Math.PI * shimmerHz * u) * Math.exp(-u * 5.5) * 0.12 : 0;
        const s = (sub + snap + shimmer) * gain;
        left[idx]! += s;
        right[idx]! += s;
      }
    } else if (cue.kind === 'whoosh') {
      const len = Math.floor(0.36 * SAMPLE_RATE);
      const startIdx = centerIdx - Math.floor(len * 0.45);
      let lp = 0;
      for (let k = 0; k < len; k += 1) {
        const idx = startIdx + k;
        if (idx < 0 || idx >= totalSamples) continue;
        const p = k / len;
        const env = Math.sin(Math.PI * p) ** 1.6 * 0.24 * gain;
        const alpha = 0.04 + 0.22 * Math.sin(Math.PI * p);
        lp += alpha * (rand() * 2 - 1 - lp);
        left[idx]! += lp * env * (1 - p * 0.6);
        right[idx]! += lp * env * (0.4 + p * 0.6);
      }
    } else if (cue.kind === 'click' || cue.kind === 'type') {
      const len = Math.floor((cue.kind === 'click' ? 0.024 : 0.018) * SAMPLE_RATE);
      const f1 = cue.kind === 'click' ? 2400 : 1750;
      const f2 = cue.kind === 'click' ? 4900 : 4100;
      for (let k = 0; k < len; k += 1) {
        const idx = centerIdx + k;
        if (idx < 0 || idx >= totalSamples) continue;
        const u = k / SAMPLE_RATE;
        const env = Math.exp(-u * 210) * 0.28 * gain;
        const s = (Math.sin(2 * Math.PI * f1 * u) * 0.65 + Math.sin(2 * Math.PI * f2 * u) * 0.35 + (rand() * 2 - 1) * 0.2) * env;
        left[idx]! += s;
        right[idx]! += s;
      }
    } else if (cue.kind === 'chime') {
      const len = Math.floor(0.85 * SAMPLE_RATE);
      const baseHz = midiToHz(root + 24);
      const fifthHz = midiToHz(root + 31);
      for (let k = 0; k < len; k += 1) {
        const idx = centerIdx + k;
        if (idx < 0 || idx >= totalSamples) continue;
        const u = k / SAMPLE_RATE;
        const env = Math.exp(-u * 4.8) * Math.min(1, u / 0.006) * 0.22 * gain;
        const sL = (Math.sin(2 * Math.PI * baseHz * u) + 0.55 * Math.sin(2 * Math.PI * fifthHz * u)) * env;
        const sR = (Math.sin(2 * Math.PI * baseHz * 1.002 * u) + 0.55 * Math.sin(2 * Math.PI * fifthHz * 0.998 * u)) * env;
        left[idx]! += sL;
        right[idx]! += sR;
      }
    } else if (cue.kind === 'riser') {
      const len = Math.floor(0.9 * SAMPLE_RATE);
      const startIdx = centerIdx - len;
      let lp = 0;
      for (let k = 0; k < len; k += 1) {
        const idx = startIdx + k;
        if (idx < 0 || idx >= totalSamples) continue;
        const p = k / len;
        const freq = 220 + 660 * p * p;
        const alpha = 0.02 + 0.28 * p;
        lp += alpha * (rand() * 2 - 1 - lp);
        const env = p * p * 0.24 * gain;
        const tone = Math.sin(2 * Math.PI * freq * (k / SAMPLE_RATE)) * 0.45 + lp * 0.55;
        left[idx]! += tone * env;
        right[idx]! += tone * env;
      }
    }
  }

  /* 4. Master fade, gentle soft-limiting, and normalization to -1.5 dBFS headroom. */
  const fadeIn = Math.floor(0.04 * SAMPLE_RATE);
  const fadeOut = Math.floor(0.35 * SAMPLE_RATE);
  let peak = 0;
  for (let i = 0; i < totalSamples; i += 1) {
    const f = (i < fadeIn ? i / fadeIn : 1) * (i > totalSamples - fadeOut ? Math.max(0, (totalSamples - i) / fadeOut) : 1);
    const l = Math.tanh(left[i]! * f * 2.4);
    const r = Math.tanh(right[i]! * f * 2.4);
    left[i] = l;
    right[i] = r;
    const m = Math.max(Math.abs(l), Math.abs(r));
    if (m > peak) peak = m;
  }

  const targetPeak = Math.pow(10, -1.5 / 20); /* -1.5 dBFS leaves clean headroom for AAC */
  const norm = peak > 0.0001 ? targetPeak / peak : 1;
  let sumSq = 0;
  let finalPeak = 0;

  const dataBytes = totalSamples * CHANNELS * 2;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); /* PCM */
  wav.writeUInt16LE(CHANNELS, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * CHANNELS * 2, 28);
  wav.writeUInt16LE(CHANNELS * 2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < totalSamples; i += 1) {
    const l = Math.max(-1, Math.min(1, left[i]! * norm));
    const r = Math.max(-1, Math.min(1, right[i]! * norm));
    sumSq += (l * l + r * r) * 0.5;
    finalPeak = Math.max(finalPeak, Math.abs(l), Math.abs(r));
    wav.writeInt16LE(Math.round(l * 32767), offset);
    wav.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }

  const rms = Math.sqrt(sumSq / totalSamples);
  const peakDbfs = Number((20 * Math.log10(Math.max(1e-6, finalPeak))).toFixed(2));
  const rmsDbfs = Number((20 * Math.log10(Math.max(1e-6, rms))).toFixed(2));
  return { wav, peakDbfs, rmsDbfs };
}

/** A safe WAV file name: the given base name sanitised, always ending in `.wav`. */
export function safeWavName(given: string | undefined): string {
  const cleaned = (given ?? 'score.wav')
    .replace(/[\\/]+/g, '-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^\.+/, '');
  const base = cleaned === '' ? 'score.wav' : cleaned;
  return base.toLowerCase().endsWith('.wav') ? base : `${base}.wav`;
}
