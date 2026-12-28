import { spawn } from 'node:child_process';
import { XuemintError } from '@xuemint/schema';
import { detectBeats } from './beats.js';
import { resolveFfmpeg } from './ffmpeg.js';
import { detectCuts, type CutPoint } from './reference.js';

/**
 * Video measurement for the reverse and style-sampling workflows: probe details, look statistics
 * (luma, contrast, saturation, black-and-white share, warmth), a dominant-colour palette, and
 * the two reports built from them — a rebuild plan for a reference video and a style sheet for
 * a series. The look statistics follow HyperFrames' measure/look.ts (Apache-2.0, see
 * THIRD_PARTY_NOTICES.md).
 */

export type Roi = { x: number; y: number; w: number; h: number };

export type VideoProbeReport = {
  file: string;
  width: number;
  height: number;
  fps: number;
  fpsText: string;
  duration: number;
  frames: number;
  pictureDuration: number;
  audio: boolean;
  codec: string | null;
  vfr: boolean;
  hdr: boolean;
  notes: string[];
};

export type LookStats = {
  frames: number;
  luma: number;
  contrast: number;
  saturation: number;
  bwShare: number;
  warmth: number;
};

export type LookComparison = {
  lumaRatio: number;
  contrastRatio: number;
  saturationRatio: number;
  bwShareDiff: number;
  warmthDiff: number;
};

export type PaletteColor = { hex: string; share: number };

export type ReverseShot = { index: number; start: number; end: number; duration: number };

export type ReverseAudioReport = { present: boolean; bpm: number | null; beats: number[]; onsets: number[] };

export type ReversePlan = {
  video: string;
  probe: VideoProbeReport;
  cuts: CutPoint[];
  shots: ReverseShot[];
  look: LookStats;
  palette: PaletteColor[];
  audio: ReverseAudioReport | null;
  newProject: { width: number; height: number; fps: number; duration: number };
  notes: string[];
};

export type StylePacing = {
  shots: number;
  averageShot: number;
  shortest: number;
  longest: number;
  cutsPerMinute: number;
  cuts: number[];
};

export type StyleSheet = {
  video: string;
  probe: VideoProbeReport;
  pacing: StylePacing;
  look: LookStats;
  palette: PaletteColor[];
  audio: (ReverseAudioReport & { beatsOnCuts: number }) | null;
  suggestions: { registry: string[]; notes: string[] };
  markdown: string;
};

const LOOK_FLOOR = { luma: 1, contrast: 1, saturation: 0.01 };
const SECTION_SECONDS = 60;

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function runBin(bin: string, args: string[]): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolvePromise({ code: code ?? 1, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
}

type ProbeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  nb_frames?: string;
  duration?: string;
  color_transfer?: string;
  color_primaries?: string;
  disposition?: { attached_pic?: number };
};

type ProbeJson = {
  format?: { duration?: string };
  streams?: ProbeStream[];
};

function rateOf(text: string | undefined): { value: number; text: string } | null {
  if (text === undefined || text === 'N/A' || text === '') return null;
  const [top, bottom = '1'] = text.split('/');
  const numerator = Number(top);
  const denominator = Number(bottom);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || numerator <= 0 || denominator <= 0) return null;
  return { value: numerator / denominator, text };
}

