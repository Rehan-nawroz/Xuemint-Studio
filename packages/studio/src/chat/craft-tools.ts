import { spawn } from 'node:child_process';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ProjectStore } from '@xuemint/core';
import { timelineOf, type ToolDefinition, type ToolResult } from '@xuemint/mcp';
import { resolveFfmpeg } from '@xuemint/render';
import { XuemintError } from '@xuemint/schema';

export type CraftToolDeps = {
  /** The one project this chat may touch; the caller has already checked the directory. */
  storeFor(given: string): Promise<ProjectStore>;
};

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

const CUE_SCHEMA = z
  .object({
    at: z.number().finite().nonnegative().describe('When the cue lands, in seconds on the film clock.'),
    kind: z
      .enum(['hit', 'whoosh', 'click', 'type', 'chime', 'riser', 'drop'])
      .describe('Sound kind: hit/drop for cuts and reveals, whoosh for camera moves, click/type for UI interactions, chime for confirmations, riser for build-ups leading into `at`.'),
    gain: z.number().finite().gt(0).max(2).optional().describe('Relative loudness, 0.2 to 1.5; defaults to 1.'),
  })
  .strict();

const SCORE_SCHEMA = z
  .object({
    project: z.string().min(1).describe('Project directory: absolute, or relative to the studio root.'),
    duration: z.number().finite().min(2).max(120).describe('Total length of the score in seconds, matching the film.'),
    bpm: z.number().finite().min(60).max(180).optional().describe('Tempo in beats per minute; defaults to 118.'),
    key: z
      .enum(['C', 'D', 'Eb', 'E', 'F', 'G', 'A', 'Bb'])
      .optional()
      .describe('Musical key; defaults to C.'),
    mood: z
      .enum(['warm-pulse', 'crisp-minimal', 'cinematic-swell', 'kinetic-groove'])
      .optional()
      .describe('Musical texture and groove; defaults to warm-pulse.'),
    cues: z
      .array(CUE_SCHEMA)
      .max(120)
      .optional()
      .describe('Frame-synced sound cues (hits, whooshes, clicks, typing taps, chimes, risers) placed on the same clock as the picture.'),
    name: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe('Output file name, for example score.wav. Defaults to score.wav.'),
    stage: z
      .boolean()
      .optional()
      .describe('Also copy into motion/public/audio/ so a Remotion scene can play it with staticFile("audio/..."). Defaults to true.'),
  })
  .strict();

const INSPECT_SCHEMA = z
  .object({
    project: z.string().min(1).describe('Project directory: absolute, or relative to the studio root.'),
    file: z
      .string()
      .min(1)
      .max(240)
      .describe('Rendered video file relative to the project, for example out/film.mp4 or motion/out/promo.mp4.'),
    times: z
      .array(z.number().finite().nonnegative())
      .min(1)
      .max(12)
      .optional()
      .describe('Timestamps in seconds to inspect. Omit to check first frame, last frame, and evenly spaced interior frames.'),
  })
  .strict();

export type ScoreCue = z.infer<typeof CUE_SCHEMA>;
export type ScoreOptions = {
  duration: number;
  bpm: number;
  key: keyof typeof ROOT_MIDI;
  mood: 'warm-pulse' | 'crisp-minimal' | 'cinematic-swell' | 'kinetic-groove';
  cues: ScoreCue[];
};

function failure(error: unknown): ToolResult {
  if (error instanceof XuemintError) {
    return { ok: false, code: error.code, message: error.message, details: error.details };
  }
  return { ok: false, code: 'IO_FAILED', message: error instanceof Error ? error.message : String(error) };
}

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
  const progressions: Record<ScoreOptions['mood'], number[][]> = {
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
      const pan = ((beat + sub) % 2 === 0 ? 0.38 : 0.62);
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
        lp += alpha * ((rand() * 2 - 1) - lp);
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
        lp += alpha * ((rand() * 2 - 1) - lp);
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
    const f =
      (i < fadeIn ? i / fadeIn : 1) *
      (i > totalSamples - fadeOut ? Math.max(0, (totalSamples - i) / fadeOut) : 1);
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

function safeWavName(given: string | undefined): string {
  const cleaned = basename(given ?? 'score.wav')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^\.+/, '');
  const base = cleaned === '' ? 'score.wav' : cleaned;
  return base.toLowerCase().endsWith('.wav') ? base : `${base}.wav`;
}

