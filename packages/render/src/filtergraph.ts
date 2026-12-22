import { isAbsolute, join } from 'node:path';
import { isNeutralGrade, XuemintError, resolveGrade, type Asset, type Clip, type Project, type TransitionKind } from '@xuemint/schema';

/** Schema blend names mapped to ffmpeg's blend filter modes. */
const BLEND_MODE: Record<Exclude<Clip['blend'], 'normal'>, string> = {
  screen: 'screen',
  add: 'addition',
  lighten: 'lighten',
  multiply: 'multiply',
  darken: 'darken',
  difference: 'difference',
};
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
  /* Stills map one video frame, so an audio chain would leave unconnected filter outputs. */
  includeAudio?: boolean;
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

type Cut = { previous: Clip | null; next: Clip | null };
type ActiveTransition = { kind: TransitionKind; duration: number };
type VisualClip = { clip: Clip; trackId: string };

/** Every touching picture pair is a cut, whether or not either side carries a transition. */
function cutMap(project: Project): Map<string, Cut> {
  const cuts = new Map<string, Cut>();
  for (const track of project.tracks) {
    const ordered = track.clips
      .filter((clip) => clip.text === null && clip.assetId !== null)
      .sort((a, b) => a.start - b.start);
    for (const [index, clip] of ordered.entries()) {
      const cut = cuts.get(clip.id) ?? { previous: null, next: null };
      cuts.set(clip.id, cut);
      const previous = ordered[index - 1];
      if (previous && Math.abs(previous.start + previous.duration - clip.start) <= 0.001) {
        cut.previous = previous;
        const before = cuts.get(previous.id) ?? { previous: null, next: null };
        before.next = clip;
        cuts.set(previous.id, before);
      }
    }
  }
  return cuts;
}

function incomingTransition(clip: Clip, cut: Cut | undefined): ActiveTransition | null {
  if (!clip.transition || !cut?.previous) return null;
  const duration = Math.min(clip.transition.duration, clip.duration, cut.previous.duration);
  return duration >= 0.1 ? { kind: clip.transition.kind, duration } : null;
}

function outgoingTransition(clip: Clip, cut: Cut | undefined): ActiveTransition | null {
  const next = cut?.next;
  if (!next?.transition) return null;
  const duration = Math.min(next.transition.duration, clip.duration, next.duration);
  return duration >= 0.1 ? { kind: next.transition.kind, duration } : null;
}

/**
 * How far the picture travels while it plays, as ffmpeg expressions in film time. A held last
 * frame (a dissolve tail) keeps its end pose because the progress is clamped to the clip.
 */
function motionProgress(clip: Clip): string {
  /* At the sped-up rate the clip lasts duration*speed on the timeline. */
  const span = Math.max(clip.duration * clip.speed, 0.01);
  return `min(max((t-${num(clip.start)})/${num(span)},0),1)`;
}

/** The zoom a motion carries: 1 is the clip's own scale, and the travel rides on top of it. */
function motionZoom(clip: Clip): string | null {
  if (clip.motion !== 'zoom-in' && clip.motion !== 'zoom-out') return null;
  const travel = num(0.1 * clip.motionStrength);
  const progress = motionProgress(clip);
  return clip.motion === 'zoom-in' ? `${travel}*${progress}` : `${travel}*(1-${progress})`;
}

/** The drift a motion adds to the clip's centre, in fractions of the canvas. */
function motionOffset(clip: Clip): { x: string; y: string } {
  const progress = motionProgress(clip);
  const travel = num(0.06 * clip.motionStrength);
  switch (clip.motion) {
    case 'pan-left':
      return { x: `-${travel}*${progress}`, y: '0' };
    case 'pan-right':
      return { x: `${travel}*${progress}`, y: '0' };
    case 'pan-up':
      return { x: '0', y: `-${travel}*${progress}` };
    case 'pan-down':
      return { x: '0', y: `${travel}*${progress}` };
    case 'shake': {
      const amp = num(0.008 * clip.motionStrength);
      return {
        x: `${amp}*(sin(t*7.3)+0.6*sin(t*13.7))`,
        y: `${amp}*(cos(t*8.1)+0.6*sin(t*11.3))`,
      };
    }
    default:
      return { x: '0', y: '0' };
  }
}