/** Probe a video file with ffprobe: canvas, frame rate, duration, frames, audio, codec, VFR and HDR flags. */
export async function probeVideo(file: string): Promise<VideoProbeReport> {
  const { ffprobe } = await resolveFfmpeg();
  const result = await runBin(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  if (result.code !== 0) {
    throw new XuemintError('ASSET_UNREADABLE', `ffprobe could not read ${file}.`, { file, stderr: result.stderr.trim() });
  }
  let info: ProbeJson;
  try {
    info = JSON.parse(result.stdout.toString('utf8')) as ProbeJson;
  } catch {
    throw new XuemintError('ASSET_UNREADABLE', `ffprobe returned invalid JSON for ${file}.`, { file });
  }
  const video = info.streams?.find((stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1);
  if (video === undefined) {
    throw new XuemintError('INVALID_ARGS', `${file} has no video stream to measure.`, { file });
  }
  const audio = info.streams?.some((stream) => stream.codec_type === 'audio') ?? false;
  const avg = rateOf(video.avg_frame_rate);
  const real = rateOf(video.r_frame_rate);
  const chosen = avg ?? real;
  const fps = chosen?.value ?? 30;
  const fpsText = chosen?.text ?? '30/1';
  const duration = Number(info.format?.duration ?? video.duration ?? 0);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new XuemintError('INVALID_ARGS', `${file} reports no duration.`, { file });
  }
  const declaredFrames = video.nb_frames === undefined ? Number.NaN : Number(video.nb_frames);
  const frames = Number.isFinite(declaredFrames) && declaredFrames > 0 ? declaredFrames : Math.round(duration * fps);
  const vfr = avg !== null && real !== null && Math.abs(avg.value - real.value) > 0.01 * Math.max(avg.value, real.value);
  const transfer = (video.color_transfer ?? '').toLowerCase();
  const primaries = (video.color_primaries ?? '').toLowerCase();
  const hdr = transfer === 'smpte2084' || transfer === 'arib-std-b67' || primaries === 'bt2020';
  const notes: string[] = [];
  if (vfr) notes.push('variable frame rate: frame times drift, so measure and rebuild a constant-rate copy');
  if (hdr) notes.push('HDR: the render is SDR; tone-map a working copy before matching colours');
  if (duration > SECTION_SECONDS) notes.push(`longer than ${SECTION_SECONDS} s: analyse and check it in sections of at most ${SECTION_SECONDS} s, split at cuts`);
  if (!audio) notes.push('no sound: the rebuild has no audio track');
  return {
    file,
    width: video.width ?? 0,
    height: video.height ?? 0,
    fps: round(fps, 3),
    fpsText,
    duration: round(duration, 3),
    frames,
    pictureDuration: round(frames / fps, 3),
    audio,
    codec: video.codec_name ?? null,
    vfr,
    hdr,
    notes,
  };
}

function scaledHeight(width: number, height: number, targetWidth: number): number {
  const raw = Math.round((height * targetWidth) / Math.max(1, width));
  return Math.max(2, raw - (raw % 2));
}

async function extractRgbFrames(
  ffmpeg: string,
  file: string,
  options: { fps: number; width: number; height: number; start?: number; end?: number },
): Promise<{ frames: Uint8Array[]; width: number; height: number }> {
  const args: string[] = ['-v', 'error'];
  if (options.start !== undefined && options.start > 0) args.push('-ss', String(options.start));
  if (options.end !== undefined && options.end > (options.start ?? 0)) {
    args.push('-t', String(options.end - (options.start ?? 0)));
  }
  args.push(
    '-i',
    file,
    '-vf',
    `fps=${options.fps},scale=${options.width}:${options.height}:flags=area,format=rgb24`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    '-',
  );
  const result = await runBin(ffmpeg, args);
  if (result.code !== 0) {
    throw new XuemintError('RENDER_FAILED', `Could not decode frames from "${file}": ${result.stderr.trim() || 'ffmpeg failed'}`, {
      file,
    });
  }
  const frameSize = options.width * options.height * 3;
  const count = Math.floor(result.stdout.length / frameSize);
  const frames: Uint8Array[] = [];
  for (let i = 0; i < count; i += 1) frames.push(result.stdout.subarray(i * frameSize, (i + 1) * frameSize));
  return { frames, width: options.width, height: options.height };
}

/**
 * The look of a stretch of film as numbers: mean luma and contrast (0–255), mean saturation
 * (0–1, HSV), the share of black-and-white frames (under 2% of mid-tone pixels carry colour)
 * and warmth (mean R − B, negative is cool). Sampled at `fps`, 160 px wide; `roi` measures one
 * region of the frame in fractions (0..1).
 */
export async function measureLook(file: string, options: { fps?: number; roi?: Roi; width?: number } = {}): Promise<LookStats> {
  const fps = Math.max(0.1, Math.min(30, options.fps ?? 2));
  const width = Math.max(16, Math.min(640, Math.round(options.width ?? 160)));
  const probe = await probeVideo(file);
  const height = scaledHeight(width, probe.height, width);
  const { ffmpeg } = await resolveFfmpeg();
  const { frames } = await extractRgbFrames(ffmpeg, file, { fps, width, height });
  const roi = options.roi;
  const x0 = roi === undefined ? 0 : Math.max(0, Math.min(width - 1, Math.floor(roi.x * width)));
  const y0 = roi === undefined ? 0 : Math.max(0, Math.min(height - 1, Math.floor(roi.y * height)));
  const x1 = roi === undefined ? width : Math.max(x0 + 1, Math.min(width, Math.floor((roi.x + roi.w) * width)));
  const y1 = roi === undefined ? height : Math.max(y0 + 1, Math.min(height, Math.floor((roi.y + roi.h) * height)));
  const per = frames.map((frame) => {
    let luma = 0;
    let luma2 = 0;
    let saturation = 0;
    let warmth = 0;
    let mid = 0;
    let tinted = 0;
    let count = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const index = (y * width + x) * 3;
        const r = frame[index]!;
        const g = frame[index + 1]!;
        const b = frame[index + 2]!;
        const yv = 0.299 * r + 0.587 * g + 0.114 * b;
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        luma += yv;
        luma2 += yv * yv;
        saturation += mx === 0 ? 0 : (mx - mn) / mx;
        warmth += r - b;
        if (yv > 40 && yv < 220) {
          mid += 1;
          if (mx - mn > 25) tinted += 1;
        }
        count += 1;
      }
    }
    const n = Math.max(1, count);
    const mean = luma / n;
    return {
      luma: mean,
      contrast: Math.sqrt(Math.max(0, luma2 / n - mean * mean)),
      saturation: saturation / n,
      warmth: warmth / n,
      bw: tinted < 0.02 * Math.max(1, mid),
    };
  });
  const avg = (key: 'luma' | 'contrast' | 'saturation' | 'warmth'): number =>
    per.length === 0 ? 0 : per.reduce((total, entry) => total + entry[key], 0) / per.length;
  return {
    frames: per.length,
    luma: round(avg('luma'), 1),
    contrast: round(avg('contrast'), 1),
    saturation: round(avg('saturation'), 3),
    bwShare: round(per.filter((entry) => entry.bw).length / Math.max(1, per.length), 2),
    warmth: round(avg('warmth'), 1),
  };
}

