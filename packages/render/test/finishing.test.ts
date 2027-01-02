import { expect, it } from 'vitest';
import { compile } from '../src/index.js';
import { makeProject } from './fixtures.js';

const picture = { id: 'ast_a', kind: 'video' as const, path: 'assets/ast_a.mp4', duration: 4, width: 320, height: 180, hasAudio: true };

function oneClip(patch: Record<string, unknown> = {}) {
  return makeProject({
    assets: [picture],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null, ...patch }],
      },
    ],
  });
}

function pair(transition: { kind: 'dissolve' | 'fade' | 'slide'; duration: number }) {
  return makeProject({
    assets: [picture],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_a', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null },
          { id: 'clp_b', assetId: 'ast_a', start: 2, duration: 2, in: 2, speed: 1, volume: 1, text: null, transition },
        ],
      },
    ],
  });
}

function graph(project: ReturnType<typeof oneClip>): string {
  return compile(project, { projectDir: 'C:/p' }).filterComplex;
}

it('adds no finishing filters when every control is neutral', () => {
  const filters = graph(oneClip());
  expect(filters).not.toContain('lutrgb=');
  expect(filters).not.toContain('hue=');
  expect(filters).not.toContain('colorbalance=');
  expect(filters).not.toContain('crop=');
  expect(filters).not.toContain('hflip');
  expect(filters).not.toContain('vflip');
  expect(filters).not.toContain('tpad=stop_mode=clone:stop_duration=1');
});

it('maps a named look and its strength onto the colour chain', () => {
  const filters = graph(oneClip({ look: 'warm' }));
  expect(filters).toContain("lutrgb=r='clip((val-128)*1.02+128+5.1,0,255)'");
  expect(filters).toContain('hue=s=1.06');
  expect(filters).toContain('colorbalance=rm=0.0525:bm=-0.0525');
  const half = graph(oneClip({ look: 'warm', lookStrength: 0.5 }));
  expect(half).toContain("lutrgb=r='clip((val-128)*1.01+128+2.55,0,255)'");
  expect(half).toContain('hue=s=1.03');
});

it('folds the manual grade and temperature into one chain', () => {
  const filters = graph(oneClip({ brightness: 0.1, contrast: 0.2, saturation: -0.3, temperature: 0.4 }));
  expect(filters).toContain("lutrgb=r='clip((val-128)*1.2+128+25.5,0,255)'");
  expect(filters).toContain('hue=s=0.7');
  expect(filters).toContain('colorbalance=rm=0.06:bm=-0.06');
});

it('never asks the shipped LGPL ffmpeg for a filter it does not carry', () => {
  /* The packaged build has no `eq`; a grade broken by a missing filter fails the export. */
  const filters = graph(oneClip({ brightness: 0.1, contrast: 0.2, saturation: -0.3, temperature: 0.4, look: 'cinematic' }));
  expect(filters).not.toMatch(/(^|,)eq=/);
});

it('crops the source before fitting the kept picture into the clip box', () => {
  const filters = graph(oneClip({ crop: { left: 0.1, top: 0.2, right: 0.3, bottom: 0.1 } }));
  expect(filters).toContain(
    'format=rgba,crop=w=iw*0.6:h=ih*0.7:x=iw*0.1:y=ih*0.2,scale=320:180:force_original_aspect_ratio=decrease',
  );
  expect(filters.match(/scale=320:180:force_original_aspect_ratio=decrease/g)).toHaveLength(1);
  expect(filters.match(/pad=320:180:\(ow-iw\)\/2:\(oh-ih\)\/2:color=black@0/g)).toHaveLength(1);
});

it('flips before the crop and the fit', () => {
  const filters = graph(oneClip({ flipH: true, flipV: true }));
  expect(filters).toContain('format=rgba,hflip,vflip,scale=320:180');
});

it('holds the outgoing last frame through a dissolve and fades both sides of the cut', () => {
  const filters = graph(pair({ kind: 'dissolve', duration: 1 }));
  expect(filters).toContain('tpad=stop_mode=clone:stop_duration=1');
  expect(filters).toContain('xfade=transition=dissolve:duration=1:offset=0');
  expect(filters).toContain('afade=t=out:st=1:d=1');
  expect(filters).toContain('afade=t=in:st=0:d=1');
});

it('applies a clip\'s own audio fades', () => {
 const filters = graph(oneClip({ fadeIn: 0.5, fadeOut: 0.4 }));
 expect(filters).toContain('afade=t=in:st=0:d=0.5');
 expect(filters).toContain('afade=t=out:st=1.6:d=0.4');
});

it('fades in from the background without holding the outgoing frame', () => {
  const filters = graph(pair({ kind: 'fade', duration: 1 }));
  expect(filters).not.toContain('tpad=stop_mode=clone:stop_duration=1');
  expect(filters).toContain('fade=t=in:st=2:d=1:alpha=1');
});

it('slides the incoming clip over the held outgoing frame', () => {
  const filters = graph(pair({ kind: 'slide', duration: 1 }));
  expect(filters).toContain('tpad=stop_mode=clone:stop_duration=1');
  expect(filters).not.toContain('fade=t=in:st=2');
  expect(filters).toContain('+(1-(t-2)/1)*main_w');
});

it('clamps a transition that no longer fits either clip', () => {
  const filters = graph(pair({ kind: 'dissolve', duration: 4 }));
  expect(filters).toContain('tpad=stop_mode=clone:stop_duration=2');
  expect(filters).toContain('xfade=transition=dissolve:duration=2:offset=0');
});

