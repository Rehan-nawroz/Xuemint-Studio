import { describe, expect, it } from 'vitest';
import { parseProject, speedSourceSpan } from '@xuemint/schema';
import { atempoChain, compile, filmLength } from '../src/index.js';
import { captionedProject, caption, fourAndAHalfSeconds, makeProject, twoAudioProject, twoClipProject, videoAsset } from './fixtures.js';

describe('compile', () => {
  it('puts the background first and one seeked input per visual clip', () => {
    const c = compile(twoClipProject, { projectDir: 'C:/p' });
    expect(c.inputs[3]).toBe('color=c=0x0F1F1B:s=320x180:r=10:d=4');
    expect(c.inputs.filter((x) => x.endsWith('.mp4'))).toEqual(['C:/p/assets/ast_a.mp4', 'C:/p/assets/ast_a.mp4']);
    const joined = c.inputs.join(' ');
    expect(joined).toContain('-t 2.501 -i C:/p/assets/ast_a.mp4');
    expect(joined).toContain('-ss 1.999 -t 2.501 -i C:/p/assets/ast_a.mp4');
    expect(c.filterComplex).toContain('[2:v]trim=start=0:duration=2');
  });

  it('gives every visual clip an overlay window of its own length', () => {
    expect(compile(twoClipProject, { projectDir: 'C:/p' }).filterComplex).toContain(
      "overlay=x='main_w*0.5-overlay_w/2':y='main_h*0.5-overlay_h/2':enable='between(t,-0.025,1.9999)':eof_action=pass",
    );
  });

  it('scales the picture into its box and positions it by its centre', () => {
    const placed = makeProject({
      assets: [videoAsset],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_p', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null, x: 0.25, y: 0.25, scale: 0.5, opacity: 0.5 },
          ],
        },
      ],
    });
    const graph = compile(placed, { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain('pad=160:90:');
    expect(graph).toContain("overlay=x='main_w*0.25-overlay_w/2'");
    expect(graph).toContain("y='main_h*0.25-overlay_h/2'");
    expect(graph).toContain('colorchannelmixer=aa=0.5');
  });

  const flagged = (flags: { hidden?: boolean; muted?: boolean }) =>
    makeProject({
      assets: [{ ...videoAsset, hasAudio: true }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          ...flags,
          clips: [{ id: 'clp_f', assetId: 'ast_a', start: 0, duration: 2 }],
        },
      ],
    });

  it('draws nothing from a hidden track', () => {
    const graph = compile(flagged({ hidden: true }), { projectDir: 'C:/p' });
    expect(graph.filterComplex).not.toContain('overlay=');
    expect(graph.maps).toEqual(['-map', '[vout]']);
  });

  it('keeps a muted track silent but visible', () => {
    const graph = compile(flagged({ muted: true }), { projectDir: 'C:/p' });
    expect(graph.maps).toEqual(['-map', '[vout]']);
    expect(graph.filterComplex).toContain('overlay=');
  });

  it('leaves audio filters out when only one frame is wanted', () => {
    const graph = compile(twoAudioProject, { projectDir: 'C:/p', includeAudio: false });
    expect(graph.maps).toEqual(['-map', '[vout]']);
    expect(graph.filterComplex).not.toContain('[aout]');
    expect(graph.filterComplex).not.toContain('adelay=');
  });

  it('draws no subtitles for a hidden caption track', () => {
    const hidden = makeProject({ tracks: [{ ...caption('Hidden'), hidden: true }] });
    expect(compile(hidden, { projectDir: 'C:/p' }).filterComplex).not.toContain('subtitles=');
  });

  it('fades a clip over absolute timeline time', () => {
    const faded = makeProject({
      assets: [videoAsset],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_f', assetId: 'ast_a', start: 3, duration: 2, in: 0, fadeIn: 0.5, fadeOut: 0.5 }],
        },
      ],
    });
    const graph = compile(faded, { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain('fade=t=in:st=3:d=0.5:alpha=1');
    expect(graph).toContain('fade=t=out:st=4.5:d=0.5:alpha=1');
  });

  it('moves the picture through a zoom, a pan and a shake', () => {
    const moved = (motion: string) =>
      compile(
        makeProject({
          assets: [videoAsset],
          tracks: [
            {
              id: 'trk_v1',
              kind: 'video',
              clips: [{ id: 'clp_m', assetId: 'ast_a', start: 1, duration: 2, in: 0, motion }],
            },
          ],
        }),
        { projectDir: 'C:/p' },
      ).filterComplex;
    const zoom = moved('zoom-in');
    expect(zoom).toContain("scale=eval=frame:w='floor(iw*(1+0.1*min(max((t-1)/2,0),1)))'");
    const pan = moved('pan-right');
    expect(pan).toContain("overlay=x='main_w*0.5-overlay_w/2+main_w*(0.06*min(max((t-1)/2,0),1))'");
    const shake = moved('shake');
    expect(shake).toContain('sin(t*7.3)');
    /* Zoom travels on the clip's own clock, so a sped-up clip does not lag. */
    const fast = compile(
      makeProject({
        assets: [videoAsset],
        tracks: [
          {
            id: 'trk_v1',
            kind: 'video',
            clips: [{ id: 'clp_f', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 2, motion: 'zoom-in' }],
          },
        ],
      }),
      { projectDir: 'C:/p' },
    ).filterComplex;
    expect(fast).toContain('(t-0)/4');
  });

  it('flashes white into the cut without holding the frame underneath', () => {
    const flash = makeProject({
      assets: [videoAsset],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_1', assetId: 'ast_a', start: 0, duration: 2, in: 0 },
            { id: 'clp_2', assetId: 'ast_a', start: 2, duration: 2, in: 0, transition: { kind: 'flash', duration: 0.2 } },
          ],
        },
      ],
    });
    const graph = compile(flash, { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain('fade=t=in:st=2:d=0.2:color=white');
    expect(graph).not.toContain('tpad=stop_mode=clone:stop_duration=0.2');
  });

  it('fades sound on its own clock when the clip asks for one', () => {
    const quiet = makeProject({
      assets: [{ ...videoAsset, hasAudio: true }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_a',
              assetId: 'ast_a',
              start: 0,
              duration: 4,
              in: 0,
              fadeIn: 0.3,
              fadeOut: 0.5,
              audioFadeIn: 0.4,
              audioFadeOut: 0.8,
            },
          ],
        },
      ],
    });
    const graph = compile(quiet, { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain('afade=t=in:st=0:d=0.4');
    expect(graph).toContain('afade=t=out:st=3.2:d=0.8');
    /* The picture keeps its own fades. */
    expect(graph).toContain('fade=t=in:st=0:d=0.3:alpha=1');
  });

  it('plays a clip faster by trimming more source into a shorter timeline span', () => {
    const fast = makeProject({
      assets: [videoAsset],
      tracks: [
        { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_s', assetId: 'ast_a', start: 1, duration: 2, in: 0, speed: 2 }] },
      ],
    });
    const graph = compile(fast, { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain('trim=start=0:duration=4');
    expect(graph).toContain('setpts=round((PTS-STARTPTS)/2+1/TB)');
  });

  it('chains atempo without leaving the supported range', () => {
    expect(atempoChain(4)).toBe('atempo=2,atempo=2');
    expect(atempoChain(0.25)).toBe('atempo=0.5,atempo=0.5');
    expect(atempoChain(1)).toBe('');
    expect(atempoChain(1.5)).toBe('atempo=1.5');
  });

  it('takes sound from a video clip whose asset has audio', () => {
    const talking = makeProject({
      assets: [{ ...videoAsset, hasAudio: true }],
      tracks: [
        { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_t', assetId: 'ast_a', start: 0, duration: 2, in: 1, speed: 2, volume: 0.5 }] },
      ],
    });
    const c = compile(talking, { projectDir: 'C:/p' });
    expect(c.maps).toEqual(['-map', '[vout]', '-map', '[aout]']);
    expect(c.filterComplex).toContain('[1:a]atrim=start=0:end=4,asetpts=PTS-STARTPTS,atempo=2,volume=0.5,adelay=0|0[a0]');
  });

  it('adds no audio label for a video the probe found silent', () => {
    const silent = makeProject({
      assets: [videoAsset],
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_q', assetId: 'ast_a', start: 0, duration: 2 }] }],
    });
    expect(compile(silent, { projectDir: 'C:/p' }).filterComplex).not.toContain(':a]');
  });

  it('rotates a clip and leaves what the rotation uncovers transparent', () => {
    const rotated = (rotation: number): string => {
      const project = makeProject({
        assets: [videoAsset],
        tracks: [
          {
            id: 'trk_v1',
            kind: 'video',
            clips: [{ id: 'clp_r', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null, rotation }],
          },
        ],
      });
      return compile(project, { projectDir: 'C:/p' }).filterComplex;
    };
    expect(rotated(0)).not.toContain('rotate=');
    expect(rotated(45)).toContain('rotate=0.785398');
    expect(rotated(45)).toContain('c=black@0');
    /* A plain static rotation is a deliberate composition; it is not auto-covered. */
    expect(rotated(45)).not.toContain('scale=eval=frame');
  });

  it('auto-covers rotation motions on tall canvases, including their translation and base rotation', () => {
    const motionGraph = (motion: string, extra: Record<string, unknown> = {}): string =>
      compile(
        makeProject({
          width: 360,
          height: 400,
          assets: [videoAsset],
          tracks: [
            {
              id: 'trk_v1',
              kind: 'video',
              clips: [{ id: 'clp_r', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null, motion, ...extra }],
            },
          ],
        }),
        { projectDir: 'C:/p' },
      ).filterComplex;
    const dutch = motionGraph('dutch-right');
    expect(dutch).toContain("scale=eval=frame:w='floor(iw*(1)*max(1,if(gte((1),1),");
    expect(dutch).toContain('1.111111*abs(sin(');
    /* Pure rotation uses the short aspect-only cover; translation adds the shift terms. */
    expect(dutch).not.toContain('2*abs(');
    const swirl = motionGraph('swirl-in');
    expect(swirl).toContain("floor(iw*((1+0.16*");
    expect(swirl).toContain('max(1,if(gte((1),1),');
    /* Static rotation rides along in the live angle, so its tilt is covered too. */
    const combined = motionGraph('dutch-right', { rotation: 10 });
    expect(combined).toContain("rotate=angle='(10+(6*");
    /* Motions that also translate pull the frame away from the far edges. */
    const quake = motionGraph('earthquake');
    const scalePart = quake.slice(quake.indexOf('scale=eval=frame'));
    expect(scalePart).toContain('0.9*abs(sin(');
    expect(scalePart).toContain('2*abs(');
    expect(scalePart).toContain('sin(t*23)');
    /* A PIP stays small and covers its own footprint instead of the canvas. */
    const pip = motionGraph('dutch-right', { scale: 0.45 });
    expect(pip).toContain('gte((0.45),1)');
  });

  it('adds a master stage only when asked', () => {
    const plain = compile(twoAudioProject, { projectDir: 'C:/p' });
    expect(plain.filterComplex).not.toContain('alimiter');
    expect(plain.audioLabel).toBe('[aout]');
    const loud = compile(twoAudioProject, { projectDir: 'C:/p', master: { gainDb: 8, ceiling: 0.841395 } });
    expect(loud.filterComplex).toContain(
      '[aout]volume=8dB,aresample=192000,alimiter=limit=0.841395:attack=0.1:release=1:level=0:latency=1,aresample=48000[amaster]',
    );
    expect(loud.maps).toEqual(['-map', '[vout]', '-map', '[amaster]']);
    expect(loud.audioLabel).toBe('[amaster]');
    const limited = compile(twoAudioProject, { projectDir: 'C:/p', master: { gainDb: 0, ceiling: 0.5 } });
    expect(limited.filterComplex).toContain(
      '[aout]aresample=192000,alimiter=limit=0.5:attack=0.1:release=1:level=0:latency=1,aresample=48000[amaster]',
    );
    expect(limited.filterComplex).not.toContain('[aout]volume=');
  });

  it('keeps the 48 kHz default graph untouched and resamples only when another rate is asked for', () => {
    const plain = compile(twoAudioProject, { projectDir: 'C:/p' });
    expect(plain.filterComplex).not.toContain('[arate]');
    expect(plain.audioLabel).toBe('[aout]');
    const low = compile(twoAudioProject, { projectDir: 'C:/p', sampleRate: 44100 });
    expect(low.filterComplex).toContain('[aout]aresample=44100[arate]');
    expect(low.audioLabel).toBe('[arate]');
    expect(low.maps).toEqual(['-map', '[vout]', '-map', '[arate]']);
    const high = compile(twoAudioProject, { projectDir: 'C:/p', master: { gainDb: 0, ceiling: 0.5 }, sampleRate: 96000 });
    expect(high.filterComplex).toContain(
      '[aout]aresample=192000,alimiter=limit=0.5:attack=0.1:release=1:level=0:latency=1,aresample=96000[amaster]',
    );
    expect(high.filterComplex).not.toContain('[arate]');
    expect(high.audioLabel).toBe('[amaster]');
    const lowMaster = compile(twoAudioProject, { projectDir: 'C:/p', audioOnly: true, master: { gainDb: 3, ceiling: 0.841395 }, sampleRate: 44100 });
    expect(lowMaster.filterComplex).toContain(
      '[aout]volume=3dB,aresample=192000,alimiter=limit=0.841395:attack=0.1:release=1:level=0:latency=1,aresample=44100[amaster]',
    );
    expect(lowMaster.maps).toEqual(['-map', '[amaster]']);
  });

  it('hard-clips the master when the ceiling is above 0 dBTP, keeping the trim as a gain', () => {
    const clipped = compile(twoAudioProject, {
      projectDir: 'C:/p',
      master: { gainDb: 4, ceiling: 10 ** (2.8 / 20), mode: 'clip' },
    });
    expect(clipped.filterComplex).toContain('[aout]volume=4dB,asoftclip=type=hard:threshold=1,volume=2.8dB[amaster]');
    expect(clipped.filterComplex).not.toContain('alimiter');
    expect(clipped.maps).toEqual(['-map', '[vout]', '-map', '[amaster]']);
    const attenuated = compile(twoAudioProject, {
      projectDir: 'C:/p',
      master: { gainDb: 0, ceiling: 10 ** (-3 / 20), mode: 'clip' },
    });
    expect(attenuated.filterComplex).toContain('[aout]asoftclip=type=hard:threshold=1,volume=-3dB[amaster]');
  });

  it('shapes the dynamics with a compand curve before the gain when a loudness range is asked for', () => {
    const widened = compile(twoAudioProject, {
      projectDir: 'C:/p',
      master: { gainDb: 3, ceiling: 0.841395, range: { pivotDb: -12, ratio: 1.5 } },
    });
    expect(widened.filterComplex).toContain(
      '[aout]compand=attacks=0.005:decays=0.12:points=-90/-100|-60/-84|-40/-54|-24/-30|-12/-12|-8/-6|0/6,volume=3dB,aresample=192000,alimiter=limit=0.841395:attack=0.1:release=1:level=0:latency=1,aresample=48000[amaster]',
    );
    const narrowed = compile(twoAudioProject, {
      projectDir: 'C:/p',
      master: { gainDb: 0, ceiling: null, range: { pivotDb: -12, ratio: 0.8 } },
    });
    expect(narrowed.filterComplex).toContain('points=-90/-74.4|-60/-50.4|-40/-34.4|-24/-21.6|-12/-12|-8/-8.8|0/-2.4[amaster]');
    const neutral = compile(twoAudioProject, {
      projectDir: 'C:/p',
      master: { gainDb: 0, ceiling: null, range: { pivotDb: -12, ratio: 1 } },
    });
    expect(neutral.filterComplex).not.toContain('compand');
  });

  it('builds an audio-only graph with no video input or filter', () => {
    const measure = compile(twoAudioProject, {
      projectDir: 'C:/p',
      audioOnly: true,
      master: { gainDb: 3, ceiling: 0.841395 },
    });
    expect(measure.inputs).not.toContain('lavfi');
    expect(measure.filterComplex).not.toContain('[0:v]');
    expect(measure.filterComplex).not.toContain('overlay=');
    expect(measure.filterComplex).not.toContain('[vout]');
    expect(measure.filterComplex).toContain(
      '[aout]volume=3dB,aresample=192000,alimiter=limit=0.841395:attack=0.1:release=1:level=0:latency=1,aresample=48000[amaster]',
    );
    expect(measure.maps).toEqual(['-map', '[amaster]']);
    expect(measure.ass).toBeNull();
    expect(measure.audioLabel).toBe('[amaster]');
    const raw = compile(twoAudioProject, { projectDir: 'C:/p', audioOnly: true });
    expect(raw.maps).toEqual(['-map', '[aout]']);
    expect(raw.audioLabel).toBe('[aout]');
  });

  it('reports no audio label for a silent project in an audio-only graph', () => {
    const silent = compile(twoClipProject, { projectDir: 'C:/p', audioOnly: true });
    expect(silent.audioLabel).toBeNull();
    expect(silent.maps).toEqual([]);
    expect(silent.filterComplex).toBe('');
  });

  it('never emits an audio map for a silent film', () => {
    expect(compile(twoClipProject, { projectDir: 'C:/p' }).maps).toEqual(['-map', '[vout]']);
  });

  it('pads mixed audio to the film length', () => {
    const c = compile(twoAudioProject, { projectDir: 'C:/p' });
    expect(c.filterComplex).toContain('apad=whole_dur=8,atrim=end=8[aout]');
    expect(c.maps).toEqual(['-map', '[vout]', '-map', '[aout]']);
  });

  it('delays each audio clip to its place on the timeline', () => {
    const c = compile(twoAudioProject, { projectDir: 'C:/p' });
    expect(c.filterComplex).toContain('volume=0.8,adelay=0|0[a0]');
    expect(c.filterComplex).toContain('adelay=4000|4000[a1]');
    expect(c.filterComplex).toContain('amix=inputs=2:normalize=0:duration=longest[amix]');
  });

  it('turns captions into one ASS file and a subtitles filter', () => {
    const c = compile(captionedProject, { projectDir: 'C:/p' });
    expect(c.ass).toContain('Dialogue: 0,0:00:01.00,0:00:03.50,T0,,0,0,0,,Hello');
    expect(c.filterComplex).toContain("subtitles='C\\:/p/.xuemint/captions.ass'[vsub]");
    expect(c.filterComplex).toContain('[vsub]null[vout]');
  });

  it('escapes a Windows project path for the subtitles filter', () => {
    expect(compile(captionedProject, { projectDir: 'C:\\Users\\Rana\\مشروعي' }).filterComplex).toContain(
      "subtitles='C\\:/Users/Rana/مشروعي/.xuemint/captions.ass'",
    );
  });

  it('gives a still image its own loop flag and an rgba chain', () => {
    const still = makeProject({
      assets: [{ id: 'ast_i', kind: 'image', path: 'assets/ast_i.png', duration: null, width: 320, height: 180 }],
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_i', assetId: 'ast_i', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null }] }],
    });
    const c = compile(still, { projectDir: 'C:/p' });
    expect(c.inputs).toContain('-loop');
    expect(c.inputs.join(' ')).toContain('-loop 1 -framerate 10 -i C:/p/assets/ast_i.png');
    expect(c.filterComplex).toContain('[1:v]trim=start=0:duration=2,format=rgba,scale=320:180');
  });

  it('stacks tracks so a higher one draws over a lower one', () => {
    const stacked = makeProject({
      assets: [videoAsset],
      tracks: [
        { id: 'trk_bottom', kind: 'video', clips: [{ id: 'clp_b', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null }] },
        { id: 'trk_top', kind: 'video', clips: [{ id: 'clp_t', assetId: 'ast_a', start: 0, duration: 2, in: 2, speed: 1, volume: 1, text: null }] },
      ],
    });
    const graph = compile(stacked, { projectDir: 'C:/p' }).filterComplex;
    expect(graph.indexOf('[ov0]')).toBeLessThan(graph.indexOf('[ov1]'));
    expect(graph).toContain('[b0][ov1]overlay=');
  });

  it('blends a non-normal layer with the canvas and pads it with the neutral colour', () => {
    const blended = makeProject({
      assets: [videoAsset],
      tracks: [
        { id: 'trk_bottom', kind: 'video', clips: [{ id: 'clp_b', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null }] },
        {
          id: 'trk_top',
          kind: 'video',
          clips: [
            { id: 'clp_t', assetId: 'ast_a', start: 0.5, duration: 1, in: 1, speed: 1, volume: 1, opacity: 0.8, blend: 'screen', text: null },
            { id: 'clp_m', assetId: 'ast_a', start: 2, duration: 1, in: 1, speed: 1, volume: 1, blend: 'multiply', text: null },
          ],
        },
      ],
    });
    const graph = compile(blended, { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain('blend=all_mode=screen:all_opacity=0.8');
    expect(graph).toContain('tpad=start_duration=0.5:start_mode=add:color=black');
    expect(graph).toContain('blend=all_mode=multiply:all_opacity=1');
    expect(graph).toContain('tpad=stop_duration=1.5:stop_mode=add:color=black');
    expect(graph).toContain('tpad=start_duration=2:start_mode=add:color=white');
    // The bottom clip is untouched and still arrives through the normal overlay path.
    expect(graph).toContain('[0:v][ov0]overlay=');
    // Only the blend layer goes through gbrp; the base is converted back to yuv420p after mixing.
    expect(graph).toContain('[bl2]format=yuv420p[b2]');
  });

  it('closes the video chain even when the film has no clips', () => {
    const empty = makeProject({ tracks: [] });
    const c = compile(empty, { projectDir: 'C:/p' });
    expect(c.filterComplex).toBe('[0:v]null[vout]');
    expect(c.duration).toBe(0);
  });
});

describe('keyframes and speed ramps', () => {
  const keyed = (keyframes: Record<string, unknown>, extra: Record<string, unknown> = {}): string =>
    compile(
      makeProject({
        assets: [{ ...videoAsset, hasAudio: true }],
        tracks: [
          {
            id: 'trk_v1',
            kind: 'video',
            clips: [{ id: 'clp_k', assetId: 'ast_a', start: 1, duration: 2, in: 0, speed: 1, keyframes, ...extra }],
          },
        ],
      }),
      { projectDir: 'C:/p', includeAudio: false },
    ).filterComplex;

  it('animates scale with a frame-evaluated curve and keeps the pad box static', () => {
    const graph = keyed({
      scale: [
        { at: 0, value: 0.5, ease: 'linear' },
        { at: 2, value: 1.5, ease: 'linear' },
      ],
    });
    expect(graph).toContain("scale=eval=frame:w='floor(iw*(");
    expect(graph).toContain('min(max(t-1,0),2)');
    expect(graph).toContain("h='floor(ih*(");
    /* The base box is still cut from the clip's own scale (1), not the first key. */
    expect(graph).toContain('pad=320:180:');
  });

  it('emits the shared piecewise table for a custom bezier segment and lets hold win', () => {
    const linear = keyed({
      scale: [
        { at: 0, value: 0.5, ease: 'linear' },
        { at: 2, value: 1.5, ease: 'linear' },
      ],
    });
    const curved = keyed({
      scale: [
        { at: 0, value: 0.5, ease: 'linear' },
        { at: 2, value: 1.5, ease: 'linear', bezier: [0.25, 0.1, 0.4, 1.7] },
      ],
    });
    expect(curved).toContain('scale=eval=frame');
    expect(curved).toContain('max(0,');
    expect(curved).not.toBe(linear);
    /* A hold key keeps its previous value even when a curve is stored on it. */
    const hold = keyed({
      scale: [
        { at: 0, value: 0.5, ease: 'linear' },
        { at: 2, value: 1.5, ease: 'hold' },
      ],
    });
    const holdWithBezier = keyed({
      scale: [
        { at: 0, value: 0.5, ease: 'linear' },
        { at: 2, value: 1.5, ease: 'hold', bezier: [0.25, 0.1, 0.4, 1.7] },
      ],
    });
    expect(holdWithBezier).toBe(hold);
  });

  it('animates position through the overlay expressions', () => {
    const graph = keyed({
      x: [
        { at: 0, value: 0.2, ease: 'linear' },
        { at: 2, value: 0.8, ease: 'linear' },
      ],
      y: [{ at: 0, value: 0.6, ease: 'linear' }],
    });
    expect(graph).toMatch(/overlay=x='main_w\*\(if\(lt\(min\(max\(t-1,0\),2\)/);
    expect(graph).toContain("y='main_h*(0.6)-overlay_h/2'");
  });

  it('animates rotation with a dynamic rotate box sized for the largest angle', () => {
    const graph = keyed({
      rotation: [
        { at: 0, value: 0, ease: 'linear' },
        { at: 1, value: 45, ease: 'linear' },
        { at: 2, value: -15, ease: 'linear' },
      ],
    });
    expect(graph).toMatch(/rotate=angle='\(if\(lt\(min\(max\(t-1,0\),2\)/);
    expect(graph).toContain("ow='rotw(0.785398)'");
    expect(graph).toContain("oh='roth(0.785398)'");
    expect(graph).toContain('c=black@0');
    /* No static rotate remains for the same clip. */
    expect(graph).not.toContain('rotate=0.785398:');
    /* A keyframed angle alone is not a rotation motion, so it stays un-covered. */
    expect(graph).not.toContain('scale=eval=frame');
  });

  it('auto-covers a rotation motion combined with rotation and scale keyframes', () => {
    const graph = keyed(
      {
        rotation: [
          { at: 0, value: 0, ease: 'linear' },
          { at: 2, value: 45, ease: 'linear' },
        ],
      },
      { motion: 'dutch-right' },
    );
    expect(graph).toContain("rotate=angle='((if(");
    expect(graph).toContain("scale=eval=frame:w='floor(iw*(1)*max(1,if(gte((1),1),");
    const scaled = keyed(
      {
        scale: [
          { at: 0, value: 0.5, ease: 'linear' },
          { at: 2, value: 1.5, ease: 'linear' },
        ],
      },
      { motion: 'roll-cw' },
    );
    const zoomed = scaled.slice(scaled.indexOf('scale=eval=frame'));
    expect(zoomed).toContain('max(1,if(gte((');
    expect(zoomed).toContain('1.777778*abs(sin(');
    expect(zoomed).toContain('18*min(max((t-1)/2,0),1)');
    /* The keyframed scale is the live scale input to the cover zoom. */
    expect(zoomed).toContain('if(lt(min(max(t-1,0),2),0),0.5');
  });

  it('animates opacity through the geq alpha plane', () => {
    const graph = keyed({
      opacity: [
        { at: 0, value: 1, ease: 'linear' },
        { at: 2, value: 0.2, ease: 'linear' },
      ],
    });
    expect(graph).toContain("geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(if(lt(min(max(T-1,0),2)");
    expect(graph).not.toContain('colorchannelmixer=aa=');
  });

  it('remaps picture PTS through the speed ramp and trims the integrated source span', () => {
    const ramp = {
      speed: [
        { at: 0, value: 1, ease: 'linear' },
        { at: 2, value: 3, ease: 'linear' },
      ],
    };
    const graph = keyed(ramp);
    /* ∫0..2 (1 + t) dt = 4 source seconds. */
    expect(graph).toContain('trim=start=0:duration=4');
    expect(graph).toContain("setpts='round((");
    expect(graph).toContain('+1)/TB)');
    expect(graph).toContain('sqrt(max(0,');
    expect(graph).not.toContain('setpts=(PTS-STARTPTS)/1+');
  });

  it('cuts ramped sound into retimed chunks and joins them', () => {
    const graph = compile(
      makeProject({
        assets: [{ ...videoAsset, hasAudio: true }],
        tracks: [
          {
            id: 'trk_v1',
            kind: 'video',
            clips: [
              {
                id: 'clp_k',
                assetId: 'ast_a',
                start: 1,
                duration: 2,
                in: 0,
                speed: 1,
                keyframes: {
                  speed: [
                    { at: 0, value: 1, ease: 'linear' },
                    { at: 2, value: 3, ease: 'linear' },
                  ],
                },
              },
            ],
          },
        ],
      }),
      { projectDir: 'C:/p' },
    ).filterComplex;
    expect(graph).toContain('[1:a]asplit=8');
    expect(graph).toContain('atrim=start=0:end=0.28125,asetpts=PTS-STARTPTS,atempo=1.125[ac0_0]');
    expect(graph).toContain('concat=n=8:v=0:a=1[acat0]');
    expect(graph).toContain('[acat0]volume=1,adelay=1000|1000[a0]');
  });

  it('inverts a bezier speed ramp piece by piece and trims the integrated bezier span', () => {
    const curve = [0.42, 0, 0.58, 1] as [number, number, number, number];
    const keys = [
      { at: 0, value: 1, ease: 'linear' as const },
      { at: 2, value: 3, ease: 'linear' as const, bezier: curve },
    ];
    const graph = keyed({ speed: keys });
    const span = speedSourceSpan(1, keys, 0, 2);
    expect(span).toBeGreaterThan(3);
    expect(span).toBeLessThan(5);
    expect(graph).toContain(`trim=start=0:duration=${Number(span.toFixed(6))}`);
    /* The bezier segment inverts as one quadratic per sample-table piece. */
    expect(graph.split('sqrt(max(0,').length - 1).toBeGreaterThan(8);
  });

  it('keeps hold ramps at a constant rate without quadratic pieces', () => {
    const graph = keyed({
      speed: [
        { at: 0, value: 2, ease: 'linear' },
        { at: 2, value: 4, ease: 'hold' },
      ],
    });
    /* The arriving hold key keeps the previous value (2) for the whole stretch: 2 * 2 s = 4 source seconds. */
    expect(graph).toContain('trim=start=0:duration=4');
    expect(graph).not.toContain('sqrt(max(0,');
  });
});

describe('above-text layering', () => {
  type ExtraClip = { aboveText?: boolean; blend?: 'screen' };

  function withText(clip: ExtraClip = {}, extraTracks: Array<{ id: string; kind: 'video'; clips: unknown[] }> = []) {
    return makeProject({
      assets: [videoAsset],
      tracks: [
        ...extraTracks,
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_a', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null, ...clip },
          ],
        },
        caption('Hello'),
      ] as never,
    });
  }

  it('keeps picture layers under the subtitle pass by default', () => {
    const graph = compile(withText(), { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain('[b0]subtitles=');
    expect(graph).toContain('[vsub]null[vout]');
    expect(graph).not.toContain('[vsub][ov0]overlay=');
  });

  it('draws an above-text layer after the subtitle pass', () => {
    const graph = compile(withText({ aboveText: true }), { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain("subtitles='C\\:/p/.xuemint/captions.ass'[vsub]");
    expect(graph).toContain('[vsub][ov0]overlay=');
    expect(graph).toContain('[b0]null[vout]');
    const subAt = graph.indexOf('subtitles=');
    const overAt = graph.indexOf('[vsub][ov0]overlay=');
    expect(subAt).toBeGreaterThanOrEqual(0);
    expect(overAt).toBeGreaterThan(subAt);
  });

  it('puts above-text layers over text while ordinary layers stay under it', () => {
    const graph = compile(
      withText(
        {},
        [
          {
            id: 'trk_v2',
            kind: 'video',
            clips: [
              { id: 'clp_over', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null, aboveText: true },
            ],
          },
        ],
      ),
      { projectDir: 'C:/p' },
    ).filterComplex;
    const underOverlay = graph.indexOf('[ov0]overlay=');
    const subAt = graph.indexOf('subtitles=');
    const overOverlay = graph.indexOf('[vsub][ov1]overlay=');
    expect(underOverlay).toBeGreaterThanOrEqual(0);
    expect(subAt).toBeGreaterThan(underOverlay);
    expect(overOverlay).toBeGreaterThan(subAt);
  });

  it('composites an above-text blend layer after the subtitle pass', () => {
    const under = compile(withText({ blend: 'screen' }), { projectDir: 'C:/p' }).filterComplex;
    expect(under).toContain('[b0]subtitles=');
    expect(under).toContain('[vsub]null[vout]');

    const over = compile(withText({ aboveText: true, blend: 'screen' }), { projectDir: 'C:/p' }).filterComplex;
    expect(over).toContain("subtitles='C\\:/p/.xuemint/captions.ass'[vsub]");
    expect(over).toContain('[vsub]format=gbrp[bg0]');
    expect(over).toContain('[bg0][ov0]blend=all_mode=screen:all_opacity=1[bl0]');
    expect(over).toContain('[b0]null[vout]');
    expect(over.indexOf('subtitles=')).toBeLessThan(over.indexOf('[vsub]format=gbrp[bg0]'));
  });
});

describe('filmLength', () => {
  it('aligns the film length up to whole frames', () => {
    expect(filmLength({ ...twoClipProject, fps: 30 }).duration).toBe(4);
    expect(filmLength(fourAndAHalfSeconds, 30).frames).toBe(135);
    expect(filmLength(fourAndAHalfSeconds, 30).duration).toBe(4.5);
  });

  it('counts a part-used frame as a frame', () => {
    const partial = makeProject({ fps: 3, tracks: [{ id: 'trk_c1', kind: 'caption', clips: [{ id: 'clp_x', assetId: null, start: 0, duration: 1.1, in: 0, speed: 1, volume: 1, text: { value: 'x', align: 'center', fontSize: 48, color: '#FFFFFF' } }] }] });
    expect(filmLength(partial).frames).toBe(4);
    expect(filmLength(partial).duration).toBeCloseTo(1.333333, 5);
  });
});
describe('task 52 fixes (BL1, BL7, BL8, BL13)', () => {
  it('zooms a blend layer with scale keyframes and crops back to the canvas', () => {
    const blended = makeProject({
      assets: [videoAsset],
      tracks: [
        { id: 'trk_bottom', kind: 'video', clips: [{ id: 'clp_b', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null }] },
        {
          id: 'trk_top',
          kind: 'video',
          clips: [
            {
              id: 'clp_t',
              assetId: 'ast_a',
              start: 0,
              duration: 2,
              in: 0,
              speed: 1,
              volume: 1,
              blend: 'screen',
              text: null,
              keyframes: {
                scale: [
                  { at: 0, value: 1, ease: 'linear' },
                  { at: 2, value: 1.5, ease: 'linear' },
                ],
              },
            },
          ],
        },
      ],
    });
    const graph = compile(blended, { projectDir: 'C:/p' }).filterComplex;
    expect(graph).toContain("scale=w='max(2,trunc(iw*(");
    expect(graph).toContain("crop=w='min(iw,320)':h='min(ih,180)':x='(iw-ow)/2':y='(ih-oh)/2'");
    expect(graph).toContain('pad=320:180:(ow-iw)/2:(oh-ih)/2:color=black');
    expect(graph).toContain('blend=all_mode=screen');
  });

  it('renders back easing with the overshoot curve shared with text', () => {
    const graph = compile(
      makeProject({
        assets: [videoAsset],
        tracks: [
          {
            id: 'trk_v1',
            kind: 'video',
            clips: [
              {
                id: 'clp_k',
                assetId: 'ast_a',
                start: 0,
                duration: 2,
                in: 0,
                speed: 1,
                volume: 1,
                text: null,
                keyframes: {
                  scale: [
                    { at: 0, value: 1, ease: 'linear' },
                    { at: 2, value: 1.5, ease: 'back' },
                  ],
                },
              },
            ],
          },
        ],
      }),
      { projectDir: 'C:/p', includeAudio: false },
    ).filterComplex;
    expect(graph).toContain('/0.7*1.1,1.1-0.1*(');
    expect(graph).toContain('/0.3)');
  });

  it('offsets a windowed art sequence by its first cached frame', () => {
    const shapeProject = makeProject({
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_sh',
              assetId: null,
              start: 0.05,
              duration: 4,
              in: 0,
              speed: 1,
              volume: 1,
              text: null,
              shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.5, h: 0.5 } }] },
            },
          ],
        },
      ],
    });
    /* Window at 1.25 s snaps to the 1.2 s frame: the clip head is 1.15 s, the cached sequence
       starts at frame 11 (1.1 s), so the input clock is shifted by 0.05 s. */
    const shapeGraph = compile(shapeProject, {
      projectDir: 'C:/p',
      includeAudio: false,
      shapeFiles: {
        clp_sh: { file: 'C:/p/.xuemint/shapes/clp_sh/frame-%06d.png', animated: true, width: 320, height: 180, duration: 4, firstFrame: 11 },
      },
      window: { start: 1.25, duration: 0.5 },
    });
    expect(shapeGraph.windowStart).toBeCloseTo(1.2, 6);
    expect(shapeGraph.filterComplex).toContain('trim=start=0.05:duration=');

    const sceneProject = parseProject({
      schemaVersion: 1,
      id: 'prj_abc12345',
      name: 'Demo',
      width: 320,
      height: 180,
      fps: 10,
      background: '#0F1F1B',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [videoAsset],
      camera: { enabled: true, z: 1.2 },
      tracks: [
        { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_sc', assetId: 'ast_a', start: 0.05, duration: 4, in: 0, speed: 1, volume: 1, text: null }] },
      ],
    });
    const sceneGraph = compile(sceneProject, {
      projectDir: 'C:/p',
      includeAudio: false,
      sceneFiles: {
        clp_sc: { file: 'C:/p/.xuemint/scene/clp_sc/frame-%06d.png', width: 320, height: 180, duration: 4, firstFrame: 11 },
      },
      window: { start: 1.25, duration: 0.5 },
    });
    expect(sceneGraph.windowStart).toBeCloseTo(1.2, 6);
    expect(sceneGraph.filterComplex).toContain('trim=start=0.05:duration=');
  });

  it('keeps a graded group canvas transparent and limits the group overlay to its span', () => {
    const project = parseProject({
      schemaVersion: 1,
      id: 'prj_abc12345',
      name: 'Demo',
      width: 320,
      height: 180,
      fps: 10,
      background: '#0F1F1B',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [videoAsset],
      groups: [{ id: 'grp_g', name: 'G', grade: { effects: { glow: 0.5, glowRadius: 20, vignette: 0.4 } } }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_a', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null },
            { id: 'clp_g', assetId: 'ast_a', start: 2, duration: 2, in: 0, speed: 1, volume: 1, text: null, groupId: 'grp_g' },
          ],
        },
      ],
    });
    const graph = compile(project, { projectDir: 'C:/p', includeAudio: false }).filterComplex;
    /* The group canvas is split into picture and alpha; the alpha is extracted before the grade
       chain (glow works in gbrp, which has no alpha) and merged back after it. */
    expect(graph).toMatch(/format=rgba,split\[gpre[^\]]*\]\[ga[^\]]*\]/);
    expect(graph).toMatch(/\[ga[^\]]*\]alphaextract\[gax[^\]]*\]/);
    expect(graph).toMatch(/\[goa[^\]]*\]\[gax[^\]]*\]alphamerge\[gom[^\]]*\]/);
    /* Glow keeps the layer's own alpha too. */
    expect(graph).toMatch(/alphaextract\[p[^\]]*x\]/);
    /* The group overlay only runs over the group's span (2..4 s, plus the frame epsilon). */
    expect(graph).toMatch(/\[gom[^\]]*\]overlay=x=0:y=0:enable='between\(t,1\.975,3\.9999\)'/);
  });
});
