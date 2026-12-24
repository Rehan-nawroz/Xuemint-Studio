import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { XuemintError, masteringActive, type Project, type ResolvedMastering } from '@xuemint/schema';
import { compile, type AudioMaster } from './filtergraph.js';

/**
 * Mastering planner: measure the raw mix, then find the gain and limiter ceiling that hit the
 * requested loudness and true-peak ceiling. Each pass encodes the audio-only graph to the same
 * AAC stream a render writes and measures the decoded result with EBU R128, so loudness and
 * peaks are judged on what the person actually hears. The limiter holds the PCM true peak at its
 * ceiling; AAC can add a fraction of a dB on heavily limited material, which the planner absorbs
 * by trimming the ceiling a little. When more gain stops raising loudness, the mix has hit the
 * ceiling and the planner settles at the loudest level the ceiling allows.
 */

/** Render and probe share this AAC bitrate; higher rates keep decoded peaks near the PCM ceiling. */
export const AUDIO_BITRATE = '320k';

export type LoudnessReading = { lufs: number | null; peak: number | null };

export type MasterPlan = {
  gainDb: number;
  ceiling: number | null;
  rawLufs: number | null;
  rawPeak: number | null;
  finalLufs: number | null;
  finalPeak: number | null;
  passes: number;
};

export type MasterContext = {
  project: Project;
  projectDir: string;
  ffmpeg: string;
  /* Output seek/duration of a range export; omitted masters the whole film. */
  start?: number;
  duration?: number;
  /* Output sample rate in Hz; probe encodes use it so loudness matches the final render. */
  sampleRate?: number;
  signal?: AbortSignal;
};

/* Five passes is plenty: gain and peak corrections converge together. */
const MAX_PASSES = 5;
const LOUDNESS_TOLERANCE = 0.1;
const PEAK_TOLERANCE = 0.05;
/* Largest ceiling trim used to absorb the encoder's own inter-sample overshoot. */
const MAX_CEILING_BACKOFF_DB = 1.5;
/* alimiter's own lower bound; below that the filter refuses the graph. */
const MIN_LINEAR_CEILING = 0.0625;
const MIN_GAIN_DB = -48;
const MAX_GAIN_DB = 48;

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

function toLinear(ceilingDb: number): number {
  return Math.min(1, Math.max(MIN_LINEAR_CEILING, 10 ** (ceilingDb / 20)));
}

function clampGain(value: number): number {
  return Math.min(MAX_GAIN_DB, Math.max(MIN_GAIN_DB, value));
}

function cancelled(): XuemintError {
  return new XuemintError('RENDER_FAILED', 'Render cancelled.', { cancelled: true });
}

export function parseLoudness(stderr: string): LoudnessReading {
  const iMatch = /Integrated loudness:[\s\S]*?I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/.exec(stderr);
  const pMatch = /True peak:[\s\S]*?Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/.exec(stderr);
  return {
    lufs: iMatch ? Number(iMatch[1]) : null,
    peak: pMatch ? Number(pMatch[1]) : null,
  };
}

type RunResult = { code: number | null; stderr: string };

function runFfmpeg(bin: string, args: string[], signal?: AbortSignal): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelled());
      return;
    }
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const onAbort = (): void => {
      child.kill();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const lines: string[] = [];
    let rest = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const text = rest + chunk.toString('utf8');
      const parts = text.split(/\r?\n/);
      rest = parts.pop() ?? '';
      for (const line of parts) {
        if (line.trim() === '') continue;
        lines.push(line);
        if (lines.length > 60) lines.shift();
      }
    });
    child.on('error', (error) => {
      signal?.removeEventListener('abort', onAbort);
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) }));
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (rest.trim() !== '') lines.push(rest);
      if (signal?.aborted) reject(cancelled());
      else resolve({ code, stderr: lines.join('\n') });
    });
  });
}

