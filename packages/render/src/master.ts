import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { XuemintError, isNeutralCompressor, masteringActive, type Compressor, type Project, type ResolvedMastering } from '@xuemint/schema';
import { compile, type AudioMaster, type CompFile } from './filtergraph.js';

/**
 * Mastering planner: measure the raw mix, then find the gain, limiter ceiling, clipper trim and
 * dynamics curve that hit the requested loudness, true-peak ceiling and loudness range. Each pass
 * encodes the audio-only graph to the same AAC stream a render writes and measures the decoded
 * result with EBU R128, so loudness, LRA and peaks are judged on what the person actually hears.
 *
 * A true-peak ceiling at or below 0 dBTP uses the look-ahead limiter, which holds the PCM true
 * peak at its ceiling; AAC can add a fraction of a dB on heavily limited material, which the
 * planner absorbs by trimming the ceiling a little. A ceiling above 0 dBTP asks for a deliberately
 * clipped master: the mix is hard-clipped at full scale and trimmed to that ceiling, so loud
 * targets keep their dynamics instead of being pumped down by a limiter.
 *
 * A loudness-range (LRA) target shapes the dynamics with a fixed compand curve before the gain:
 * widening when the mix is flatter than the target, narrowing when it is wider. When more gain
 * stops raising loudness the planner settles at the loudest level the ceiling allows.
 */

/** Render and probe share this AAC bitrate; higher rates keep decoded peaks near the PCM ceiling. */
export const AUDIO_BITRATE = '320k';

export type LoudnessReading = { lufs: number | null; lra: number | null; peak: number | null };

export type MasterPlan = {
  gainDb: number;
  ceiling: number | null;
  mode: 'limiter' | 'clip';
  range: { pivotDb: number; ratio: number } | null;
  compressor: Compressor | null;
  rawLufs: number | null;
  rawLra: number | null;
  rawPeak: number | null;
  finalLufs: number | null;
  finalLra: number | null;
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
  /* Rendered composition mezzanines, so comp audio is measured with the rest of the mix. */
  compFiles?: Record<string, CompFile>;
};

/* Nine passes is the mastering budget: gain, ceiling and range corrections converge together,
   with room to undo a wrong-way range move. */
const MAX_PASSES = 9;
const LOUDNESS_TOLERANCE = 0.1;
const PEAK_TOLERANCE = 0.05;
const LRA_TOLERANCE = 0.25;
/* First guess for how many LU of range each unit of dynamics ratio buys; refined from the passes. */
const LRA_SLOPE = 5;
const MIN_LRA_SLOPE = 1;
const MAX_LRA_SLOPE = 15;
const MIN_RATIO = 0.5;
const MAX_RATIO = 3;
/* Largest ceiling trim used to absorb the encoder's own inter-sample overshoot; AAC can ring
   several dB above a dense transient, so the planner needs room to step down until the decoded
   probe actually clears the ceiling. */
const MAX_CEILING_BACKOFF_DB = 6;
/* A hard-clipped waveform rings further in AAC, so the clipped path may trim the ceiling further. */
const MAX_CLIP_BACKOFF_DB = 12;
/* Damped trim steps keep a noisy decoded peak from oscillating around the requested hot ceiling. */
const CLIP_TRIM_DAMPING = 0.75;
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

function clampRatio(value: number): number {
  return Math.round(Math.min(MAX_RATIO, Math.max(MIN_RATIO, value)) * 1000) / 1000;
}

function cancelled(): XuemintError {
  return new XuemintError('RENDER_FAILED', 'Render cancelled.', { cancelled: true });
}

export function parseLoudness(stderr: string): LoudnessReading {
  const iMatch = /Integrated loudness:[\s\S]*?I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/.exec(stderr);
  const lraMatch = /Loudness range:[\s\S]*?LRA:\s*(-?\d+(?:\.\d+)?)\s*LU/.exec(stderr);
  const pMatch = /True peak:[\s\S]*?Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/.exec(stderr);
  return {
    lufs: iMatch ? Number(iMatch[1]) : null,
    lra: lraMatch ? Number(lraMatch[1]) : null,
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
    ...(ctx.compFiles === undefined ? {} : { compFiles: ctx.compFiles }),
    ...(ctx.duration === undefined
      ? {}
      : { window: { start: ctx.start ?? 0, duration: ctx.duration } }),
  });
  if (graph.audioLabel === null) return null;
  const seek = (ctx.start ?? 0) - graph.windowStart;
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
      ...(seek > 0 ? ['-ss', num(seek)] : []),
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
 * two combine into one target level, applied before the limiter or clipper. The ceiling is only
 * trimmed by the encoder overshoot (bounded), so a loud target stays loud instead of collapsing.
 * A ceiling above 0 dBTP selects the hard-clipping path; a loudness-range target moves the
 * dynamics ratio until the measured LRA reaches it (or the ratio bound).
 */
