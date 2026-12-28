import { DUOTONE_STOPS, type Blend, type ClipEffect, type MotionEdge, type VfxId } from '@xuemint/schema';

/** Schema blend names mapped to ffmpeg's `blend` filter mode names (all LGPL-verified). */
export const BLEND_MODE: Record<Exclude<Blend, 'normal'>, string> = {
  screen: 'screen',
  add: 'addition',
  lighten: 'lighten',
  multiply: 'multiply',
  darken: 'darken',
  difference: 'difference',
  overlay: 'overlay',
  hardlight: 'hardlight',
  softlight: 'softlight',
  exclusion: 'exclusion',
  dodge: 'dodge',
  vividlight: 'vividlight',
  linearlight: 'linearlight',
  negation: 'negation',
  phoenix: 'phoenix',
  pinlight: 'pinlight',
  subtract: 'subtract',
  divide: 'divide',
  grainmerge: 'grainmerge',
  grainextract: 'grainextract',
};

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * The plate a moving picture is padded onto before its per-frame zoom and shift run: the
 * clip's own picture (the centre cell) plus a fill of `padX`/`padY` pixels on every side.
 */
export type MotionEdgePlate = {
  /** The fill style; `none` never reaches here. */
  edge: Exclude<MotionEdge, 'none'>;
  /** Width of the picture cell, in pixels. */
  width: number;
  /** Height of the picture cell, in pixels. */
  height: number;
  /** Fill width added to the left and to the right, in pixels. */
  padX: number;
  /** Fill height added to the top and to the bottom, in pixels. */
  padY: number;
};

/**
 * Grow a graded picture into a plate whose border is made of its own edge pixels, so a camera
 * move that slides or shrinks the picture keeps filling the canvas instead of uncovering the
 * background. The plate is a three-cell row (`left | picture | right`) stacked the same way
 * vertically, which is why the fill wraps around the corners too:
 *
 * - `mirror` flips the cells facing the picture, so the border continues across the edge,
 * - `tile` repeats the picture, wrapping the far edge into the near one,
 * - `stretch` squeezes the outermost pixel column/row into the border, smearing the edge out.
 *
 * Every cell is a plain crop/flip/scale, so the plate costs one swscale pass per axis rather
 * than a per-pixel expression, and the pads are constants in pixels (fractions of the canvas)
 * while the frame extents are `iw`/`ih`, so a rotating clip whose frame grows still works.
 * Pads are clamped to half the picture, which is the most a single reflection or wrap covers.
 * Returns the label holding the plate.
 */
export function emitMotionEdgePlate(
  plate: MotionEdgePlate,
  source: string,
  tag: string,
  segments: string[],
): string {
  const padX = Math.max(0, Math.min(Math.round(plate.padX), Math.floor((plate.width - 2) / 2)));
  const padY = Math.max(0, Math.min(Math.round(plate.padY), Math.floor((plate.height - 2) / 2)));
  if (padX === 0 && padY === 0) return source;
  const mirror = plate.edge === 'mirror';
  const stretch = plate.edge === 'stretch';
  let current = source;
  if (padX > 0) {
    /* `mirror` shows the picture's own left columns flipped over its edge, `tile` brings the
       far columns across the seam and `stretch` spreads the outermost column out. */
    const near = stretch
      ? `crop=1:ih:0:0,scale=${padX}:ih`
      : mirror
        ? `crop=${padX}:ih:0:0,hflip`
        : `crop=${padX}:ih:iw-${padX}:0`;
    const far = stretch
      ? `crop=1:ih:iw-1:0,scale=${padX}:ih`
      : mirror
        ? `crop=${padX}:ih:iw-${padX}:0,hflip`
        : `crop=${padX}:ih:0:0`;
    segments.push(`${current}split=3[el${tag}][ec${tag}][er${tag}]`);
    segments.push(`[el${tag}]${near}[elx${tag}]`);
    segments.push(`[er${tag}]${far}[erx${tag}]`);
    segments.push(`[elx${tag}][ec${tag}][erx${tag}]hstack=inputs=3[eh${tag}]`);
    current = `[eh${tag}]`;
  }
  if (padY > 0) {
    const near = stretch
      ? `crop=iw:1:0:0,scale=iw:${padY}`
      : mirror
        ? `crop=iw:${padY}:0:0,vflip`
        : `crop=iw:${padY}:0:ih-${padY}`;
    const far = stretch
      ? `crop=iw:1:0:ih-1,scale=iw:${padY}`
      : mirror
        ? `crop=iw:${padY}:0:ih-${padY},vflip`
        : `crop=iw:${padY}:0:0`;
    segments.push(`${current}split=3[et${tag}][em${tag}][eb${tag}]`);
    segments.push(`[et${tag}]${near}[etx${tag}]`);
    segments.push(`[eb${tag}]${far}[ebx${tag}]`);
    segments.push(`[etx${tag}][em${tag}][ebx${tag}]vstack=inputs=3[ev${tag}]`);
    current = `[ev${tag}]`;
  }
  return current;
}

