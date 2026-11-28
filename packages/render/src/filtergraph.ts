import { isAbsolute, join } from 'node:path';
import { MintditError, type Asset, type Clip, type Project } from '@mintdit/schema';
import { captionsToAss } from './ass.js';
import { sameAspect } from './presets.js';
import { filmLength } from './timeline-duration.js';

export type CompiledRender = {
  inputs: string[];
  filterComplex: string;
  maps: string[];
  ass: string | null;
  duration: number;
  width: number;
  height: number;
  fps: number;
};

export type CompileOptions = {
  projectDir: string;
  width?: number;
  height?: number;
  fps?: number;
  /* Integrated loudness target in LUFS; omitted keeps the mix as it was. */
  loudness?: number;
};

/**
 * The only place a path becomes a filter argument: ffmpeg's filter parser treats `\` and `:`
 * as syntax, so a Windows path has to be written out again. Plain `-i` arguments never use it.
 */
export function ffPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/:/g, '\\:');
}

/* ffmpeg is happy with an integer where an integer will do, and the graph reads better for it. */
function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

function onDisk(path: string): string {
  return path.replace(/\\/g, '/');
}

/**
 * ffmpeg's atempo only accepts 0.5–2 per filter, so anything outside that is a chain of factors
 * that multiply back to the requested speed. Speed 1 needs no filter at all.
 */
export function atempoChain(speed: number): string {
  const parts: string[] = [];
  let remaining = speed;
  while (remaining > 2) {
    parts.push('atempo=2');
    remaining /= 2;
  }
  while (remaining < 0.5) {
    parts.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) > 1e-9) parts.push(`atempo=${num(remaining)}`);
  return parts.join(',');
}

/**
 * Turn a project into the one ffmpeg invocation that renders it. Pure on purpose: no file is
 * read and nothing is spawned, so the graph can be asserted in tests and shown to an agent.
 *
 * The shapes below were verified against real ffmpeg before they were written down:
 * `color` first as the canvas, one `overlay` per visual clip windowed with `between`, and
 * `apad`/`atrim` after the audio mix because a lone audio clip would otherwise end the film.
 */