async function measure(ctx: MasterContext, master: AudioMaster | undefined, probePath: string): Promise<LoudnessReading | null> {
  const graph = compile(ctx.project, {
    projectDir: ctx.projectDir,
    audioOnly: true,
    ...(master === undefined ? {} : { master }),
    ...(ctx.sampleRate === undefined ? {} : { sampleRate: ctx.sampleRate }),
  });
  if (graph.audioLabel === null) return null;
  const encode = await runFfmpeg(
    ctx.ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      ...graph.inputs,
      '-filter_complex',
      graph.filterComplex,
      ...graph.maps,
      ...(ctx.start !== undefined && ctx.start > 0 ? ['-ss', num(ctx.start)] : []),
      '-t',
      num(ctx.duration ?? graph.duration),
      '-vn',
      '-c:a',
      'aac',
      '-b:a',
      AUDIO_BITRATE,
      ...(ctx.sampleRate === undefined ? [] : ['-ar', num(ctx.sampleRate)]),
      '-f',
      'mp4',
      probePath,
    ],
    ctx.signal,
  );
  if (encode.code !== 0) {
    throw new XuemintError('RENDER_FAILED', `ffmpeg exited with code ${encode.code} while preparing the audio master.`, {
      exitCode: encode.code,
      stderr: encode.stderr.slice(-2000),
    });
  }
  const meter = await runFfmpeg(
    ctx.ffmpeg,
    ['-hide_banner', '-nostats', '-i', probePath, '-map', '0:a:0', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    ctx.signal,
  );
  if (meter.code !== 0) {
    throw new XuemintError('RENDER_FAILED', `ffmpeg exited with code ${meter.code} while measuring loudness.`, {
      exitCode: meter.code,
      stderr: meter.stderr.slice(-2000),
    });
  }
  return parseLoudness(meter.stderr);
}

/**
 * Return the mastering stage that hits the request, or null when the film has no usable sound.
 * A loudness target sets the integrated loudness; a master gain trims the final loudness, so the
 * two combine into one target level, applied before the limiter. The ceiling is only trimmed by
 * the encoder overshoot (bounded), so a loud target stays loud instead of collapsing.
 */
export async function planMaster(resolved: ResolvedMastering, ctx: MasterContext): Promise<MasterPlan | null> {
  if (!masteringActive(resolved)) return null;
  const probeDir = await mkdtemp(join(tmpdir(), 'xuemint-master-'));
  const probePath = join(probeDir, 'probe.m4a');
  try {
    const raw = await measure(ctx, undefined, probePath);
    if (raw === null || raw.peak === null) return null;
    const targetLufs = resolved.loudness !== null ? resolved.loudness + resolved.masterGain : null;
    const initialCeilingDb = resolved.truePeak;
    let gainDb = clampGain(targetLufs !== null && raw.lufs !== null ? targetLufs - raw.lufs : resolved.masterGain);
    let ceilingDb = initialCeilingDb;
    let measured: AudioMaster = { gainDb: 0, ceiling: null };
    let final: LoudnessReading = raw;
    let passes = 0;
    let gainStalled = false;
    let previous: { gainDb: number; ceilingDb: number | null; lufs: number | null } | null = null;

    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const master: AudioMaster = {
        gainDb,
        ceiling: ceilingDb === null ? null : toLinear(ceilingDb),
      };
      const reading = await measure(ctx, master, probePath);
      if (reading === null) return null;
      measured = master;
      final = reading;
      passes = pass + 1;

      let nextGain = gainDb;
      let nextCeiling = ceilingDb;
      let changed = false;
      if (targetLufs !== null && reading.lufs !== null && !gainStalled) {
        const delta = targetLufs - reading.lufs;
        if (Math.abs(delta) > LOUDNESS_TOLERANCE) {
          if (
            previous !== null &&
            previous.ceilingDb === ceilingDb &&
            gainDb > previous.gainDb &&
            previous.lufs !== null &&
            reading.lufs <= previous.lufs + 0.05
          ) {
            /* More gain no longer raises loudness: the limiter is holding the level down. */
            gainStalled = true;
          } else {
            nextGain = clampGain(gainDb + delta);
            if (nextGain !== gainDb) changed = true;
          }
        }
      }
      if (ceilingDb !== null && reading.peak !== null && reading.peak > ceilingDb + PEAK_TOLERANCE) {
        const trim = Math.min(reading.peak - ceilingDb + 0.1, MAX_CEILING_BACKOFF_DB);
        const floor = initialCeilingDb === null ? ceilingDb : initialCeilingDb - MAX_CEILING_BACKOFF_DB;
        nextCeiling = Math.max(floor, Math.max(-23, ceilingDb) - trim);
        if (nextCeiling !== ceilingDb) changed = true;
      }
      if (!changed || pass === MAX_PASSES - 1) break;
      if (nextGain !== gainDb) previous = { gainDb, ceilingDb, lufs: reading.lufs };
      gainDb = nextGain;
      ceilingDb = nextCeiling;
    }

    return {
      gainDb: measured.gainDb,
      ceiling: measured.ceiling,
      rawLufs: raw.lufs,
      rawPeak: raw.peak,
      finalLufs: final.lufs,
      finalPeak: final.peak,
      passes,
    };
  } finally {
    await rm(probeDir, { recursive: true, force: true });
  }
}