/** Candidate over reference: ratios near 1 and differences near 0 mean the same look. */
export function compareLook(reference: LookStats, candidate: LookStats): LookComparison {
  const ratio = (key: 'luma' | 'contrast' | 'saturation'): number => {
    const base = Math.max(LOOK_FLOOR[key], reference[key]);
    const top = Math.max(LOOK_FLOOR[key], candidate[key]);
    return round(top / base, 2);
  };
  return {
    lumaRatio: ratio('luma'),
    contrastRatio: ratio('contrast'),
    saturationRatio: ratio('saturation'),
    bwShareDiff: round(candidate.bwShare - reference.bwShare, 2),
    warmthDiff: round(candidate.warmth - reference.warmth, 1),
  };
}

/** The same look within tolerance: luma ±15%, contrast ±25%, saturation ±25%, warmth ±12. */
export function sameLook(comparison: LookComparison): boolean {
  return (
    Math.abs(comparison.lumaRatio - 1) <= 0.15 &&
    Math.abs(comparison.contrastRatio - 1) <= 0.25 &&
    Math.abs(comparison.saturationRatio - 1) <= 0.25 &&
    Math.abs(comparison.warmthDiff) <= 12
  );
}

function toHex(r: number, g: number, b: number): string {
  const part = (value: number): string => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

/**
 * Dominant colours of a video as hex values with their share of the sampled pixels. Pixels are
 * quantised into 4-bit-per-channel bins, the busiest bins are averaged and returned largest first.
 */
export async function samplePalette(file: string, options: { fps?: number; colors?: number; width?: number } = {}): Promise<PaletteColor[]> {
  const fps = Math.max(0.1, Math.min(10, options.fps ?? 1));
  const colors = Math.max(1, Math.min(16, Math.round(options.colors ?? 6)));
  const width = Math.max(16, Math.min(320, Math.round(options.width ?? 96)));
  const probe = await probeVideo(file);
  const height = scaledHeight(width, probe.height, width);
  const { ffmpeg } = await resolveFfmpeg();
  const { frames } = await extractRgbFrames(ffmpeg, file, { fps, width, height });
  const bins = new Map<number, { count: number; r: number; g: number; b: number }>();
  let total = 0;
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i += 3) {
      const r = frame[i]!;
      const g = frame[i + 1]!;
      const b = frame[i + 2]!;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bin = bins.get(key);
      if (bin === undefined) bins.set(key, { count: 1, r, g, b });
      else {
        bin.count += 1;
        bin.r += r;
        bin.g += g;
        bin.b += b;
      }
      total += 1;
    }
  }
  if (total === 0) return [];
  return [...bins.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, colors)
    .map((bin) => ({ hex: toHex(bin.r / bin.count, bin.g / bin.count, bin.b / bin.count), share: round(bin.count / total, 3) }));
}