it('inverts with a per-channel lut and leaves a neutral clip alone', () => {
  const filters = graph(oneClip({ invert: 0.5 }));
  expect(filters).toContain("lutrgb=r='clip(val*(1-2*0.5)+255*0.5,0,255)'");
  expect(filters).toContain(":g='clip(val*(1-2*0.5)+255*0.5,0,255)'");
  expect(filters).not.toContain('geq=');
  expect(graph(oneClip({ invert: 0 }))).not.toContain('lutrgb=r=\'clip(val*(1-2');
});

it('keys a selective colour with geq after the grade and before invert', () => {
  const key = { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null };
  const filters = graph(oneClip({ brightness: 0.1, selective: key, invert: 0.5 }));
  expect(filters).toContain('format=rgba,geq=');
  expect(filters).toContain('hypot(');
  expect(filters).toContain("a='alpha(X,Y)'");
  const grade = filters.indexOf("lutrgb=r='clip((val-128)*1+128+25.5,0,255)'");
  const keyed = filters.indexOf('geq=');
  const invert = filters.indexOf("lutrgb=r='clip(val*(1-2*0.5)+255*0.5,0,255)'");
  expect(grade).toBeGreaterThanOrEqual(0);
  expect(keyed).toBeGreaterThan(grade);
  expect(invert).toBeGreaterThan(keyed);
  /* A neutral key (hue and saturation 0) adds no geq. */
  expect(graph(oneClip({ selective: { ...key, hue: 0, saturation: 0 } }))).not.toContain('geq=');
});

it('spells the region mask into the geq weight', () => {
  const key = {
    target: '#0000ff',
    tolerance: 0.3,
    softness: 0.25,
    hue: -120,
    saturation: 0.2,
    amount: 1,
    region: { x: 0.5, y: 0.5, width: 0.25, height: 0.25, shape: 'ellipse' as const, feather: 0.25 },
  };
  const ellipse = graph(oneClip({ selective: key }));
  expect(ellipse).toContain('hypot((X/W-0.5)/0.125,(Y/H-0.5)/0.125)');
  const rectangle = graph(oneClip({ selective: { ...key, region: { ...key.region, shape: 'rect' as const } } }));
  expect(rectangle).toContain('max(abs(X/W-0.5)-0.125,abs(Y/H-0.5)-0.125)');
});

it('keys and inverts a blend layer back into gbrp before blending', () => {
  const key = { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null };
  const filters = graph(oneClip({ blend: 'screen', selective: key, invert: 0.5 }));
  const keyed = filters.indexOf('geq=');
  const back = filters.indexOf('format=gbrp', keyed);
  const invert = filters.indexOf("lutrgb=r='clip(val*(1-2*0.5)+255*0.5,0,255)'");
  const blend = filters.indexOf('blend=all_mode=screen');
  expect(keyed).toBeGreaterThanOrEqual(0);
  expect(back).toBeGreaterThan(keyed);
  expect(invert).toBeGreaterThan(back);
  expect(blend).toBeGreaterThan(invert);
});

it('draws no bar boxes when the bars are neutral and one box per non-zero edge otherwise', () => {
  expect(graph(oneClip())).not.toContain('drawbox=');
  expect(graph(oneClip({ bars: { top: 0, right: 0, bottom: 0, left: 0, color: '#ffffff' } }))).not.toContain('drawbox=');

  const letterbox = graph(oneClip({ bars: { top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#FFFFFF' } }));
  expect(letterbox).toContain('drawbox=x=0:y=0:w=iw:h=ih*0.12:t=fill:color=0xffffff@1');
  expect(letterbox).toContain('drawbox=x=0:y=ih*0.88:w=iw:h=ih*0.12:t=fill:color=0xffffff@1');
  expect(letterbox.split('drawbox=')).toHaveLength(3);

  const pillarbox = graph(oneClip({ bars: { top: 0, right: 0.1, bottom: 0, left: 0.2, color: '#000000' } }));
  expect(pillarbox).toContain('drawbox=x=0:y=0:w=iw*0.2:h=ih:t=fill:color=0x000000@1');
  expect(pillarbox).toContain('drawbox=x=iw*0.9:y=0:w=iw*0.1:h=ih:t=fill:color=0x000000@1');
  expect(pillarbox.split('drawbox=')).toHaveLength(3);
});

it('draws frame bars after the key and invert and before the clip opacity', () => {
  const key = { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null };
  const filters = graph(
    oneClip({ brightness: 0.1, selective: key, invert: 0.5, fadeIn: 0.5, bars: { top: 0.1, right: 0, bottom: 0.1, left: 0, color: '#ffffff' } }),
  );
  const keyed = filters.indexOf('geq=');
  const invert = filters.indexOf("lutrgb=r='clip(val*(1-2*0.5)+255*0.5,0,255)'");
  const box = filters.indexOf('drawbox=x=0:y=0:w=iw:h=ih*0.1');
  const fade = filters.indexOf('fade=t=in:st=0:d=0.5:alpha=1');
  expect(keyed).toBeGreaterThanOrEqual(0);
  expect(invert).toBeGreaterThan(keyed);
  expect(box).toBeGreaterThan(invert);
  expect(fade).toBeGreaterThan(box);
});

it('draws frame bars on a blend layer after invert and before blending', () => {
  const filters = graph(oneClip({ blend: 'screen', invert: 0.5, bars: { top: 0.1, right: 0, bottom: 0.1, left: 0, color: '#ffffff' } }));
  const invert = filters.indexOf("lutrgb=r='clip(val*(1-2*0.5)+255*0.5,0,255)'");
  const box = filters.indexOf('drawbox=x=0:y=0:w=iw:h=ih*0.1');
  const blend = filters.indexOf('blend=all_mode=screen');
  expect(invert).toBeGreaterThanOrEqual(0);
  expect(box).toBeGreaterThan(invert);
  expect(blend).toBeGreaterThan(box);
});