/**
 * The same grade the monitor draws, expressed as ffmpeg's colour operators.
 * `eq` is absent from the LGPL build we ship, so brightness and contrast are one
 * per-channel lut and saturation is `hue`, which every build carries.
 */
function gradeChain(clip: Clip): string | null {
  const grade = resolveGrade(clip);
  if (isNeutralGrade(grade)) return null;
  const parts: string[] = [];
  if (grade.brightness !== 0 || grade.contrast !== 0) {
    const contrast = num(1 + grade.contrast);
    const lift = num(grade.brightness * 255);
    const channel = `clip((val-128)*${contrast}+128+${lift},0,255)`;
    parts.push(`lutrgb=r='${channel}':g='${channel}':b='${channel}'`);
  }
  if (grade.saturation !== 0) parts.push(`hue=s=${num(1 + grade.saturation)}`);
  if (grade.temperature !== 0) {
    parts.push(`colorbalance=rm=${num(grade.temperature * 0.15)}:bm=${num(-grade.temperature * 0.15)}`);
  }
  return parts.join(',');
}

function cropChain(clip: Clip): string | null {
  const { left, top, right, bottom } = clip.crop;
  if (left === 0 && top === 0 && right === 0 && bottom === 0) return null;
  return `crop=w=iw*${num(1 - left - right)}:h=ih*${num(1 - top - bottom)}:x=iw*${num(left)}:y=ih*${num(top)}`;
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
      throw new XuemintError('ASSET_NOT_FOUND', `A clip points at asset ${assetId}, which this project does not have.`, {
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

  const cuts = cutMap(project);
  const visual: VisualClip[] = [];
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
      visual.push({ clip, trackId: track.id });
      /* A video file can carry sound; the probe recorded whether it does, and the track can mute it. */
      if (asset?.hasAudio === true && !track.muted && clip.volume > 0) audio.push(clip);
    }
  }

  const segments: string[] = [];
  let base = '[0:v]';
  visual.forEach((item, index) => {
    const { clip } = item;
    const cut = cuts.get(clip.id);
    const incoming = incomingTransition(clip, cut);
    const outgoing = outgoingTransition(clip, cut);
    /* A dissolve or slide holds the outgoing last frame under the incoming one. */
    const freeze = outgoing !== null && outgoing.kind !== 'fade' && outgoing.kind !== 'flash' ? outgoing.duration : 0;
    const input = ensureInput(clip.assetId!);
    /* Even and at least two pixels: libx264 needs a even canvas, and a zero-sized box has no meaning. */
    const boxW = Math.max(2, Math.trunc((width * clip.scale) / 2) * 2);
    const boxH = Math.max(2, Math.trunc((height * clip.scale) / 2) * 2);
    const radians = (clip.rotation * Math.PI) / 180;
    const span = clip.duration * clip.speed;
    const zoom = motionZoom(clip);
    /* Fit the picture into the clip's box, then crop the box and fit the kept picture again.
       The stage draws the same two fits, so a crop zooms exactly as much as the export does. */
    const fit = [
      `scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease`,
      `pad=${boxW}:${boxH}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
      'setsar=1',
    ];
    const crop = cropChain(clip);
    /* A blend layer is mixed with the whole canvas by ffmpeg's `blend`, which needs both
       inputs at canvas size and on the same clock. The layer is padded before/after its window
       with the mode's neutral colour (black for screen/add/lighten/difference, white for
       multiply/darken), so blending it across the film leaves every other frame untouched.
       Speed, grade and crop apply; positioning, fades and transitions do not. */
    if (clip.blend !== 'normal') {
      const identity = clip.blend === 'multiply' || clip.blend === 'darken' ? 'white' : 'black';
      const fullW = Math.max(2, Math.trunc(width / 2) * 2);
      const fullH = Math.max(2, Math.trunc(height / 2) * 2);
      /* A blend layer covers the whole canvas like a light leak or fire footage, so it is scaled to
         fill and centre-cropped rather than letterboxed onto black. */
      const blendFit = [
        `scale=${fullW}:${fullH}:force_original_aspect_ratio=increase`,
        `crop=${fullW}:${fullH}`,
        'setsar=1',
      ];
      const tail = Math.max(0, duration - (clip.start + clip.duration));
      const blendChain = [
        'format=rgba',
        clip.flipH ? 'hflip' : null,
        clip.flipV ? 'vflip' : null,
        ...blendFit,
        crop,
        ...(crop === null ? [] : blendFit),
        clip.rotation !== 0
          ? `rotate=${num(radians)}:ow=rotw(${num(radians)}):oh=roth(${num(radians)}):c=${identity}`
          : null,
        `trim=start=${num(clip.in)}:duration=${num(span)}`,
        clip.speed === 1 ? 'setpts=PTS-STARTPTS' : `setpts=(PTS-STARTPTS)/${num(clip.speed)}`,
        `fps=${num(fps)}`,
        clip.start > 0 ? `tpad=start_duration=${num(clip.start)}:start_mode=add:color=${identity}` : null,
        tail > 0 ? `tpad=stop_duration=${num(tail)}:stop_mode=add:color=${identity}` : null,
        'format=gbrp',
        gradeChain(clip),
      ]
        .filter((part): part is string => part !== null)
        .join(',');
      segments.push(`[${input}:v]${blendChain}[ov${index}]`);
      segments.push(`${base}format=gbrp[bg${index}]`);
      segments.push(
        `[bg${index}][ov${index}]blend=all_mode=${BLEND_MODE[clip.blend]}:all_opacity=${num(clip.opacity)}[bl${index}]`,
      );
      segments.push(`[bl${index}]format=yuv420p[b${index}]`);
      base = `[b${index}]`;
      return;
    }
    const chain = [
      'format=rgba',
      clip.flipH ? 'hflip' : null,
      clip.flipV ? 'vflip' : null,
      ...fit,
      crop,
      ...(crop === null ? [] : fit),
      /* `c=none` keeps the corners a rotation uncovers transparent instead of black. */
      clip.rotation !== 0
        ? `rotate=${num(radians)}:ow=rotw(${num(radians)}):oh=roth(${num(radians)}):c=none`
        : null,
      `trim=start=${num(clip.in)}:duration=${num(span)}`,
      freeze > 0 ? `tpad=stop_mode=clone:stop_duration=${num(freeze)}` : null,
      clip.speed === 1
        ? `setpts=PTS-STARTPTS+${num(clip.start)}/TB`
        : `setpts=(PTS-STARTPTS)/${num(clip.speed)}+${num(clip.start)}/TB`,
      zoom !== null
        ? `scale=eval=frame:w='floor(iw*(1+${zoom}))':h='floor(ih*(1+${zoom}))'`
        : null,
      gradeChain(clip),
      clip.opacity !== 1 ? `colorchannelmixer=aa=${num(clip.opacity)}` : null,
      clip.fadeIn > 0 ? `fade=t=in:st=${num(clip.start)}:d=${num(clip.fadeIn)}:alpha=1` : null,
      clip.fadeOut > 0
        ? `fade=t=out:st=${num(clip.start + clip.duration - clip.fadeOut)}:d=${num(clip.fadeOut)}:alpha=1`
        : null,
      incoming !== null && incoming.kind !== 'slide'
        ? `fade=t=in:st=${num(clip.start)}:d=${num(incoming.duration)}:alpha=1${incoming.kind === 'flash' ? ':color=white' : ''}`
        : null,
    ]
      .filter((part): part is string => part !== null)
      .join(',');
    segments.push(`[${input}:v]${chain}[ov${index}]`);
    const end = Math.min(clip.start + clip.duration + freeze, duration);
    const offset = motionOffset(clip);
    let xExpr = `main_w*${num(clip.x)}-overlay_w/2`;
    let yExpr = `main_h*${num(clip.y)}-overlay_h/2`;
    if (offset.x !== '0') xExpr += `+${offset.x}`;
    if (offset.y !== '0') yExpr += `+${offset.y}`;
    const slide =
      incoming?.kind === 'slide'
        ? `+(1-(t-${num(clip.start)})/${num(incoming.duration)})*main_w`
        : '';
    xExpr += slide;
    segments.push(
      `${base}[ov${index}]overlay=x='${xExpr}':y='${yExpr}':enable='between(t,${num(clip.start)},${num(end)})':eof_action=pass[b${index}]`,
    );
    base = `[b${index}]`;
  });

  /* Captions are a separate document: libass shapes Arabic and treats a bare % as text. */
  const assPath = join(opts.projectDir, '.xuemint', 'captions.ass');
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

  const withAudio = opts.includeAudio !== false;
  if (withAudio) audio.forEach((clip, index) => {
    const input = ensureInput(clip.assetId!);
    const cut = cuts.get(clip.id);
    const incoming = incomingTransition(clip, cut);
    const outgoing = outgoingTransition(clip, cut);
    const audioFadeIn = clip.audioFadeIn > 0 ? clip.audioFadeIn : clip.fadeIn;
    const audioFadeOut = clip.audioFadeOut > 0 ? clip.audioFadeOut : clip.fadeOut;
    const fadeIn = Math.max(audioFadeIn, incoming?.duration ?? 0);
    const fadeOut = Math.max(audioFadeOut, outgoing?.duration ?? 0);
 const delay = Math.round(clip.start * 1000);
    const span = clip.duration * clip.speed;
    const tempo = atempoChain(clip.speed);
    const chain = [
      `atrim=start=${num(clip.in)}:end=${num(clip.in + span)}`,
      'asetpts=PTS-STARTPTS',
      tempo === '' ? null : tempo,
      `volume=${num(clip.volume)}`,
      fadeOut > 0 ? `afade=t=out:st=${num(Math.max(clip.duration - fadeOut, 0))}:d=${num(fadeOut)}` : null,
 fadeIn > 0 ? `afade=t=in:st=0:d=${num(fadeIn)}` : null,
      `adelay=${delay}|${delay}`,
    ]
      .filter((part): part is string => part !== null)
      .join(',');
    segments.push(`[${input}:a]${chain}[a${index}]`);
  });
  if (withAudio && audio.length === 1) {
    segments.push(`[a0]apad=whole_dur=${num(duration)},atrim=end=${num(duration)}[aout]`);
  } else if (withAudio && audio.length > 1) {
    const labels = audio.map((_, index) => `[a${index}]`).join('');
    segments.push(`${labels}amix=inputs=${audio.length}:normalize=0:duration=longest[amix]`);
    segments.push(`[amix]apad=whole_dur=${num(duration)},atrim=end=${num(duration)}[aout]`);
  }
  const normalise = withAudio && opts.loudness !== undefined && audio.length > 0;
  if (normalise) segments.push(`[aout]loudnorm=I=${num(opts.loudness!)}:TP=-1.5:LRA=11[aloud]`);

  const audioLabel = normalise ? '[aloud]' : '[aout]';
  return {
    inputs,
    filterComplex: segments.join(';'),
    maps: withAudio && audio.length > 0 ? ['-map', '[vout]', '-map', audioLabel] : ['-map', '[vout]'],
    ass: hasCaptions ? captionsToAss(project, { width, height }) : null,
    duration,
    width: outWidth,
    height: outHeight,
    fps,
  };
}