function shotsFromCuts(cuts: readonly CutPoint[], duration: number): ReverseShot[] {
  const boundaries = [0, ...cuts.map((cut) => cut.t).filter((t) => t > 0.05 && t < duration - 0.05), duration];
  const shots: ReverseShot[] = [];
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const start = boundaries[i]!;
    const end = boundaries[i + 1]!;
    shots.push({ index: i + 1, start: round(start, 3), end: round(end, 3), duration: round(end - start, 3) });
  }
  return shots;
}

async function audioReport(file: string): Promise<ReverseAudioReport> {
  const beats = await detectBeats({ file });
  return { present: true, bpm: beats.bpm, beats: beats.beats, onsets: beats.onsets };
}

/**
 * Analyse a reference video into a rebuild plan: probe, cuts, shots, look statistics, palette,
 * audio beats and the project settings a rebuild should start from.
 */
export async function reversePlan(
  file: string,
  options: { fps?: number; threshold?: number; paletteColors?: number } = {},
): Promise<ReversePlan> {
  const probe = await probeVideo(file);
  const [cutsReport, look, palette] = await Promise.all([
    detectCuts({ file, fps: options.fps ?? 15, threshold: options.threshold ?? 22 }),
    measureLook(file),
    samplePalette(file, { colors: options.paletteColors ?? 6 }),
  ]);
  const audio = probe.audio ? await audioReport(file) : null;
  const shots = shotsFromCuts(cutsReport.cuts, probe.duration);
  const notes = [...probe.notes];
  notes.push(`${shots.length} shot${shots.length === 1 ? '' : 's'} across ${probe.duration}s (${cutsReport.cuts.length} cut${cutsReport.cuts.length === 1 ? '' : 's'})`);
  if (audio !== null && audio.bpm !== null) notes.push(`audio tempo ${audio.bpm} BPM`);
  return {
    video: file,
    probe,
    cuts: cutsReport.cuts,
    shots,
    look,
    palette,
    audio,
    newProject: { width: probe.width, height: probe.height, fps: probe.fps, duration: probe.pictureDuration },
    notes,
  };
}