export async function planMaster(resolved: ResolvedMastering, ctx: MasterContext): Promise<MasterPlan | null> {
  if (!masteringActive(resolved)) return null;
  const probeDir = await mkdtemp(join(tmpdir(), 'xuemint-master-'));
  const probePath = join(probeDir, 'probe.m4a');
  try {
    const raw = await measure(ctx, undefined, probePath);
    if (raw === null || raw.peak === null) return null;
    const targetLufs = resolved.loudness !== null ? resolved.loudness + resolved.masterGain : null;
    const targetLra = resolved.loudnessRange;
    const initialCeilingDb = resolved.truePeak;
    const clipped = initialCeilingDb !== null && initialCeilingDb > 0;
    /* Put the expansion pivot near the mix's own level so widening stays balanced around it. */
    const pivotDb = Math.min(-3, Math.max(-40, Number(((raw.lufs ?? -11) - 5).toFixed(2))));
    let gainDb = clampGain(targetLufs !== null && raw.lufs !== null ? targetLufs - raw.lufs : resolved.masterGain);
    let ceilingDb = initialCeilingDb;
    let ratio = 1;
    let slope = LRA_SLOPE;
    let lastRatio: number | null = null;
    let lastLraMiss: number | null = null;
    let lastState: { gainDb: number; ceilingDb: number | null } | null = null;
    let previousRatio: number | null = null;
    let previousLra: number | null = null;
    let lraStalled = false;
    let measured: AudioMaster = { gainDb: 0, ceiling: null };
    let final: LoudnessReading = raw;
    let passes = 0;
    let gainStalled = false;
    let previous: { gainDb: number; ceilingDb: number | null; lufs: number | null } | null = null;
    /* A clipped master can bounce a little around the exact peak because AAC's overshoot
       follows the waveform. Keep the close pass instead of blindly returning the last one. */
    let bestClipped: { master: AudioMaster; reading: LoudnessReading; passes: number; error: number } | null = null;
    /* The limiter path can also bounce around AAC's inter-sample ringing on dense material:
       keep the feasible pass (decoded peak inside the requested ceiling) closest to the loudness
       and range targets instead of returning whichever last trim happened to land. */
    let bestLimiter: { master: AudioMaster; reading: LoudnessReading; passes: number; error: number } | null = null;

    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const master: AudioMaster = {
        gainDb,
        ceiling: ceilingDb === null ? null : clipped ? 10 ** (ceilingDb / 20) : toLinear(ceilingDb),
        ...(clipped ? { mode: 'clip' as const } : {}),
        ...(ratio === 1 ? {} : { range: { pivotDb, ratio } }),
        ...(resolved.compressor === null || isNeutralCompressor(resolved.compressor) ? {} : { compressor: resolved.compressor }),
      };
      const reading = await measure(ctx, master, probePath);
      if (reading === null) return null;
      measured = master;
      final = reading;
      passes = pass + 1;
      if (clipped && initialCeilingDb !== null) {
        const loudnessMiss = targetLufs !== null && reading.lufs !== null ? Math.abs(targetLufs - reading.lufs) : 0;
        const peakMiss = reading.peak !== null ? Math.abs(reading.peak - initialCeilingDb) : 0;
        const error = Math.max(loudnessMiss, peakMiss);
        if (bestClipped === null || error < bestClipped.error - 1e-9) {
          bestClipped = { master, reading, passes, error };
        }
      } else if (!clipped && initialCeilingDb !== null && reading.peak !== null && reading.peak <= initialCeilingDb + PEAK_TOLERANCE) {
        const loudnessMiss = targetLufs !== null && reading.lufs !== null ? Math.abs(targetLufs - reading.lufs) : 0;
        const rangeMiss = targetLra !== null && reading.lra !== null ? Math.abs(targetLra - reading.lra) : 0;
        const error = loudnessMiss + rangeMiss + Math.abs(reading.peak - initialCeilingDb) * 0.001;
        if (bestLimiter === null || error < bestLimiter.error - 1e-9) {
          bestLimiter = { master, reading, passes, error };
        }
      }

      let nextGain = gainDb;
      let nextCeiling = ceilingDb;
      let nextRatio = ratio;
      let changed = false;
      let reverted = false;
      let ratioMoved = false;
      let lraMiss: number | null = null;
      if (ceilingDb !== null && reading.peak !== null) {
        if (clipped) {
          /* In clip mode the post-clip trim sets the decoded true peak, while the pre-gain sets
             the loudness through the hard clipper. Trim to the peak first, then take that trim
             change out of the loudness error so the two adjustments do not fight each other. */
          const target = initialCeilingDb ?? ceilingDb;
          const peakError = target - reading.peak;
          if (Math.abs(peakError) > PEAK_TOLERANCE) {
            const candidate = ceilingDb + peakError * CLIP_TRIM_DAMPING;
            const floor = target - MAX_CLIP_BACKOFF_DB;
            const roof = target + MAX_CLIP_BACKOFF_DB;
            nextCeiling = Math.min(roof, Math.max(floor, Math.round(candidate * 100) / 100));
            if (Math.abs(nextCeiling - ceilingDb) > 0.01) changed = true;
          }
          if (targetLufs !== null && reading.lufs !== null) {
            const trimShift = (nextCeiling ?? ceilingDb) - ceilingDb;
            const loudnessError = targetLufs - (reading.lufs + trimShift);
            if (Math.abs(loudnessError) > LOUDNESS_TOLERANCE) {
              nextGain = clampGain(gainDb + loudnessError * CLIP_TRIM_DAMPING);
              if (nextGain !== gainDb) changed = true;
            }
          }
        } else if (reading.peak > (initialCeilingDb ?? ceilingDb) + PEAK_TOLERANCE) {
          const targetCeiling = initialCeilingDb ?? ceilingDb;
          const trim = Math.min(reading.peak - targetCeiling + 0.1, MAX_CEILING_BACKOFF_DB);
          const floor = targetCeiling - MAX_CEILING_BACKOFF_DB;
          nextCeiling = Math.max(floor, Math.max(-23, ceilingDb) - trim);
          if (nextCeiling !== ceilingDb) changed = true;
        }
      }
      if (targetLra !== null && reading.lra !== null && !lraStalled) {
        const delta = targetLra - reading.lra;
        lraMiss = Math.abs(delta);
        if (lraMiss > LRA_TOLERANCE) {
          if (lastLraMiss !== null && ratio !== lastRatio && lraMiss > lastLraMiss + 0.1) {
            /* The ratio move pushed the range the wrong way (a hard limiter can undo an expansion):
               stop shaping, restore the best ratio and the exact stage settings that went with it. */
            lraStalled = true;
            if (lastRatio !== null && lastRatio !== ratio) {
              nextRatio = lastRatio;
              nextGain = lastState?.gainDb ?? nextGain;
              nextCeiling = lastState === null ? nextCeiling : lastState.ceilingDb;
              reverted = true;
              changed = true;
            }
          } else {
            if (previousRatio !== null && previousLra !== null && Math.abs(ratio - previousRatio) > 0.01) {
              const measured = (reading.lra - previousLra) / (ratio - previousRatio);
              if (Number.isFinite(measured) && measured > MIN_LRA_SLOPE) {
                slope = Math.min(MAX_LRA_SLOPE, Math.max(MIN_LRA_SLOPE, measured));
              }
            }
            const candidate = clampRatio(ratio + delta / slope);
            if (candidate !== ratio) {
              nextRatio = candidate;
              ratioMoved = true;
              changed = true;
            }
          }
        }
      }
      if (ratioMoved) {
        /* Remember the settings of the pass that had the ratio we may have to come back to. */
        previousRatio = ratio;
        previousLra = reading.lra;
        lastRatio = ratio;
        lastLraMiss = lraMiss;
        lastState = { gainDb, ceilingDb };
      }
      if (reverted || clipped) {
        /* Clipped masters already moved their pre-gain with the crest above; the limiter path leaves
           gain alone while its trim shifts the level about one-to-one. */
      } else if (targetLufs !== null && reading.lufs !== null && !gainStalled) {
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
      if (!changed || pass === MAX_PASSES - 1) break;
      if (nextGain !== gainDb) previous = { gainDb, ceilingDb, lufs: reading.lufs };
      gainDb = nextGain;
      ceilingDb = nextCeiling;
      ratio = nextRatio;
    }

    const chosen = clipped && bestClipped !== null
      ? { master: bestClipped.master, reading: bestClipped.reading, passes: bestClipped.passes }
      : !clipped && bestLimiter !== null
        ? { master: bestLimiter.master, reading: bestLimiter.reading, passes: bestLimiter.passes }
        : { master: measured, reading: final, passes };
    return {
      gainDb: chosen.master.gainDb,
      ceiling: chosen.master.ceiling,
      mode: chosen.master.mode ?? 'limiter',
      range: chosen.master.range ?? null,
      compressor: chosen.master.compressor ?? null,
      rawLufs: raw.lufs,
      rawLra: raw.lra,
      rawPeak: raw.peak,
      finalLufs: chosen.reading.lufs,
      finalLra: chosen.reading.lra,
      finalPeak: chosen.reading.peak,
      passes: chosen.passes,
    };
  } finally {
    await rm(probeDir, { recursive: true, force: true });
  }
}