/**
 * Emit one VFX stage as one or more FFmpeg filtergraph segments taking `input`
 * (assumed `format=rgba` or convertible) and writing to `output` (returned as `format=rgba`).
 * Every filter used here is verified present in the bundled LGPL FFmpeg build.
 */
function emitOneVfx(
  effect: ClipEffect,
  input: string,
  output: string,
  tag: string,
  clipStart: number,
  segments: string[],
  fps: number,
): void {
  const s = Math.min(2, Math.max(0, effect.strength));
  const id: VfxId = effect.id;
  if (s <= 0) {
    segments.push(`${input}null${output}`);
    return;
  }

  const single = (chain: string): void => {
    segments.push(`${input}${chain},format=rgba${output}`);
  };

  switch (id) {
    // ---- Glitch & digital ----
    case 'rgb-split': {
      const px = Math.max(1, Math.round(6 * s));
      single(`format=gbrp,rgbashift=rh=${px}:bh=-${px}:edge=smear`);
      return;
    }
    case 'rgb-split-v': {
      const px = Math.max(1, Math.round(6 * s));
      single(`format=gbrp,rgbashift=rv=${px}:bv=-${px}:edge=smear`);
      return;
    }
    case 'rgb-split-diag': {
      const px = Math.max(1, Math.round(5 * s));
      single(`format=gbrp,rgbashift=rh=${px}:rv=${px}:bh=-${px}:bv=-${px}:edge=smear`);
      return;
    }
    case 'glitch-slices': {
      const shift = Math.max(2, Math.round(10 * s));
      const n = Math.max(1, Math.round(12 * s));
      single(`format=gbrp,rgbashift=rh=${shift}:bh=-${shift}:edge=smear,noise=alls=${n}:allf=t`);
      return;
    }
    case 'scanlines': {
      const alpha = Math.min(0.65, 0.28 * s);
      single(`drawgrid=w=iw:h=4:t=1:c=black@${num(alpha)}`);
      return;
    }
    case 'vhs': {
      const cs = Math.max(1, Math.round(5 * s));
      const n = Math.max(1, Math.round(14 * s));
      const blur = Math.max(0.2, 0.7 * s);
      single(
        `format=yuv420p,chromashift=cbh=${cs}:crh=-${cs},gblur=sigma=${num(blur)}:steps=1,noise=alls=${n}:allf=t+u,hue=s=${num(Math.max(0.4, 1 - 0.2 * s))}`,
      );
      return;
    }
    case 'crt': {
      const alpha = Math.min(0.55, 0.22 * s);
      const k1 = Math.min(0.22, 0.08 * s);
      const vig = Math.min(Math.PI / 2.2, 0.45 * s);
      single(
        `format=gbrp,rgbashift=rh=1:bh=-1:edge=smear,drawgrid=w=iw:h=3:t=1:c=black@${num(alpha)},format=yuv420p,lenscorrection=k1=${num(k1)}:k2=${num(k1 * 0.25)},vignette=angle=${num(vig)}`,
      );
      return;
    }
    case 'pixelate': {
      const sz = Math.max(2, Math.round(8 * s));
      single(`format=yuv420p,pixelize=w=${sz}:h=${sz}`);
      return;
    }

    // ---- Light, glow & optics ----
    case 'bloom': {
      const opacity = Math.min(0.95, 0.45 * s);
      const sigma = Math.max(2, 12 * s);
      segments.push(`${input}format=gbrp,split[vfx_${tag}_a][vfx_${tag}_b]`);
      segments.push(`[vfx_${tag}_b]gblur=sigma=${num(sigma)}[vfx_${tag}_l]`);
      segments.push(`[vfx_${tag}_a][vfx_${tag}_l]blend=all_mode=screen:all_opacity=${num(opacity)},format=rgba${output}`);
      return;
    }
    case 'halation': {
      const opacity = Math.min(0.95, 0.5 * s);
      const sigma = Math.max(2, 10 * s);
      segments.push(`${input}format=gbrp,split[vfx_${tag}_a][vfx_${tag}_b]`);
      segments.push(
        `[vfx_${tag}_b]lutrgb=r='clip((val-120)*2.2,0,255)':g='clip((val-150)*1.3,0,255)':b='clip((val-190)*0.7,0,255)',gblur=sigma=${num(sigma)}[vfx_${tag}_l]`,
      );
      segments.push(`[vfx_${tag}_a][vfx_${tag}_l]blend=all_mode=screen:all_opacity=${num(opacity)},format=rgba${output}`);
      return;
    }
    case 'light-leak-warm':
    case 'light-leak-cool':
    case 'light-leak-prism':
    case 'film-burn': {
      const opacity = Math.min(0.92, (id === 'film-burn' ? 0.65 : 0.48) * s);
      const t = `(T-${num(clipStart)})`;
      let rExpr: string;
      let gExpr: string;
      let bExpr: string;
      if (id === 'light-leak-warm') {
        rExpr = `clip(255*(1-(X/W)*1.2)*(0.7+0.3*sin(${t}*2.2)),0,255)`;
        gExpr = `clip(150*(1-(X/W)*1.35)*(0.65+0.35*sin(${t}*1.8)),0,255)`;
        bExpr = `clip(40*(1-(X/W)*1.7),0,255)`;
      } else if (id === 'light-leak-cool') {
        rExpr = `clip(40*(X/W),0,255)`;
        gExpr = `clip(190*pow(X/W,1.1)*(0.7+0.3*cos(${t}*2.0)),0,255)`;
        bExpr = `clip(255*pow(X/W,0.85)*(0.75+0.25*sin(${t}*1.7)),0,255)`;
      } else if (id === 'light-leak-prism') {
        rExpr = `clip(255*max(0,sin((X/W+Y/H)*3.2+${t}*1.9)),0,255)`;
        gExpr = `clip(220*max(0,sin((X/W+Y/H)*3.2+${t}*1.9+2.1)),0,255)`;
        bExpr = `clip(255*max(0,sin((X/W+Y/H)*3.2+${t}*1.9+4.2)),0,255)`;
      } else {
        // film-burn: hot fiery left+top flare
        rExpr = `clip(255*(1-hypot(X/W*0.9,Y/H*1.1))*(0.8+0.2*sin(${t}*4.1)),0,255)`;
        gExpr = `clip(120*max(0,1-hypot(X/W*1.2,Y/H*1.4)),0,255)`;
        bExpr = `clip(20*max(0,1-hypot(X/W*1.8,Y/H*1.8)),0,255)`;
      }
      /* Paint the smooth gradient at low res (48x27) so it runs in <0.1ms/frame, then scale back up. */
      segments.push(`${input}format=gbrp,split[vfx_${tag}_a][vfx_${tag}_b]`);
      segments.push(
        `[vfx_${tag}_b]scale=48:27,format=gbrp,geq=r='${rExpr}':g='${gExpr}':b='${bExpr}',scale=iw:ih:flags=bilinear[vfx_${tag}_tmp]`,
      );
      segments.push(
        `[vfx_${tag}_tmp][vfx_${tag}_a]scale2ref[vfx_${tag}_l][vfx_${tag}_ref]`,
      );
      segments.push(
        `[vfx_${tag}_ref][vfx_${tag}_l]blend=all_mode=screen:all_opacity=${num(opacity)},format=rgba${output}`,
      );
      return;
    }
    case 'strobe-flash': {
      const amp = Math.min(4.5, 2.2 * s);
      const wave = `(0.5+0.5*sin((t-${num(clipStart)})*25))`;
      single(`format=yuv420p,hue=b='${num(amp)}*${wave}'`);
      return;
    }
    case 'spotlight': {
      const angle = Math.min(Math.PI / 1.95, 0.72 + 0.35 * s);
      single(`format=yuv420p,vignette=angle=${num(angle)}:mode=forward`);
      return;
    }

    // ---- Blur & focus ----
    case 'dream-blur': {
      const sigma = Math.max(1.5, 9 * s);
      const opacity = Math.min(0.85, 0.55 * s);
      segments.push(`${input}format=gbrp,split[vfx_${tag}_a][vfx_${tag}_b]`);
      segments.push(`[vfx_${tag}_b]gblur=sigma=${num(sigma)}[vfx_${tag}_l]`);
      segments.push(`[vfx_${tag}_a][vfx_${tag}_l]blend=all_mode=normal:all_opacity=${num(opacity)},format=rgba${output}`);
      return;
    }
    case 'motion-blur-h': {
      const radius = Math.max(1, Math.round(14 * s));
      single(`format=gbrp,dblur=angle=0:radius=${radius}`);
      return;
    }
    case 'motion-blur-v': {
      const radius = Math.max(1, Math.round(14 * s));
      single(`format=gbrp,dblur=angle=90:radius=${radius}`);
      return;
    }
    case 'motion-blur-diag': {
      const radius = Math.max(1, Math.round(14 * s));
      single(`format=gbrp,dblur=angle=45:radius=${radius}`);
      return;
    }
    case 'soft-focus': {
      const sigma = Math.max(0.4, 4.5 * s);
      single(`format=gbrp,gblur=sigma=${num(sigma)}`);
      return;
    }
    case 'box-blur': {
      const r = Math.max(1, Math.round(7 * s));
      single(`format=gbrp,avgblur=sizeX=${r}:sizeY=${r}`);
      return;
    }

    // ---- Stylize & art ----
    case 'posterize': {
      const levels = Math.max(2, Math.round(8 - 3 * s));
      const step = 255 / (levels - 1);
      const expr = `round(val/${num(step)})*${num(step)}`;
      single(`format=gbrp,lutrgb=r='${expr}':g='${expr}':b='${expr}'`);
      return;
    }
    case 'edge-detect': {
      const low = Math.max(0.02, 0.12 - 0.04 * s);
      const high = Math.min(0.6, low + 0.25);
      single(`format=yuv420p,edgedetect=low=${num(low)}:high=${num(high)}:mode=colormix`);
      return;
    }
    case 'edge-neon': {
      const sigma = Math.max(0.8, 2.2 * s);
      segments.push(`${input}format=yuv420p,edgedetect=low=0.06:high=0.18:mode=colormix,format=gbrp,hue=s=0,colorbalance=rm=0.35:bm=0.75:rh=0:gh=0.25:bh=0.65,split[vfx_${tag}_a][vfx_${tag}_b]`);
      segments.push(`[vfx_${tag}_b]gblur=sigma=${num(sigma)}[vfx_${tag}_l]`);
      segments.push(`[vfx_${tag}_a][vfx_${tag}_l]blend=all_mode=addition:all_opacity=0.85,format=rgba${output}`);
      return;
    }
    case 'emboss': {
      const m = Number((1 + s).toFixed(2));
      const kernel = `-${m} -${m} 0 -${m} 1 ${m} 0 ${m} ${m}`;
      single(`format=gbrp,convolution=0m='${kernel}':1m='${kernel}':2m='${kernel}':0rdiv=1:1rdiv=1:2rdiv=1:0bias=128:1bias=128:2bias=128`);
      return;
    }
    case 'sketch': {
      single('format=yuv420p,edgedetect=low=0.06:high=0.18:mode=colormix,negate,hue=s=0');
      return;
    }
    case 'duotone-cyber':
    case 'duotone-sunset':
    case 'duotone-noir':
    case 'duotone-emerald':
    case 'duotone-rose': {
      const stops = DUOTONE_STOPS[id] ?? ['#000000', '#ffffff'];
      const [sr, sg, sb] = hexToRgb(stops[0]);
      const [hr, hg, hb] = hexToRgb(stops[1]);
      const mix = Math.min(1, s);
      const rMap = `clip(val*(1-${num(mix)})+(${sr}+(${hr}-${sr})*val/255)*${num(mix)},0,255)`;
      const gMap = `clip(val*(1-${num(mix)})+(${sg}+(${hg}-${sg})*val/255)*${num(mix)},0,255)`;
      const bMap = `clip(val*(1-${num(mix)})+(${sb}+(${hb}-${sb})*val/255)*${num(mix)},0,255)`;
      single(`format=yuv420p,hue=s=0,format=gbrp,lutrgb=r='${rMap}':g='${gMap}':b='${bMap}'`);
      return;
    }
    case 'thermal': {
      single('format=yuv420p,pseudocolor=preset=magma');
      return;
    }
    case 'xray': {
      const blue = Math.min(0.85, 0.35 * s);
      single(`format=yuv420p,hue=s=0,negate,format=gbrp,colorbalance=gm=${num(blue * 0.45)}:bm=${num(blue)}:rh=-${num(blue * 0.4)}`);
      return;
    }

    // ---- Distortion & geometry ----
    case 'mirror-h': {
      segments.push(`${input}format=rgba,split[vfx_${tag}_l][vfx_${tag}_r]`);
      segments.push(`[vfx_${tag}_r]crop=w=iw/2:h=ih:x=0:y=0,hflip[vfx_${tag}_rf]`);
      segments.push(`[vfx_${tag}_l][vfx_${tag}_rf]overlay=x=W/2:y=0${output}`);
      return;
    }
    case 'mirror-v': {
      segments.push(`${input}format=rgba,split[vfx_${tag}_t][vfx_${tag}_b]`);
      segments.push(`[vfx_${tag}_b]crop=w=iw:h=ih/2:x=0:y=0,vflip[vfx_${tag}_bf]`);
      segments.push(`[vfx_${tag}_t][vfx_${tag}_bf]overlay=x=0:y=H/2${output}`);
      return;
    }
    case 'quad-mirror': {
      segments.push(`${input}format=rgba,split=4[vfx_${tag}_tl][vfx_${tag}_tr][vfx_${tag}_bl][vfx_${tag}_br]`);
      segments.push(`[vfx_${tag}_tl]crop=w=iw/2:h=ih/2:x=0:y=0[vfx_${tag}_q0]`);
      segments.push(`[vfx_${tag}_tr]crop=w=iw/2:h=ih/2:x=0:y=0,hflip[vfx_${tag}_q1]`);
      segments.push(`[vfx_${tag}_bl]crop=w=iw/2:h=ih/2:x=0:y=0,vflip[vfx_${tag}_q2]`);
      segments.push(`[vfx_${tag}_br]crop=w=iw/2:h=ih/2:x=0:y=0,hflip,vflip[vfx_${tag}_q3]`);
      segments.push(`[vfx_${tag}_q0][vfx_${tag}_q1]hstack=inputs=2[vfx_${tag}_top]`);
      segments.push(`[vfx_${tag}_q2][vfx_${tag}_q3]hstack=inputs=2[vfx_${tag}_bot]`);
      segments.push(`[vfx_${tag}_top][vfx_${tag}_bot]vstack=inputs=2,format=rgba${output}`);
      return;
    }
    case 'fisheye': {
      const k1 = Math.min(0.85, 0.38 * s);
      const k2 = Math.min(0.35, 0.1 * s);
      single(`format=yuv420p,lenscorrection=k1=${num(k1)}:k2=${num(k2)}`);
      return;
    }
    case 'pinch': {
      const k1 = Math.max(-0.75, -0.34 * s);
      const k2 = Math.max(-0.25, -0.08 * s);
      single(`format=yuv420p,lenscorrection=k1=${num(k1)}:k2=${num(k2)}`);
      return;
    }
    case 'digital-mosaic': {
      const blk = Math.max(4, Math.round(16 * s));
      single(`format=yuv420p,shufflepixels=width=${blk}:height=${blk}:mode=block:seed=42`);
      return;
    }

    // ---- Film, texture & rhythm ----
    case 'film-grain-8mm': {
      const n = Math.max(1, Math.round(32 * s));
      const vig = Math.min(Math.PI / 2.4, 0.52 * s);
      single(`format=yuv420p,noise=alls=${n}:allf=t+u,vignette=angle=${num(vig)}`);
      return;
    }
    case 'film-grain-16mm': {
      const n = Math.max(1, Math.round(20 * s));
      single(`format=yuv420p,noise=alls=${n}:allf=t+u`);
      return;
    }
    case 'film-grain-35mm': {
      const n = Math.max(1, Math.round(10 * s));
      single(`format=yuv420p,noise=alls=${n}:allf=t+u`);
      return;
    }
    case 'frame-flicker': {
      const amp = Math.min(2.4, 0.9 * s);
      single(`format=yuv420p,hue=b='${num(amp)}*sin((t-${num(clipStart)})*37)'`);
      return;
    }
    case 'gate-weave': {
      const dx = Math.max(1, Math.round(4 * s));
      const dy = Math.max(1, Math.round(3 * s));
      single(
        `format=rgba,scale=iw+${dx * 4}:ih+${dy * 4},crop=w=iw-${dx * 4}:h=ih-${dy * 4}:x='${dx * 2}+${dx}*sin((t-${num(clipStart)})*17)':y='${dy * 2}+${dy}*cos((t-${num(clipStart)})*13)'`,
      );
      return;
    }
    case 'sepia-vintage': {
      const m = Math.min(1, s);
      const keep = 1 - m;
      single(
        `format=gbrp,colorchannelmixer=${num(keep + 0.393 * m)}:${num(0.769 * m)}:${num(0.189 * m)}:0:${num(0.349 * m)}:${num(keep + 0.686 * m)}:${num(0.168 * m)}:0:${num(0.272 * m)}:${num(0.534 * m)}:${num(keep + 0.131 * m)}`,
      );
      return;
    }
    case 'bleach-bypass': {
      const sat = Math.max(0.15, 1 - 0.65 * s);
      const contrast = num(1 + 0.32 * s);
      single(`format=yuv420p,hue=s=${num(sat)},format=gbrp,lutrgb=r='clip((val-128)*${contrast}+128,0,255)':g='clip((val-128)*${contrast}+128,0,255)':b='clip((val-128)*${contrast}+128,0,255)'`);
      return;
    }
    case 'cinema-scope': {
      const bar = Math.min(0.22, 0.12 * s);
      const n = Math.max(0, Math.round(6 * s));
      const grain = n > 0 ? `,format=yuv420p,noise=alls=${n}:allf=t+u` : '';
      single(
        `drawbox=x=0:y=0:w=iw:h=ih*${num(bar)}:t=fill:color=black@1,drawbox=x=0:y=ih*${num(1 - bar)}:w=iw:h=ih*${num(bar)}:t=fill:color=black@1${grain}`,
      );
      return;
    }

    // ---- Layer styles (BM2) ----
    case 'layer-drop-shadow': {
      const dx = Math.max(1, Math.round(6 * s));
      const dy = Math.max(1, Math.round(6 * s));
      const sigma = Math.max(1, 5 * s);
      const alpha = Math.min(0.9, 0.55 + 0.15 * s);
      segments.push(`${input}format=rgba,split[vfx_${tag}_a][vfx_${tag}_b]`);
      segments.push(
        `[vfx_${tag}_b]gblur=sigma=${num(sigma)},colorchannelmixer=rr=0:gg=0:bb=0:aa=${num(alpha)},crop=iw-${dx}:ih-${dy}:0:0,pad=iw+${dx}:ih+${dy}:${dx}:${dy}:black@0[vfx_${tag}_sh]`,
      );
      segments.push(`[vfx_${tag}_sh][vfx_${tag}_a]overlay=x=0:y=0,format=rgba${output}`);
      return;
    }
    case 'layer-inner-glow': {
      const sigma = Math.max(2, 8 * s);
      const opacity = Math.min(0.9, 0.55 * s);
      segments.push(`${input}format=rgba,split=3[vfx_${tag}_a][vfx_${tag}_b][vfx_${tag}_c]`);
      segments.push(`[vfx_${tag}_b]gblur=sigma=${num(sigma)},colorchannelmixer=rr=0.35:gg=0.8:bb=1,format=gbrp[vfx_${tag}_g]`);
      segments.push(`[vfx_${tag}_a]format=gbrp[vfx_${tag}_ag]`);
      segments.push(`[vfx_${tag}_ag][vfx_${tag}_g]blend=all_mode=screen:all_opacity=${num(opacity)}[vfx_${tag}_bl]`);
      segments.push(`[vfx_${tag}_c]alphaextract[vfx_${tag}_al]`);
      segments.push(`[vfx_${tag}_bl]format=rgba[vfx_${tag}_blr]`);
      segments.push(`[vfx_${tag}_blr][vfx_${tag}_al]alphamerge,format=rgba${output}`);
      return;
    }
    case 'layer-outer-glow': {
      const sigma = Math.max(2, 10 * s);
      const opacity = Math.min(0.95, 0.6 * s);
      segments.push(`${input}format=rgba,split[vfx_${tag}_a][vfx_${tag}_b]`);
      segments.push(
        `[vfx_${tag}_b]gblur=sigma=${num(sigma)},colorchannelmixer=rr=0.35:gg=0.75:bb=1:aa=${num(opacity)}[vfx_${tag}_g]`,
      );
      segments.push(`[vfx_${tag}_g][vfx_${tag}_a]overlay=x=0:y=0,format=rgba${output}`);
      return;
    }
    case 'layer-bevel': {
      const m = Number((1.5 + s).toFixed(2));
      const kernel = `-${m} -${m} 0 -${m} 1 ${m} 0 ${m} ${m}`;
      const opacity = Math.min(0.85, 0.5 * s);
      segments.push(`${input}format=rgba,split=3[vfx_${tag}_a][vfx_${tag}_b][vfx_${tag}_c]`);
      segments.push(
        `[vfx_${tag}_b]format=gbrp,convolution=0m='${kernel}':1m='${kernel}':2m='${kernel}':0rdiv=1:1rdiv=1:2rdiv=1:0bias=128:1bias=128:2bias=128[vfx_${tag}_bv]`,
      );
      segments.push(`[vfx_${tag}_a]format=gbrp[vfx_${tag}_ag]`);
      segments.push(`[vfx_${tag}_ag][vfx_${tag}_bv]blend=all_mode=overlay:all_opacity=${num(opacity)}[vfx_${tag}_bl]`);
      segments.push(`[vfx_${tag}_c]alphaextract[vfx_${tag}_al]`);
      segments.push(`[vfx_${tag}_bl]format=rgba[vfx_${tag}_blr]`);
      segments.push(`[vfx_${tag}_blr][vfx_${tag}_al]alphamerge,format=rgba${output}`);
      return;
    }
    case 'layer-satin': {
      const sigma = Math.max(3, 12 * s);
      const opacity = Math.min(0.8, 0.45 * s);
      segments.push(`${input}format=rgba,split=3[vfx_${tag}_a][vfx_${tag}_b][vfx_${tag}_c]`);
      segments.push(`[vfx_${tag}_b]gblur=sigma=${num(sigma)},format=yuv420p,hue=s=0,format=gbrp,negate[vfx_${tag}_s]`);
      segments.push(`[vfx_${tag}_a]format=gbrp[vfx_${tag}_ag]`);
      segments.push(`[vfx_${tag}_ag][vfx_${tag}_s]blend=all_mode=softlight:all_opacity=${num(opacity)}[vfx_${tag}_bl]`);
      segments.push(`[vfx_${tag}_c]alphaextract[vfx_${tag}_al]`);
      segments.push(`[vfx_${tag}_bl]format=rgba[vfx_${tag}_blr]`);
      segments.push(`[vfx_${tag}_blr][vfx_${tag}_al]alphamerge,format=rgba${output}`);
      return;
    }
    case 'layer-stroke': {
      const low = Math.max(0.02, 0.08 - 0.02 * s);
      const high = Math.min(0.4, low + 0.12);
      segments.push(`${input}format=rgba,split[vfx_${tag}_a][vfx_${tag}_b]`);
      segments.push(
        `[vfx_${tag}_b]alphaextract,edgedetect=low=${num(low)}:high=${num(high)},format=rgba,colorchannelmixer=rr=0:gg=0:bb=0:ar=1:aa=0,lutrgb=r=255:g=255:b=255[vfx_${tag}_st]`,
      );
      segments.push(`[vfx_${tag}_a][vfx_${tag}_st]overlay=x=0:y=0,format=rgba${output}`);
      return;
    }

    // ---- Time (BM2) ----
    case 'echo': {
      const frames = Math.max(2, Math.min(12, Math.round(2 + 3 * s)));
      const weights = Array.from({ length: frames }, (_, i) => i + 1).join(' ');
      single(`format=rgba,tmix=frames=${frames}:weights='${weights}'`);
      return;
    }
    case 'posterize-time': {
      const hold = Math.max(1, Math.round(1 + 2 * s));
      const low = Math.max(1, fps / hold);
      single(`fps=${num(low)},fps=${num(fps)}`);
      return;
    }
    case 'time-displacement': {
      const frames = Math.max(2, Math.min(10, Math.round(2 + 3 * s)));
      const weights = Array.from({ length: frames }, (_, i) => Math.pow(0.7, i).toFixed(3)).join(' ');
      single(`format=rgba,tmix=frames=${frames}:weights='${weights}'`);
      return;
    }

    // ---- Keying (BM2) ----
    case 'keylight': {
      const similarity = Math.min(0.75, 0.22 + 0.18 * s);
      const blend = Math.min(0.4, 0.06 + 0.06 * s);
      const mix = Math.min(1, 0.35 + 0.3 * s);
      single(
        `format=rgba,chromakey=color=0x00b140:similarity=${num(similarity)}:blend=${num(blend)},despill=type=green:mix=${num(mix)}:expand=0.4`,
      );
      return;
    }

    // ---- Simulation (BM2) ----
    case 'rainfall': {
      const n = Math.max(8, Math.round(24 * s));
      const opacity = Math.min(0.7, 0.35 * s);
      segments.push(`${input}format=rgba,split=3[vfx_${tag}_a][vfx_${tag}_b][vfx_${tag}_c]`);
      segments.push(
        `[vfx_${tag}_b]format=gray,noise=alls=${n}:allf=t+u,gblur=sigma=0.6,format=gbrp,colorchannelmixer=rr=0.55:gg=0.75:bb=1[vfx_${tag}_r]`,
      );
      segments.push(`[vfx_${tag}_a]format=gbrp[vfx_${tag}_ag]`);
      segments.push(`[vfx_${tag}_ag][vfx_${tag}_r]blend=all_mode=screen:all_opacity=${num(opacity)}[vfx_${tag}_bl]`);
      segments.push(`[vfx_${tag}_c]alphaextract[vfx_${tag}_al]`);
      segments.push(`[vfx_${tag}_bl]format=rgba[vfx_${tag}_blr]`);
      segments.push(`[vfx_${tag}_blr][vfx_${tag}_al]alphamerge,format=rgba${output}`);
      return;
    }
    case 'caustics': {
      const sigma = Math.max(2, 5 * s);
      const opacity = Math.min(0.65, 0.35 * s);
      segments.push(`${input}format=rgba,split=3[vfx_${tag}_a][vfx_${tag}_b][vfx_${tag}_c]`);
      segments.push(
        `[vfx_${tag}_b]format=gray,noise=alls=${Math.max(10, Math.round(40 * s))}:allf=t,gblur=sigma=${num(sigma)},format=gbrp[vfx_${tag}_m]`,
      );
      segments.push(`[vfx_${tag}_a]format=gbrp[vfx_${tag}_ag]`);
      segments.push(`[vfx_${tag}_ag][vfx_${tag}_m]blend=all_mode=hardlight:all_opacity=${num(opacity)}[vfx_${tag}_bl]`);
      segments.push(`[vfx_${tag}_c]alphaextract[vfx_${tag}_al]`);
      segments.push(`[vfx_${tag}_bl]format=rgba[vfx_${tag}_blr]`);
      segments.push(`[vfx_${tag}_blr][vfx_${tag}_al]alphamerge,format=rgba${output}`);
      return;
    }
    case 'wave-world': {
      const sigma = Math.max(2, 6 * s);
      segments.push(`${input}format=rgba,split=3[vfx_${tag}_a][vfx_${tag}_b][vfx_${tag}_c]`);
      segments.push(
        `[vfx_${tag}_b]format=gray,gblur=sigma=${num(sigma)},noise=alls=${Math.max(8, Math.round(30 * s))}:allf=t,split[vfx_${tag}_m1][vfx_${tag}_m2]`,
      );
      segments.push(`[vfx_${tag}_a][vfx_${tag}_m1][vfx_${tag}_m2]displace=edge=mirror[vfx_${tag}_d]`);
      segments.push(`[vfx_${tag}_c]alphaextract[vfx_${tag}_al]`);
      segments.push(`[vfx_${tag}_d]format=rgba[vfx_${tag}_dr]`);
      segments.push(`[vfx_${tag}_dr][vfx_${tag}_al]alphamerge,format=rgba${output}`);
      return;
    }
    case 'shatter': {
      const blk = Math.max(8, Math.round(24 * s));
      segments.push(`${input}format=rgba,split=3[vfx_${tag}_a][vfx_${tag}_b][vfx_${tag}_c]`);
      segments.push(
        `[vfx_${tag}_b]format=gray,shufflepixels=width=${blk}:height=${blk}:mode=block:seed=7,split[vfx_${tag}_m1][vfx_${tag}_m2]`,
      );
      segments.push(`[vfx_${tag}_a][vfx_${tag}_m1][vfx_${tag}_m2]displace=edge=mirror[vfx_${tag}_d]`);
      segments.push(`[vfx_${tag}_c]alphaextract[vfx_${tag}_al]`);
      segments.push(`[vfx_${tag}_d]format=rgba[vfx_${tag}_dr]`);
      segments.push(`[vfx_${tag}_dr][vfx_${tag}_al]alphamerge,format=rgba${output}`);
      return;
    }
  }
}

/**
 * Compile a clip's ordered VFX stack from `source` to `outLabel`. Returns `source`
 * untouched if the stack is empty or every effect has strength 0.
 */
export function emitVfxStack(
  effects: readonly ClipEffect[],
  source: string,
  tag: string,
  clipStart: number,
  segments: string[],
  fps = 30,
): string {
  const active = effects.filter((effect) => effect.strength > 0);
  if (active.length === 0) return source;
  let current = source;
  active.forEach((effect, i) => {
    const out = `[vfx_${tag}_${i}]`;
    emitOneVfx(effect, current, out, `${tag}_${i}`, clipStart, segments, fps);
    current = out;
  });
  return current;
}
