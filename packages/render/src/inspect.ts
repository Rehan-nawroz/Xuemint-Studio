import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { XuemintError } from '@xuemint/schema';
import { parseFrameRate, resolveFfmpeg } from './ffmpeg.js';

/**
 * Measure a rendered film: decode check, container facts, per-frame brightness/contrast (to catch
 * blank or frozen frames), audio integrated loudness and true-peak headroom, and a contact sheet.
 * Shared by the Studio chat tool and the MCP tool so both surfaces report the same numbers.
 */

/** Input for inspectFilm: the video to measure, optional sample times and where to put the sheet. */
export type InspectFilmOptions = {
  /** Absolute path of the video to inspect. */
  file: string;
  /** Timestamps in seconds to sample. Omit to check first, last, and evenly spaced interior frames. */
  times?: number[];
  /** Absolute path for the contact sheet PNG (parent folders are created). Omit to skip writing one. */
  sheetPath?: string;
};

/** Measurements for one sampled frame: brightness/contrast, blankness and change from the previous sample. */
export type InspectFilmFrame = {
  t: number;
  meanLuma: number;
  contrast: number;
  looksBlank: boolean;
  diffFromPrev: number | null;
};

/**
 * The measurement report inspectFilm resolves with (also the payload of MCP `film_inspect`):
 * container facts, decode check, audio loudness/peak, sampled frames, the sheet path actually
 * written (null when none) and human-readable warnings.
 */
export type InspectFilmReport = {
  decodeOk: boolean;
  duration: number;
  width: number;
  height: number;
  fps: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  audio: { present: boolean; integratedLufs: number | null; truePeakDbtp: number | null; headroomOk: boolean };
  frames: InspectFilmFrame[];
  sheetPath: string | null;
  warnings: string[];
};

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
 * Measure a rendered film: probe streams, decode-check the whole file, measure integrated
 * loudness and true peak with ebur128, sample frames for blank/frozen checks, write a 4x3
 * contact sheet when `sheetPath` is given, and collect warnings.
 *
 * @param options The file to inspect, optional sample `times` and optional `sheetPath`.
 * @returns {@link InspectFilmReport} with the measurements, `sheetPath` (when written) and warnings.
 * @throws XuemintError `RENDER_FAILED` when ffprobe cannot read the file.
 */
export async function inspectFilm(options: InspectFilmOptions): Promise<InspectFilmReport> {
  const target = options.file;
  const { ffmpeg, ffprobe } = await resolveFfmpeg();

  /* 1. Probe streams and format. */
  const probe = await runCommand(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', target]);
  if (probe.code !== 0) {
    throw new XuemintError('RENDER_FAILED', `Could not probe "${target}": ${probe.stderr.trim() || 'ffprobe failed'}`, {
      file: target,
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
  let audioReport: InspectFilmReport['audio'] = { present: false, integratedLufs: null, truePeakDbtp: null, headroomOk: false };
  if (audio !== undefined) {
    const loud = await runCommand(ffmpeg, ['-hide_banner', '-nostats', '-i', target, '-map', '0:a:0', '-af', 'ebur128=peak=true', '-f', 'null', '-']);
    const iMatch = /Integrated loudness:[\s\S]*?I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/.exec(loud.stderr);
    const pMatch = /True peak:[\s\S]*?Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/.exec(loud.stderr);
    const integratedLufs = iMatch === null ? null : Number(iMatch[1]);
    const truePeakDbtp = pMatch === null ? null : Number(pMatch[1]);
    /* Headroom is a true-peak check only. Loudness has its own warnings below, so a loud
       but peak-safe master can be clean without hiding an actual loudness problem. */
    const headroomOk = truePeakDbtp !== null && truePeakDbtp <= -0.5;
    audioReport = { present: true, integratedLufs, truePeakDbtp, headroomOk };
  }

  /* 4. Sample key frames (first, last, interior) and measure luma/contrast/motion. */
  const sampleTimes =
    options.times ??
    (duration <= 0.4
      ? [0]
      : Array.from({ length: 8 }, (_, idx) => {
          if (idx === 0) return 0.04;
          if (idx === 7) return Math.max(0.05, Number((duration - 0.12).toFixed(2)));
          return Number(((duration * idx) / 7).toFixed(2));
        }));

  const frames: InspectFilmFrame[] = [];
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

  /* 5. Write a compact contact sheet PNG for quick visual review. */
  let sheetWritten = false;
  if (options.sheetPath !== undefined) {
    await mkdir(dirname(options.sheetPath), { recursive: true });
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
      options.sheetPath,
    ]);
    sheetWritten = sheetRun.code === 0;
  }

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

  return {
    decodeOk,
    duration,
    width,
    height,
    fps,
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    audio: audioReport,
    frames,
    sheetPath: sheetWritten ? (options.sheetPath ?? null) : null,
    warnings,
  };
}