export function compile(project: Project, opts: CompileOptions): CompiledRender {
  const fps = opts.fps ?? project.fps;
  const { duration } = filmLength(project, fps);
  const outWidth = opts.width ?? project.width;
  const outHeight = opts.height ?? project.height;
  /* A matching aspect draws natively at the preset size; anything else renders at project size
     and takes one final scale/pad, so overlays keep their project geometry. */
  const native = sameAspect(project.width, project.height, outWidth, outHeight);
  const width = native ? outWidth : project.width;
  const height = native ? outHeight : project.height;
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));

  const inputs: string[] = [
    '-f',
    'lavfi',
    '-i',
    `color=c=0x${project.background.slice(1)}:s=${width}x${height}:r=${num(fps)}:d=${num(duration)}`,
  ];
  const inputIndex = new Map<string, number>();
  let nextInput = 1;

  function ensureInput(assetId: string): number {
    const known = inputIndex.get(assetId);
    if (known !== undefined) return known;
    const asset = assets.get(assetId);
    if (!asset) {
      throw new MintditError('ASSET_NOT_FOUND', `A clip points at asset ${assetId}, which this project does not have.`, {
        assetId,
      });
    }
    const path = onDisk(isAbsolute(asset.path) ? asset.path : join(opts.projectDir, asset.path));
    inputIndex.set(assetId, nextInput);
    nextInput += 1;
    if (asset.kind === 'image') inputs.push('-loop', '1', '-i', path);
    else inputs.push('-i', path);
    return inputIndex.get(assetId)!;
  }

  const visual: Clip[] = [];
  const audio: Clip[] = [];
  let hasCaptions = false;
  for (const track of project.tracks) {
    /* A hidden track draws nothing and makes no sound; its clips never reach the graph. */
    if (track.hidden) continue;
    for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
      if (clip.text) {
        hasCaptions = true;
        continue;
      }
      if (!clip.assetId) continue;
      const asset: Asset | undefined = assets.get(clip.assetId);
      if (asset?.kind === 'audio' || (!asset && track.kind === 'audio')) {
        if (!track.muted) audio.push(clip);
        continue;
      }
      visual.push(clip);
      /* A video file can carry sound; the probe recorded whether it does, and the track can mute it. */
      if (asset?.hasAudio === true && !track.muted && clip.volume > 0) audio.push(clip);
    }
  }

  const segments: string[] = [];
  let base = '[0:v]';
  visual.forEach((clip, index) => {
    const input = ensureInput(clip.assetId!);
    /* Even and at least two pixels: libx264 needs a even canvas, and a zero-sized box has no meaning. */
    const boxW = Math.max(2, Math.trunc((width * clip.scale) / 2) * 2);
    const boxH = Math.max(2, Math.trunc((height * clip.scale) / 2) * 2);
    const radians = (clip.rotation * Math.PI) / 180;
    const span = clip.duration * clip.speed;
    const chain = [
      'format=rgba',
      `scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease`,
      `pad=${boxW}:${boxH}:(ow-iw)/2:(oh-ih)/2`,
      'setsar=1',
      /* `c=none` keeps the corners a rotation uncovers transparent instead of black. */
      clip.rotation !== 0
        ? `rotate=${num(radians)}:ow=rotw(${num(radians)}):oh=roth(${num(radians)}):c=none`
        : null,
      `trim=start=${num(clip.in)}:duration=${num(span)}`,
      clip.speed === 1
        ? `setpts=PTS-STARTPTS+${num(clip.start)}/TB`
        : `setpts=(PTS-STARTPTS)/${num(clip.speed)}+${num(clip.start)}/TB`,
      clip.opacity !== 1 ? `colorchannelmixer=aa=${num(clip.opacity)}` : null,
      clip.fadeIn > 0 ? `fade=t=in:st=${num(clip.start)}:d=${num(clip.fadeIn)}:alpha=1` : null,
      clip.fadeOut > 0
        ? `fade=t=out:st=${num(clip.start + clip.duration - clip.fadeOut)}:d=${num(clip.fadeOut)}:alpha=1`
        : null,
    ]
      .filter((part): part is string => part !== null)
      .join(',');
    segments.push(`[${input}:v]${chain}[ov${index}]`);
    const end = Math.min(clip.start + clip.duration, duration);
    segments.push(
      `${base}[ov${index}]overlay=x=main_w*${num(clip.x)}-overlay_w/2:y=main_h*${num(clip.y)}-overlay_h/2:enable='between(t,${num(clip.start)},${num(end)})':eof_action=pass[b${index}]`,
    );
    base = `[b${index}]`;
  });

  /* Captions are a separate document: libass shapes Arabic and treats a bare % as text. */
  const assPath = join(opts.projectDir, '.mintdit', 'captions.ass');
  let video = base;
  if (hasCaptions) {
    segments.push(`${base}subtitles='${ffPath(onDisk(assPath))}'[vsub]`);
    video = '[vsub]';
  }
  if (native) {
    segments.push(`${video}null[vout]`);
  } else {
    segments.push(
      `${video}scale=${outWidth}:${outHeight}:force_original_aspect_ratio=decrease,pad=${outWidth}:${outHeight}:(ow-iw)/2:(oh-ih)/2:color=0x${project.background.slice(1)}[vout]`,
    );
  }

  audio.forEach((clip, index) => {
    const input = ensureInput(clip.assetId!);
    const delay = Math.round(clip.start * 1000);
    const span = clip.duration * clip.speed;
    const tempo = atempoChain(clip.speed);
    const chain = [
      `atrim=start=${num(clip.in)}:end=${num(clip.in + span)}`,
      'asetpts=PTS-STARTPTS',
      tempo === '' ? null : tempo,
      `volume=${num(clip.volume)}`,
      `adelay=${delay}|${delay}`,
    ]
      .filter((part): part is string => part !== null)
      .join(',');
    segments.push(`[${input}:a]${chain}[a${index}]`);
  });
  if (audio.length === 1) {
    segments.push(`[a0]apad=whole_dur=${num(duration)},atrim=end=${num(duration)}[aout]`);
  } else if (audio.length > 1) {
    const labels = audio.map((_, index) => `[a${index}]`).join('');
    segments.push(`${labels}amix=inputs=${audio.length}:normalize=0:duration=longest[amix]`);
    segments.push(`[amix]apad=whole_dur=${num(duration)},atrim=end=${num(duration)}[aout]`);
  }
  const normalise = opts.loudness !== undefined && audio.length > 0;
  if (normalise) segments.push(`[aout]loudnorm=I=${num(opts.loudness!)}:TP=-1.5:LRA=11[aloud]`);

  const audioLabel = normalise ? '[aloud]' : '[aout]';
  return {
    inputs,
    filterComplex: segments.join(';'),
    maps: audio.length > 0 ? ['-map', '[vout]', '-map', audioLabel] : ['-map', '[vout]'],
    ass: hasCaptions ? captionsToAss(project, { width, height }) : null,
    duration,
    width: outWidth,
    height: outHeight,
    fps,
  };
}