function runCommand(bin: string, args: string[]): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const outChunks: Buffer[] = [];
    const errChunks: string[] = [];
    child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk.toString('utf8')));
    child.on('error', (error) => reject(error));
    child.on('close', (code) => {
      resolvePromise({ code: code ?? 1, stdout: Buffer.concat(outChunks), stderr: errChunks.join('') });
    });
  });
}

function parseFrameRate(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const [numStr, denStr] = raw.split('/');
  const num = Number(numStr);
  const den = denStr === undefined ? 1 : Number(denStr);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
  return Number((num / den).toFixed(3));
}

function measureRgbFrame(rgb: Buffer): { meanLuma: number; contrast: number } {
  const pixels = Math.floor(rgb.length / 3);
  if (pixels === 0) return { meanLuma: 0, contrast: 0 };
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < pixels * 3; i += 3) {
    const y = 0.2126 * rgb[i]! + 0.7152 * rgb[i + 1]! + 0.0722 * rgb[i + 2]!;
    sum += y;
    sumSq += y * y;
  }
  const mean = sum / pixels;
  const variance = Math.max(0, sumSq / pixels - mean * mean);
  return { meanLuma: Number(mean.toFixed(1)), contrast: Number(Math.sqrt(variance).toFixed(1)) };
}

function frameDifference(a: Buffer, b: Buffer): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let diff = 0;
  for (let i = 0; i < n; i += 1) diff += Math.abs(a[i]! - b[i]!);
  return Number((diff / n).toFixed(1));
}

/**
 * Craft tools for making and verifying studio-grade motion films:
 * - `motion_score`: sample-accurate stereo music + foley cues on the same clock as the picture.
 * - `film_inspect`: decode check, frame luma/contrast/blank detection, contact sheet, and audio LUFS/true-peak headroom check.
 */