/** Render a rebuild plan as the markdown of a REVERSE.md file. */
export function renderReverseMarkdown(plan: ReversePlan): string {
  const lines: string[] = [];
  lines.push('# Reverse plan', '');
  lines.push(`Reference: \`${plan.video}\``, '');
  lines.push('## Canvas', '');
  lines.push(`- Size: ${plan.probe.width}x${plan.probe.height}`);
  lines.push(`- Frame rate: ${plan.probe.fps} fps (${plan.probe.fpsText})`);
  lines.push(`- Duration: ${plan.probe.duration}s (${plan.probe.frames} frames, picture ${plan.probe.pictureDuration}s)`);
  lines.push(`- Audio: ${plan.probe.audio ? 'yes' : 'no'}${plan.probe.codec === null ? '' : ` · codec ${plan.probe.codec}`}`);
  lines.push(`- Start with: \`xuemint new <dir> --size ${plan.probe.width}x${plan.probe.height} --fps ${plan.probe.fps}\``, '');
  lines.push('## Shots', '');
  lines.push('| Shot | Start | End | Length |', '| --- | --- | --- | --- |');
  for (const shot of plan.shots) {
    lines.push(`| ${shot.index} | ${shot.start}s | ${shot.end}s | ${shot.duration}s |`);
  }
  lines.push('', '## Look', '');
  lines.push(`- Luma ${plan.look.luma}, contrast ${plan.look.contrast}, saturation ${plan.look.saturation}`);
  lines.push(`- Black-and-white share ${plan.look.bwShare}, warmth ${plan.look.warmth}`);
  lines.push(`- Palette: ${plan.palette.map((color) => `${color.hex} (${Math.round(color.share * 100)}%)`).join(', ') || 'none'}`, '');
  if (plan.audio !== null) {
    lines.push('## Sound', '');
    lines.push(`- Tempo: ${plan.audio.bpm === null ? 'no steady pulse' : `${plan.audio.bpm} BPM`}`);
    lines.push(`- Beats: ${plan.audio.beats.length}, onsets: ${plan.audio.onsets.length}`, '');
  }
  if (plan.notes.length > 0) {
    lines.push('## Notes', '');
    for (const note of plan.notes) lines.push(`- ${note}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

function styleSuggestions(probe: VideoProbeReport, pacing: StylePacing, look: LookStats, audio: (ReverseAudioReport & { beatsOnCuts: number }) | null): { registry: string[]; notes: string[] } {
  const registry: string[] = [];
  const notes: string[] = [];
  if (look.bwShare >= 0.6) registry.push('filter-noir');
  else if (look.warmth >= 8) registry.push('filter-golden');
  else if (look.warmth <= -8) registry.push('filter-night');
  else if (look.saturation >= 0.42) registry.push('filter-pop');
  if (look.contrast >= 55) registry.push('filter-cinema');
  if (look.luma <= 70) registry.push('vignette-overlay');
  if (pacing.averageShot <= 1.2) notes.push(`fast cutting: average shot ${pacing.averageShot}s — place cuts on the beat`);
  else if (pacing.averageShot >= 4) notes.push(`slow pacing: average shot ${pacing.averageShot}s — hold shots and let titles breathe`);
  if (audio !== null && audio.bpm !== null) {
    notes.push(`music at ${audio.bpm} BPM; ${audio.beatsOnCuts} of ${pacing.cuts.length} cuts land on a beat`);
  }
  if (probe.width < probe.height) notes.push('vertical canvas: use vertical presets and caption styles');
  if (probe.audio) notes.push('import the reference audio or the person\'s own track and mark beats with xuemint beats --store');
  return { registry: [...new Set(registry)], notes };
}

/** Render a style sheet as the markdown of a STYLE.md file. */
export function renderStyleMarkdown(sheet: Omit<StyleSheet, 'markdown'>): string {
  const lines: string[] = [];
  lines.push('# Style sheet', '');
  lines.push(`Reference: \`${sheet.video}\``, '');
  lines.push('## Canvas', '');
  lines.push(`- Size: ${sheet.probe.width}x${sheet.probe.height} at ${sheet.probe.fps} fps`);
  lines.push(`- Duration: ${sheet.probe.duration}s · audio: ${sheet.probe.audio ? 'yes' : 'no'}`, '');
  lines.push('## Pacing', '');
  lines.push(`- Shots: ${sheet.pacing.shots} · average ${sheet.pacing.averageShot}s · shortest ${sheet.pacing.shortest}s · longest ${sheet.pacing.longest}s`);
  lines.push(`- Cuts per minute: ${sheet.pacing.cutsPerMinute}`);
  lines.push(`- Cut times: ${sheet.pacing.cuts.length === 0 ? 'none' : sheet.pacing.cuts.map((t) => `${t}s`).join(', ')}`, '');
  lines.push('## Look', '');
  lines.push(`- Luma ${sheet.look.luma}, contrast ${sheet.look.contrast}, saturation ${sheet.look.saturation}`);
  lines.push(`- Black-and-white share ${sheet.look.bwShare}, warmth ${sheet.look.warmth}`);
  lines.push(`- Palette: ${sheet.palette.map((color) => `${color.hex} (${Math.round(color.share * 100)}%)`).join(', ') || 'none'}`, '');
  if (sheet.audio !== null) {
    lines.push('## Sound', '');
    lines.push(`- Tempo: ${sheet.audio.bpm === null ? 'no steady pulse' : `${sheet.audio.bpm} BPM`}`);
    lines.push(`- Beats: ${sheet.audio.beats.length} · cuts on beats: ${sheet.audio.beatsOnCuts}`, '');
  }
  lines.push('## Suggested registry entries', '');
  if (sheet.suggestions.registry.length === 0) lines.push('- none');
  for (const id of sheet.suggestions.registry) lines.push(`- \`${id}\` — \`xuemint registry install <dir> ${id}\``);
  lines.push('');
  if (sheet.suggestions.notes.length > 0) {
    lines.push('## Notes', '');
    for (const note of sheet.suggestions.notes) lines.push(`- ${note}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Sample the style of a reference video: pacing from its cuts, look statistics, palette, audio
 * tempo and beat alignment, plus suggested registry entries and notes for a new episode.
 */
export async function styleSample(
  file: string,
  options: { fps?: number; threshold?: number; paletteColors?: number } = {},
): Promise<StyleSheet> {
  const probe = await probeVideo(file);
  const [cutsReport, look, palette] = await Promise.all([
    detectCuts({ file, fps: options.fps ?? 15, threshold: options.threshold ?? 22 }),
    measureLook(file),
    samplePalette(file, { colors: options.paletteColors ?? 6 }),
  ]);
  const shots = shotsFromCuts(cutsReport.cuts, probe.duration);
  const lengths = shots.map((shot) => shot.duration);
  const pacing: StylePacing = {
    shots: shots.length,
    averageShot: round(lengths.length === 0 ? probe.duration : lengths.reduce((total, value) => total + value, 0) / lengths.length, 2),
    shortest: round(Math.min(...lengths, probe.duration), 2),
    longest: round(Math.max(...lengths, 0), 2),
    cutsPerMinute: round((cutsReport.cuts.length / Math.max(0.001, probe.duration)) * 60, 1),
    cuts: cutsReport.cuts.map((cut) => cut.t),
  };
  let audio: (ReverseAudioReport & { beatsOnCuts: number }) | null = null;
  if (probe.audio) {
    const report = await audioReport(file);
    const beatsOnCuts = cutsReport.cuts.filter((cut) => report.beats.some((beat) => Math.abs(beat - cut.t) <= 0.08)).length;
    audio = { ...report, beatsOnCuts };
  }
  const suggestions = styleSuggestions(probe, pacing, look, audio);
  const base: Omit<StyleSheet, 'markdown'> = { video: file, probe, pacing, look, palette, audio, suggestions };
  return { ...base, markdown: renderStyleMarkdown(base) };
}