export function craftTools(deps: CraftToolDeps): ToolDefinition[] {
  const scoreTool: ToolDefinition = {
    name: 'motion_score',
    title: 'motion.score',
    description:
      'Synthesize a broadcast-headroom stereo WAV score (musical bed plus frame-synced foley cues like hit, whoosh, click, type, chime, riser, drop), import it into the project media library, and optionally stage it to motion/public/audio/ for Remotion <Audio src={staticFile(...)} />.',
    inputSchema: SCORE_SCHEMA,
    annotations: { title: 'motion.score', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(args) {
      try {
        const parsed = SCORE_SCHEMA.parse(args);
        const store = await deps.storeFor(parsed.project);
        const fileName = safeWavName(parsed.name);
        const { wav, peakDbfs, rmsDbfs } = synthesizeScore({
          duration: parsed.duration,
          bpm: parsed.bpm ?? 118,
          key: parsed.key ?? 'C',
          mood: parsed.mood ?? 'warm-pulse',
          cues: parsed.cues ?? [],
        });

        const assetsDir = join(store.dir, 'assets');
        await mkdir(assetsDir, { recursive: true });
        const temporary = join(assetsDir, `score-${randomUUID()}.wav`);
        await writeFile(temporary, wav);

        let asset;
        try {
          asset = await store.importAsset(temporary, { kind: 'chat', name: 'studio' });
        } finally {
          await rm(temporary, { force: true }).catch(() => undefined);
        }

        let publicPath: string | null = null;
        if (parsed.stage !== false) {
          const audioDir = join(store.dir, 'motion', 'public', 'audio');
          await mkdir(audioDir, { recursive: true });
          await copyFile(join(store.dir, asset.path), join(audioDir, fileName));
          publicPath = `audio/${fileName}`;
        }

        const after = store.read();
        return {
          ok: true,
          revision: after.revision,
          data: {
            assetId: asset.id,
            publicPath,
            duration: parsed.duration,
            bpm: parsed.bpm ?? 118,
            key: parsed.key ?? 'C',
            mood: parsed.mood ?? 'warm-pulse',
            cueCount: parsed.cues?.length ?? 0,
            peakDbfs,
            rmsDbfs,
            timeline: timelineOf(after),
          },
        };
      } catch (error) {
        return failure(error);
      }
    },
  };

  const inspectTool: ToolDefinition = {
    name: 'film_inspect',
    title: 'film.inspect',
    description:
      'Inspect a rendered video file by measurement and frame sampling: confirms clean decode, checks duration/size/fps, measures per-frame brightness/contrast to catch blank or frozen frames (including frame 1 and the last frame), measures audio loudness (LUFS) and true peak headroom (dBTP), and writes a contact sheet PNG.',
    inputSchema: INSPECT_SCHEMA,
    annotations: { title: 'film.inspect', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(args) {
      try {
        const parsed = INSPECT_SCHEMA.parse(args);
        const store = await deps.storeFor(parsed.project);
        const root = resolve(store.dir);
        const target = resolve(root, parsed.file);
        if (target !== root && !target.startsWith(root + sep)) {
          throw new XuemintError('INVALID_ARGS', `File "${parsed.file}" must stay inside the project directory.`, {
            file: parsed.file,
          });
        }

        const { ffmpeg, ffprobe } = await resolveFfmpeg();

        /* 1. Probe streams and format. */
        const probe = await runCommand(ffprobe, [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          target,
        ]);
        if (probe.code !== 0) {
          throw new XuemintError('RENDER_FAILED', `Could not probe "${parsed.file}": ${probe.stderr.trim() || 'ffprobe failed'}`, {
            file: parsed.file,
          });
        }
        const meta = JSON.parse(probe.stdout.toString('utf8')) as {
          format?: { duration?: string; size?: string };
          streams?: Array<{
            codec_type?: string;
            codec_name?: string;
            width?: number;
            height?: number;
            avg_frame_rate?: string;
            r_frame_rate?: string;
          }>;
        };
        const video = meta.streams?.find((s) => s.codec_type === 'video');
        const audio = meta.streams?.find((s) => s.codec_type === 'audio');
        const duration = Number(Number(meta.format?.duration ?? 0).toFixed(3));
        const width = video?.width ?? 0;
        const height = video?.height ?? 0;
        const fps = parseFrameRate(video?.avg_frame_rate) ?? parseFrameRate(video?.r_frame_rate);

        /* 2. Decode integrity check. */
        const decode = await runCommand(ffmpeg, ['-v', 'error', '-xerror', '-i', target, '-f', 'null', '-']);
        const decodeOk = decode.code === 0 && decode.stderr.trim() === '';

        /* 3. Audio loudness & true peak (ebur128). */
        let audioReport: {
          present: boolean;
          integratedLufs: number | null;
          truePeakDbtp: number | null;
          headroomOk: boolean;
        } = { present: false, integratedLufs: null, truePeakDbtp: null, headroomOk: false };
        if (audio !== undefined) {
          const loud = await runCommand(ffmpeg, [
            '-hide_banner',
            '-nostats',
            '-i',
            target,
            '-map',
            '0:a:0',
            '-af',
            'ebur128=peak=true',
            '-f',
            'null',
            '-',
          ]);
          const iMatch = /Integrated loudness:[\s\S]*?I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/.exec(loud.stderr);
          const pMatch = /True peak:[\s\S]*?Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/.exec(loud.stderr);
          const integratedLufs = iMatch === null ? null : Number(iMatch[1]);
          const truePeakDbtp = pMatch === null ? null : Number(pMatch[1]);
          const headroomOk =
            truePeakDbtp !== null &&
            truePeakDbtp <= -0.5 &&
            integratedLufs !== null &&
            integratedLufs >= -26 &&
            integratedLufs <= -8;
          audioReport = { present: true, integratedLufs, truePeakDbtp, headroomOk };
        }

        /* 4. Sample key frames (first, last, interior) and measure luma/contrast/motion. */
        const sampleTimes =
          parsed.times ??
          (duration <= 0.4
            ? [0]
            : Array.from({ length: 8 }, (_, idx) => {
                if (idx === 0) return 0.04;
                if (idx === 7) return Math.max(0.05, Number((duration - 0.12).toFixed(2)));
                return Number(((duration * idx) / 7).toFixed(2));
              }));

        const frames: Array<{ t: number; meanLuma: number; contrast: number; looksBlank: boolean; diffFromPrev: number | null }> = [];
        let prevRgb: Buffer | null = null;
        for (const t of sampleTimes) {
          const clamped = Math.max(0, Math.min(Math.max(0, duration - 0.04), t));
          const grab = await runCommand(ffmpeg, [
            '-v',
            'error',
            '-ss',
            String(clamped),
            '-i',
            target,
            '-frames:v',
            '1',
            '-vf',
            'scale=160:90',
            '-f',
            'rawvideo',
            '-pix_fmt',
            'rgb24',
            '-',
          ]);
          const { meanLuma, contrast } = measureRgbFrame(grab.stdout);
          const diffFromPrev = prevRgb === null ? null : frameDifference(prevRgb, grab.stdout);
          prevRgb = grab.stdout;
          frames.push({ t: clamped, meanLuma, contrast, looksBlank: contrast < 3.5, diffFromPrev });
        }

        /* 5. Write a compact contact sheet PNG in out/ for quick visual review. */
        const sheetRel = 'out/inspect-sheet.png';
        const sheetAbs = join(root, sheetRel);
        await mkdir(join(root, 'out'), { recursive: true });
        const sheetFps = duration > 0 ? Math.max(0.2, Number((12 / Math.max(1, duration)).toFixed(3))) : 1;
        const sheetRun = await runCommand(ffmpeg, [
          '-y',
          '-v',
          'error',
          '-i',
          target,
          '-vf',
          `fps=${sheetFps},scale=480:-1,tile=4x3`,
          '-frames:v',
          '1',
          sheetAbs,
        ]);

        const warnings: string[] = [];
        if (!decodeOk) warnings.push(`Decode reported errors: ${decode.stderr.trim().slice(0, 200)}`);
        if (frames[0]?.looksBlank) {
          warnings.push(`First frame (t=${frames[0].t}s) looks blank (luma=${frames[0].meanLuma}, contrast=${frames[0].contrast}) — start in motion on frame 1.`);
        }
        const lastFrame = frames[frames.length - 1];
        if (lastFrame?.looksBlank) {
          warnings.push(`Last frame (t=${lastFrame.t}s) looks blank (luma=${lastFrame.meanLuma}, contrast=${lastFrame.contrast}) — end on a held brand lockup.`);
        }
        const blankCount = frames.filter((f) => f.looksBlank).length;
        if (blankCount > 0 && !frames[0]?.looksBlank && !lastFrame?.looksBlank) {
          warnings.push(`${blankCount} sampled frame(s) look blank or solid-colour — check scene joins for gaps.`);
        }
        const frozenCount = frames.filter((f) => f.diffFromPrev !== null && f.diffFromPrev < 0.8).length;
        if (frozenCount >= 3) {
          warnings.push(`${frozenCount} sampled frames barely changed from the previous sample — check for static/frozen stretches.`);
        }
        if (!audioReport.present) {
          warnings.push('No audio stream found — add a score with motion_score or import a music track.');
        } else {
          if (audioReport.integratedLufs !== null && audioReport.integratedLufs < -26) {
            warnings.push(`Audio is too quiet (${audioReport.integratedLufs} LUFS) — aim for -16 to -12 LUFS.`);
          }
          if (audioReport.truePeakDbtp !== null && audioReport.truePeakDbtp > -0.5) {
            warnings.push(`Audio true peak (${audioReport.truePeakDbtp} dBTP) risks AAC clipping — keep below -1.0 dBTP.`);
          }
        }

        const project = store.read();
        return {
          ok: true,
          revision: project.revision,
          data: {
            file: parsed.file,
            decodeOk,
            duration,
            width,
            height,
            fps,
            videoCodec: video?.codec_name ?? null,
            audioCodec: audio?.codec_name ?? null,
            audio: audioReport,
            frames,
            sheetPath: sheetRun.code === 0 ? sheetRel : null,
            warnings,
          },
        };
      } catch (error) {
        return failure(error);
      }
    },
  };

  return [scoreTool, inspectTool];
}
