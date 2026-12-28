import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { EDITOR_NAME, systemPrompt } from '../src/prompt.js';

const project = parseProject({
  schemaVersion: 3,
  id: 'prj_prompt',
  name: 'Prompt test',
  width: 320,
  height: 180,
  fps: 25,
  background: '#0F1F1B',
  tracks: [{ id: 'trk_v1', kind: 'video', clips: [] }],
  assets: [],
  revision: 0,
  updatedAt: new Date(0).toISOString(),
});

describe('systemPrompt', () => {
  it('briefs the editor with a name and a voice, not only the tools', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).toContain(EDITOR_NAME);
    expect(prompt).toContain('cannot see or hear');
    expect(prompt).toContain('Keep replies short');
  });

  it('keeps the film facts and the canvas rule in reach', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 4 });
    expect(prompt).toContain('Revision: 4');
    expect(prompt).toContain('canvas_read');
    expect(prompt).toContain('Xuemint Studio');
  });

  it('spells out the ripple rule so a cut never leaves black', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).toContain('must close it');
    expect(prompt).toContain('treat that as the truth');
  });

  it('keeps the rules even when the cut list has to shrink', () => {
    /* Three hundred clips: the timeline yields to the tail, never the other way round. */
    const clips = Array.from({ length: 300 }, (_unused, index) => ({
      id: `clp_${String(index).padStart(3, '0')}`,
      assetId: 'ast_a',
      start: index * 4,
      duration: 4,
      in: 0,
    }));
    const crowded = parseProject({
      ...project,
      tracks: [{ id: 'trk_v1', kind: 'video', clips }],
    });
    const prompt = systemPrompt({ project: crowded, dir: 'trip', revision: 0 });
    expect(prompt).toContain('timeline truncated');
    expect(prompt).toContain('canvas_read');
    expect(prompt).toContain('Finish in film terms');
  });

  it('leaves the skill playbook out until a skill is chosen', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).not.toContain('Integration promo video');
    expect(prompt).not.toContain('motion_stage');
    expect(prompt).not.toContain('Skill:');
  });

  it('briefs the integration promo method when the skill is active, with the tools it needs', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0, skill: 'integration-promo' });
    expect(prompt).toContain('Skill: integration-promo — Integration promo video');
    expect(prompt).toContain('Active skill — Integration promo video');
    expect(prompt).toContain('directory_inspect');
    expect(prompt).toContain('web_read');
    expect(prompt).toContain('motion_stage');
    expect(prompt).toContain('motion_init');
    expect(prompt).toContain('motion_write');
    expect(prompt).toContain('motion_render');
    expect(prompt).toContain('motion_score');
    expect(prompt).toContain('film_inspect');
    expect(prompt).toContain('Instrument Serif');
    expect(prompt).toContain('project_render');
    expect(prompt).toContain('Shot list for the person');
    expect(prompt).toContain('pixel-wave');
    expect(prompt).toContain('accent');
  });

  it('keeps the editor rules and the skill playbook when a skill turn has a crowded cut list', () => {
    const clips = Array.from({ length: 300 }, (_unused, index) => ({
      id: `clp_${String(index).padStart(3, '0')}`,
      assetId: 'ast_a',
      start: index * 4,
      duration: 4,
      in: 0,
    }));
    const crowded = parseProject({ ...project, tracks: [{ id: 'trk_v1', kind: 'video', clips }] });
    const prompt = systemPrompt({ project: crowded, dir: 'trip', revision: 0, skill: 'integration-promo' });
    expect(prompt).toContain('timeline truncated');
    expect(prompt).toContain('Finish in film terms');
    expect(prompt).toContain('Active skill — Integration promo video');
    expect(prompt).toContain('project_render');
  });

  it('briefs keyframes and speed ramps and marks animated clips in the cut list', () => {
    const keyed = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_k',
              assetId: 'ast_a',
              start: 0,
              duration: 4,
              in: 0,
              keyframes: {
                scale: [{ at: 0, value: 1 }, { at: 2, value: 1.4 }],
                speed: [{ at: 0, value: 1 }, { at: 4, value: 2 }],
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: keyed, dir: 'trip', revision: 0 });
    expect(prompt).toContain('clip.update keyframes');
    expect(prompt).toContain('speed ramp');
    expect(prompt).toContain('clp_k 0.00→4.00 in 0.00 keys scale(2),speed(2)');
  });

  it('briefs invert and the selective colour key and shows them on the clip line', () => {
    const keyed = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_k',
              assetId: 'ast_a',
              start: 0,
              duration: 4,
              in: 0,
              invert: 0.5,
              selective: { target: '#0000ff', hue: -120, saturation: 0.2, region: { shape: 'rect' } },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: keyed, dir: 'trip', revision: 0 });
    expect(prompt).toContain('selective colour key');
    expect(prompt).toContain('invert (0..1)');
    expect(prompt).toContain('clp_k 0.00→4.00 in 0.00 invert 0.50 key #0000ff hue -120 sat 0.2 region');
  });

  it('briefs frame bars and shows them on the clip line only when set', () => {
    const barred = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_b',
              assetId: 'ast_a',
              start: 0,
              duration: 4,
              in: 0,
              bars: { top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#FFFFFF' },
            },
            { id: 'clp_p', assetId: 'ast_a', start: 4, duration: 2, in: 0 },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: barred, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Frame bars');
    expect(prompt).toContain('bars {top,right,bottom,left,color}');
    expect(prompt).toContain('clp_b 0.00→4.00 in 0.00 bars 0.12/0.00/0.12/0.00 #ffffff');
    expect(prompt).toContain('clp_p 4.00→6.00 in 0.00\n');
  });

  it('briefs clip masks and marks masked clips in the cut list only when set', () => {
    const masked = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_m',
              assetId: 'ast_a',
              start: 0,
              duration: 4,
              in: 0,
              masks: [{ x: 0.6, y: 0.8, width: 0.4, height: 0.15, mode: 'blur' }],
            },
            { id: 'clp_clean', assetId: 'ast_a', start: 4, duration: 2, in: 0 },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: masked, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Masks');
    expect(prompt).toContain('blur|paint|pixelate');
    expect(prompt).toContain('clp_m 0.00→4.00 in 0.00 masks 1\n');
    expect(prompt).toContain('clp_clean 4.00→6.00 in 0.00\n');
  });

  it('briefs shape masks (rotoscoping) and marks masked clips in the cut list only when set', () => {
    const masked = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_r',
              assetId: 'ast_a',
              start: 0,
              duration: 4,
              in: 0,
              mask: [{ shape: 'ellipse', points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }], mode: 'hide' }],
            },
            { id: 'clp_clean', assetId: 'ast_a', start: 4, duration: 2, in: 0 },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: masked, dir: 'trip', revision: 0 });
    expect(prompt).toContain('shape masks (roto)');
    expect(prompt).toContain('hide|show|blur|paint|inpaint');
    expect(prompt).toContain('keyframes [{at,points,ease?}]');
    expect(prompt).toContain('clp_r 0.00→4.00 in 0.00 mask 1\n');
    expect(prompt).toContain('clp_clean 4.00→6.00 in 0.00\n');
  });

  it('briefs asset prep: trim and reframe at import, plus retry guidance for downloads', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Asset prep');
    expect(prompt).toContain('trim {start,end,duration}');
    expect(prompt).toContain('reframe {aspect');
    expect(prompt).toContain('403/format unavailable');
    expect(prompt).toContain('subtitles on 429');
    expect(prompt).toContain('subtitles give dialogue timing');
  });

  it('briefs above-text layering and marks only the clips set above text', () => {
    const layered = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_over', assetId: 'ast_a', start: 0, duration: 4, in: 0, aboveText: true },
            { id: 'clp_under', assetId: 'ast_a', start: 4, duration: 2, in: 0 },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: layered, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Above text');
    expect(prompt).toContain('aboveText true');
    expect(prompt).toContain('clp_over 0.00→4.00 in 0.00 above text\n');
    expect(prompt).toContain('clp_under 4.00→6.00 in 0.00\n');
  });

  it('briefs adjustment layers and marks only adjustment clips in the cut list', () => {
    const layered = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_adj', start: 0, duration: 4, adjustment: true, invert: 0.5 },
            { id: 'clp_plain', assetId: 'ast_a', start: 4, duration: 2, in: 0 },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: layered, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Adjustment layer');
    expect(prompt).toContain('adjustment true');
    expect(prompt).toContain('adjustment false');
    expect(prompt).toContain('every layer below');
    expect(prompt).toContain('clp_adj 0.00→4.00 in 0.00 invert 0.50 adjustment');
    expect(prompt).toContain('clp_plain 4.00→6.00 in 0.00\n');
  });

  it('briefs text extras and fonts and marks styled text in the cut list', () => {
    const styled = parseProject({
      ...project,
      fonts: [{ id: 'fnt_a', family: 'Zmpct', path: 'fonts/fnt_a.ttf', sha256: 'a'.repeat(64) }],
      tracks: [
        {
          id: 'trk_c',
          kind: 'caption',
          clips: [
            {
              id: 'clp_c',
              start: 0,
              duration: 2,
              text: {
                value: 'Hello',
                runs: [{ start: 0, end: 5, bold: true }],
                fill: 'gradient',
                fillColor2: '#00FF00',
                fillAngle: 90,
                reveal: 'words',
                revealInterval: 0.2,
                highlightColor: '#FF0000',
                curve: 24,
                align: 'center',
                fontSize: 32,
                color: '#FFFFFF',
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: styled, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Text extras');
    expect(prompt).toContain('font_import');
    expect(prompt).toContain('highlightColor for karaoke');
    expect(prompt).toContain('curve -180..180');
    expect(prompt).toContain('typewriter, karaoke, sway, iris, diagonal, blinds, clock, split, curtain');
    expect(prompt).toContain('glow/glowColor/glowStrength');
    expect(prompt).toContain('exitAnimation/exitDuration');
    expect(prompt).toContain('text-* (212 looks');
    expect(prompt).toContain('Fonts: Zmpct');
    expect(prompt).toContain(
      'clp_c 0.00→2.00 in 0.00 "Hello" runs 1 gradient #00FF00 90 reveal words 0.2 curve 24 highlight #FF0000',
    );
  });

  it('briefs variable-font axis values and notes them in the cut list', () => {
    const variable = parseProject({
      ...project,
      fonts: [
        {
          id: 'fnt_v',
          family: 'VarProbe',
          path: 'fonts/fnt_v.ttf',
          sha256: 'a'.repeat(64),
          axes: [{ tag: 'wght', min: 100, default: 400, max: 900, name: 'Weight' }],
        },
      ],
      tracks: [
        {
          id: 'trk_c',
          kind: 'caption',
          clips: [
            {
              id: 'clp_v',
              start: 0,
              duration: 2,
              text: { value: 'Var', fontFamily: 'VarProbe', fontVariations: [{ axis: 'wght', value: 700 }, { axis: 'wdth', value: 80 }] },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: variable, dir: 'trip', revision: 0 });
    expect(prompt).toContain('fontVariations [{axis,value}] <=8');
    expect(prompt).toContain('Fonts: VarProbe');
    expect(prompt).toContain('var wght700,wdth80');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs composable text animators and notes them in the cut list', () => {
    const animated = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_c',
          kind: 'caption',
          clips: [
            {
              id: 'clp_a',
              start: 0,
              duration: 2,
              text: {
                value: 'AB CD',
                animators: [
                  { property: 'opacity', from: 0, to: 1, selector: { type: 'chars', end: 50 } },
                  { property: 'x', from: 0, to: 40, selector: { type: 'words', start: 50 } },
                ],
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: animated, dir: 'trip', revision: 0 });
    expect(prompt).toContain('animators [{property, from, to, selector {type range|chars|words|lines, start, end, offset, advanced}}] <=16');
    expect(prompt).toContain('clp_a 0.00→2.00 in 0.00 "AB CD" animators 2');
  });

  it('briefs the A19 text effects and marks them in the cut list', () => {
    const fx = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_c',
          kind: 'caption',
          clips: [
            {
              id: 'clp_fx',
              start: 0,
              duration: 2,
              text: {
                value: 'NEON',
                glow: 8,
                glowColor: '#FF2D95',
                glowStrength: 0.9,
                outline2Width: 3,
                outline2Color: '#00FFFF',
                frame: 'dashed',
                frameColor: '#FFFFFF',
                frameWidth: 4,
                framePadding: 16,
                extrude: 6,
                extrudeAngle: 30,
                extrudeColor: '#111111',
                rgbSplit: 5,
                rgbAngle: 10,
                texture: 'grunge',
                textureStrength: 0.6,
                motionBlur: 12,
                motionBlurAngle: 15,
                shadowLayers: 3,
                shadowBlur: 2,
                textBlend: 'screen',
                easing: 'back',
                exitAnimation: 'glitch',
                exitDuration: 0.4,
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: fx, dir: 'trip', revision: 0 });
    expect(prompt).toContain(
      'clp_fx 0.00→2.00 in 0.00 "NEON" glow 8 #FF2D95 0.9 outline2 3 #00FFFF frame dashed #FFFFFF 4/16 extrude 6 30 #111111 rgbSplit 5 10 texture grunge 0.6 motionBlur 12 15 shadows 3 blur 2 textBlend screen easing back exit glitch 0.4',
    );
  });

  it('briefs the advanced grade and LUTs and marks a graded clip in the cut list', () => {
    const graded = parseProject({
      ...project,
      luts: [{ id: 'lut_a', name: 'Teal', path: 'luts/lut_a.cube', size: 2, sha256: 'a'.repeat(64) }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_g',
              assetId: 'ast_a',
              start: 0,
              duration: 4,
              in: 0,
              grade: {
                exposure: 1.2,
                vibrance: 0.4,
                curves: { master: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
                hsl: { red: { saturation: -0.4 } },
                split: { shadows: '#001122', highlights: '#ffaa00', amount: 0.5 },
                lut: { id: 'lut_a', intensity: 0.8 },
                effects: { vignette: 0.5, grain: 0.2, glow: 0.3, glowRadius: 15, sharpen: 0.4 },
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: graded, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Grade extras');
    expect(prompt).toContain('lut_import/lut_remove');
    expect(prompt).toContain('LUTs: lut_a Teal');
    expect(prompt).toContain(
      'clp_g 0.00→4.00 in 0.00 grade exp 1.2 vib 0.4 curves master(2) hsl red 0/-0.4/0 split #001122/#ffaa00 0.5 b0 lut lut_a 0.8 fx vignette 0.5 grain 0.2 glow 0.3@15 sharpen 0.4',
    );
    expect(systemPrompt({ project, dir: 'trip', revision: 0 })).not.toContain(' grade ');
  });

  it('briefs sound extras and marks EQ, pitch, ducking and volume keys in the cut list', () => {
    const voiced = parseProject({
      ...project,
      assets: [
        { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
      ],
      tracks: [
        { id: 'trk_v1', kind: 'video', clips: [] },
        {
          id: 'trk_music',
          kind: 'audio',
          clips: [
            {
              id: 'clp_m',
              assetId: 'ast_v',
              start: 0,
              duration: 4,
              in: 0,
              eq: { low: 6, mid: -3, high: 2 },
              pitch: 4,
              duck: { by: 'trk_voice', amount: 10 },
              keyframes: { volume: [{ at: 0, value: 0.2 }, { at: 4, value: 1.5 }] },
            },
            {
              id: 'clp_fx',
              assetId: 'ast_v',
              start: 4,
              duration: 2,
              in: 0,
              reverb: { send: 0.5, decay: 2, predelay: 20 },
              compressor: { threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 },
              multiband: { lowHz: 200, highHz: 4000, low: { ratio: 4 }, mid: { ratio: 3 }, high: { ratio: 2 } },
            },
          ],
        },
        { id: 'trk_voice', kind: 'audio', clips: [] },
      ],
    });
    const prompt = systemPrompt({ project: voiced, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Sound extras');
    expect(prompt).toContain('duck {by: trackId');
    expect(prompt).toContain('reverb {send, decay, predelay}');
    expect(prompt).toContain('compressor {threshold, ratio, attack, release, makeup}');
    expect(prompt).toContain('multiband {lowHz, highHz, low/mid/high {threshold, ratio, makeup}}');
    expect(prompt).toContain('keys volume(2) eq 6/-3/2 pitch 4 duck by trk_voice 10dB');
    expect(prompt).toContain('clp_fx 4.00→6.00 in 0.00 reverb 0.5/2s comp -18/4 multiband 200/4000 4/3/2');
  });

  it('briefs the sound library and the master compressor', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).toContain('library_list {q, kind, tag, category, bpm, bpmMin, bpmMax}');
    expect(prompt).toContain('library_import {project, id}');
    expect(prompt).toContain('masterGain (dB -40..24), compressor {threshold, ratio, attack, release, makeup}');
  });

  it('briefs same-track overlapping clips as legal', () => {
    const overlapped = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_a', assetId: 'ast_a', start: 0, duration: 4, in: 0 },
            { id: 'clp_b', assetId: 'ast_a', start: 2, duration: 2, in: 0 },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: overlapped, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Clips on one track may overlap');
    expect(prompt).toContain('later-starting clip draws on top');
    expect(prompt).toContain('clp_a 0.00→4.00 in 0.00');
    expect(prompt).toContain('clp_b 2.00→4.00 in 0.00');
  });

  it('briefs mattes and subject-reveal and notes a clip matte in the timeline', () => {
    const film = parseProject({
      ...project,
      assets: [{ id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 320, height: 180 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_src', assetId: 'ast_a', start: 0, duration: 2 },
            { id: 'clp_tgt', assetId: 'ast_a', start: 0, duration: 2, matte: { clipId: 'clp_src', mode: 'luma' } },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Mattes: clip.update matte');
    expect(prompt).toContain('subject-reveal');
    expect(prompt).toContain('matte→clp_src luma');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs vector shape layers and notes a shape clip on the cut line', () => {
    const film = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_shape',
              assetId: null,
              start: 0,
              duration: 2,
              shape: {
                shapes: [
                  { kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 } },
                  { kind: 'ellipse', center: { x: 0.5, y: 0.5 }, size: { w: 0.2, h: 0.2 } },
                ],
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Shapes: clip.add shape');
    expect(prompt).toContain('clip.setShape replaces');
    expect(prompt).toContain('clp_shape 0.00→2.00 in 0.00 shape rect+ellipse');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs null objects and parenting and notes them on the cut line', () => {
    const film = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_null', nullObject: true, start: 0, duration: 2, x: 0.3 },
            { id: 'clp_child', assetId: 'ast_a', start: 0, duration: 2, parentId: 'clp_null' },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Parenting: clip.add nullObject true');
    expect(prompt).toContain('null object');
    expect(prompt).toContain('parent→clp_null');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs layer groups and notes the group on the cut line', () => {
    const film = parseProject({
      ...project,
      groups: [{ id: 'grp_rig', name: 'Rig', x: 0.1, scale: 1.2 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_child', assetId: 'ast_a', start: 0, duration: 2, groupId: 'grp_rig' }],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Groups: group.add');
    expect(prompt).toContain('group grp_rig');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('keeps a typical multi-clip cut list whole and truncates a crowded one on a line break', () => {
    const clips = Array.from({ length: 12 }, (_unused, index) => ({
      id: `clp_${String(index).padStart(2, '0')}`,
      assetId: 'ast_a',
      start: index * 2,
      duration: 2,
      in: 0,
    }));
    const film = parseProject({ ...project, tracks: [{ id: 'trk_v1', kind: 'video', clips }] });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt.length).toBeLessThanOrEqual(8500);
    expect(prompt).not.toContain('timeline truncated');
    for (const clip of clips) expect(prompt).toContain(`${clip.id} ${clip.start.toFixed(2)}→${(clip.start + clip.duration).toFixed(2)} in 0.00`);

    const crowded = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: Array.from({ length: 300 }, (_unused, index) => ({
            id: `clp_${String(index).padStart(3, '0')}`,
            assetId: 'ast_a',
            start: index * 4,
            duration: 4,
            in: 0,
          })),
        },
      ],
    });
    const trimmed = systemPrompt({ project: crowded, dir: 'trip', revision: 0 });
    expect(trimmed).toContain('timeline truncated');
    /* Every kept clip line is complete: an id followed by its full range. */
    const lines = trimmed.split('\n').filter((line) => /^\s+clp_\d{3} /.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line.trim()).toMatch(/^clp_\d{3} \d+\.\d{2}→\d+\.\d{2} in \d+\.\d{2}$/);
  });

  it('briefs the two-call rebuild: timeline_clear then one project_apply', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).toContain('timeline_clear');
    expect(prompt).toContain('Rebuild in 2 calls');
    expect(prompt).toContain('project_apply');
  });

  it('briefs the single-frame preview tool', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).toContain('project_still');
    expect(prompt).toContain('Preview one frame without rendering');
  });

  it('briefs beat detection so cuts can snap to the music', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).toContain('audio_beats');
    expect(prompt).toContain('beatInterval');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs property links and notes linked properties on the cut and group lines', () => {
    const film = parseProject({
      ...project,
      groups: [{ id: 'grp_rig', name: 'Rig' }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_child', assetId: 'ast_a', start: 0, duration: 2, groupId: 'grp_rig' }],
        },
      ],
      links: [
        { id: 'lnk_w', target: { kind: 'clip', clipId: 'clp_child', property: 'x' }, source: { kind: 'wiggle', frequency: 2, amplitude: 0.05, seed: 1 } },
        { id: 'lnk_g', target: { kind: 'group', groupId: 'grp_rig', property: 'opacity' }, source: { kind: 'ramp', from: 0.2, to: 0.8, start: 0, end: 2 } },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Links: link.add');
    expect(prompt).toContain('Links: lnk_w clp_child.x ← wiggle 2Hz ±0.05 seed 1');
    expect(prompt).toContain('lnk_g grp_rig.opacity ← ramp 0.2→0.8 0→2s');
    expect(prompt).toContain('link x');
    expect(prompt).toContain('link opacity');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs audio-driven links and stored audio analysis', () => {
    const film = parseProject({
      ...project,
      assets: [
        { id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 4, width: 320, height: 180 },
        { id: 'ast_music', kind: 'audio', path: 'assets/music.wav', duration: 4, width: 1, height: 1 },
      ],
      tracks: [
        { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 2 }] },
        { id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_music', assetId: 'ast_music', start: 0, duration: 4 }] },
      ],
      audio: [{ assetId: 'ast_music', bpm: 120, beatInterval: 0.5, beats: [0.25, 0.75], onsets: [0.25], energy: { start: 0, hop: 0.05, values: [0, 1] } }],
      links: [{ id: 'lnk_pulse', target: { kind: 'clip', clipId: 'clp_a', property: 'scale' }, source: { kind: 'audio', clipId: 'clp_music', feature: 'beat' } }],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('{kind:"audio", clipId, feature:"beat"|"onset"|"energy"');
    expect(prompt).toContain('store:true (needs asset)');
    expect(prompt).toContain('Links: lnk_pulse clp_a.scale ← audio clp_music beat decay 0.2s');
    expect(prompt).toContain('link scale');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs counter and data-driven links and lists the project data table', () => {
    const counterFilm = parseProject({
      ...project,
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 2 }] }],
      links: [
        { id: 'lnk_c', target: { kind: 'clip', clipId: 'clp_a', property: 'scale' }, source: { kind: 'counter', from: 0, to: 100, start: 0, end: 2, step: 10, ease: 'ease-out' } },
      ],
    });
    const counterPrompt = systemPrompt({ project: counterFilm, dir: 'trip', revision: 0 });
    expect(counterPrompt).toContain('{kind:"wiggle"|"loop"|"oscillate"|"ramp"|"random"|"counter"|"data"');
    expect(counterPrompt).toContain('Links: lnk_c clp_a.scale ← counter 0→100 0→2s step 10 ease-out');
    expect(counterPrompt.length).toBeLessThanOrEqual(8500);

    const dataFilm = parseProject({
      ...project,
      data: [{ key: 'levels', values: [0.2, 0.8, 0.5, 1, 0.3, 0.6, 0.9, 0.4, 0.7] }],
      tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 2 }] }],
      links: [
        { id: 'lnk_d', target: { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, source: { kind: 'data', key: 'levels', hold: 0.5, loop: true } },
      ],
    });
    const dataPrompt = systemPrompt({ project: dataFilm, dir: 'trip', revision: 0 });
    expect(dataPrompt).toContain('Links: lnk_d clp_a.opacity ← data levels hold 0.5s loop');
    expect(dataPrompt).toContain('Data: levels [0.2, 0.8, 0.5, 1, 0.3, 0.6, +3 more]');
    expect(dataPrompt.length).toBeLessThanOrEqual(8500);
  });

  it('ignores an unknown skill id instead of guessing a playbook', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0, skill: 'made-up' as never });
    expect(prompt).not.toContain('Active skill');
    expect(prompt).not.toContain('Skill:');
  
  });

  it('briefs the 2.5D camera, lights and depth and notes them in the cut list', () => {
    const film = parseProject({
      ...project,
      camera: { enabled: true, x: 0.4, aperture: 0.5, keys: [{ at: 0, x: 0.2 }, { at: 2, x: 0.8 }] },
      lights: [{ id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFD0A0', intensity: 1.5, radius: 3 }],
      assets: [{ id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 320, height: 180 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_3d', assetId: 'ast_a', start: 0, duration: 2, z: 0.5, rotateY: 20 }],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('camera.set {enabled');
    expect(prompt).toContain('light.add {x, y, z, color, intensity, radius} <=4');
    expect(prompt).toContain('Camera: on at 0.4,0.5 focus 1 aperture 0.5 keys 2; lights key 0.5,0.5,1 #FFD0A0 i1.5 r3');
    expect(prompt).toContain('clp_3d 0.00→2.00 in 0.00 z 0.5 tilt 0/20');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('notes managed colour only when it differs from the neutral sRGB pipeline', () => {
    expect(systemPrompt({ project, dir: 'trip', revision: 0 })).not.toContain('Color:');
    const film = parseProject({
      ...project,
      color: { workingSpace: 'acescg', output: 'hdr10', float: true, hdr: { maxCll: 2000, maxFall: 500 } },
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Color: working acescg → output hdr10, float, MaxCLL 2000/500');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('notes proxy media only when the project uses proxies', () => {
    expect(systemPrompt({ project, dir: 'trip', revision: 0 })).not.toContain('Proxies:');
    const proxied = parseProject({ ...project, proxies: true });
    const prompt = systemPrompt({ project: proxied, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Proxies: on');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs 3D model layers and notes a model clip on the cut line', () => {
    const film = parseProject({
      ...project,
      assets: [
        { id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 320, height: 180 },
        { id: 'ast_m', kind: 'model', path: 'assets/ast_m.obj', duration: null, width: null, height: null },
      ],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_m', assetId: 'ast_m', start: 0, duration: 2, model: { yaw: 45, pitch: 10, roll: 0, size: 0.6 } }],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Models: asset_import .obj/.gltf/.glb');
    expect(prompt).toContain('clip.setModel replaces');
    expect(prompt).toContain('clp_m 0.00→2.00 in 0.00 model 45/10/0');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs particle layers and notes a particle clip on the cut line', () => {
    const film = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_p', assetId: null, start: 0, duration: 2, particles: { preset: 'snow' } }],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Particles: clip.add particles {preset dust|sparks|snow|confetti|smoke|trail|crowd');
    expect(prompt).toContain('clip.setParticles replaces');
    expect(prompt).toContain('clp_p 0.00→2.00 in 0.00 particles snow x140');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs motion tracking and notes track links on the cut line', () => {
    const film = parseProject({
      ...project,
      assets: [{ id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 320, height: 180 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_a', assetId: 'ast_a', start: 0, duration: 2 }],
        },
      ],
      motionTracks: [
        {
          id: 'mtr_1',
          name: 'Point 1',
          kind: 'point',
          assetId: 'ast_a',
          start: 0,
          duration: 2,
          region: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
          samples: [
            { at: 0, x: 0.5, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
            { at: 2, x: 0.7, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
          ],
        },
      ],
      links: [
        {
          id: 'lnk_t',
          target: { kind: 'clip', clipId: 'clp_a', property: 'x' },
          source: { kind: 'track', trackId: 'mtr_1', property: 'x' },
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Tracking: track {clipId, kind point|planar|face|camera');
    expect(prompt).toContain('{kind:"track", trackId, property}');
    expect(prompt).toContain('Links: lnk_t clp_a.x ← track Point 1 x');
    expect(prompt).toContain('clp_a 0.00→2.00 in 0.00 track x');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs warp stabilisation and notes a stabilised clip on its cut line', () => {
    const film = parseProject({
      ...project,
      assets: [{ id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 320, height: 180 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_a',
              assetId: 'ast_a',
              start: 0,
              duration: 2,
              stabilize: {
                smoothness: 0.5,
                crop: 0.1,
                method: 'similarity',
                rollingShutter: 0.5,
                path: [
                  { at: 0, x: 0.02, y: 0, scale: 1.25, rotation: 0, shear: 0 },
                  { at: 2, x: -0.02, y: 0, scale: 1.25, rotation: 0, shear: 0 },
                ],
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Stabilise: stabilize {clipId, smoothness, crop, method position|similarity, rollingShutter}');
    expect(prompt).toContain('stabilize.remove clears');
    expect(prompt).toContain('clp_a 0.00→2.00 in 0.00 stabilize similarity smooth 0.5 crop 0.1 rs 0.5');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs automatic subject isolation and notes it in the cut list', () => {
    const film = parseProject({
      ...project,
      assets: [{ id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 320, height: 180 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_a',
              assetId: 'ast_a',
              start: 0,
              duration: 2,
              subject: {
                seed: { x: 0.5, y: 0.5 },
                tolerance: 0.2,
                feather: 0.03,
                edgeSnap: 0.6,
                mode: 'hide',
                points: 4,
                sampleCount: 2,
                coverage: 0.16,
                maskId: 'subject',
                path: [
                  { at: 0, points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.3 }, { x: 0.7, y: 0.7 }, { x: 0.3, y: 0.7 }] },
                  { at: 1, points: [{ x: 0.35, y: 0.3 }, { x: 0.75, y: 0.3 }, { x: 0.75, y: 0.7 }, { x: 0.35, y: 0.7 }] },
                ],
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Subject: subject {clipId, seed?, tolerance, feather, edgeSnap, mode show|hide}');
    expect(prompt).toContain('subject.remove clears');
    expect(prompt).toContain('clp_a 0.00→2.00 in 0.00 subject hide 2 samples 16%');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs the control-point warp and notes it in the cut list', () => {
    const film = parseProject({
      ...project,
      assets: [{ id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 320, height: 180 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_a',
              assetId: 'ast_a',
              start: 0,
              duration: 2,
              warp: {
                pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.6, y: 0.5 }] }],
                mesh: { cols: 3, rows: 3, points: [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }, { x: 0.5, y: 1 }, { x: 1, y: 1 }], keyframes: [] },
                liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.2, strength: 0.5, dx: 0.1, dy: 0, keyframes: [] }],
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Warp: warp {clipId, pins [{x,y,keyframes [{at,x,y}]}], mesh {cols,rows,points,keyframes}, liquify [{mode push|pinch|bulge|twirl,x,y,radius,strength,dx,dy}]}');
    expect(prompt).toContain('warp.remove clears');
    expect(prompt).toContain('clp_a 0.00→2.00 in 0.00 warp pins 1 mesh 3x3 liquify 1');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs the VFX plug-in host and notes plugin effects on the cut line', () => {
    const film = parseProject({
      ...project,
      assets: [{ id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 320, height: 180 }],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_a',
              assetId: 'ast_a',
              start: 0,
              duration: 2,
              pluginEffects: [{ plugin: 'acme.fx', effect: 'red-gain', strength: 0.5, params: { gain: 2 } }],
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Plugins: vfx_list, pluginEffects');
    expect(prompt).toContain('clp_a 0.00→2.00 in 0.00 plugin acme.fx/red-gain x0.5 gain=2');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs templates and notes template instances on the cut line', () => {
    const film = parseProject({
      ...project,
      compositions: [
        {
          id: 'cmp_title',
          name: 'Title',
          tracks: [
            {
              id: 'trk_title',
              kind: 'video',
              clips: [{ id: 'clp_title', start: 0, duration: 2, text: { value: 'Title', color: '#FFFFFF', fontSize: 64 } }],
            },
          ],
        },
      ],
      templates: [
        {
          id: 'tpl_title',
          name: 'Title package',
          compId: 'cmp_title',
          properties: [
            { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' }, default: 'Title' },
            { id: 'accent', label: 'Accent', target: { clipId: 'clp_title', property: 'textColor' }, default: '#FFCC00' },
          ],
        },
      ],
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_inst', compId: 'cmp_title', start: 0, duration: 2, templateValues: { title: 'Hello', accent: '#00FF00' } },
            { id: 'clp_plain', compId: 'cmp_title', start: 2, duration: 2 },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('Templates: template.add {name, comp, properties [{id, label, target {clipId, property}}]}; clip.add/update templateValues.');
    expect(prompt).toContain('Templates: tpl_title "Title package" comp cmp_title [title, accent]');
    expect(prompt).toContain('clp_inst 0.00→2.00 in 0.00 template Title package [title=Hello, accent=#00FF00]');
    expect(prompt).toContain('clp_plain 2.00→4.00 in 0.00 template Title package\n');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs shutter-angle motion blur and notes it on the cut line', () => {
    const film = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_shutter', assetId: 'ast_a', start: 0, duration: 2, shutterAngle: 180 },
            { id: 'clp_custom', assetId: 'ast_a', start: 2, duration: 2, shutterAngle: 180, shutterSamples: 12, shutterPhase: 0 },
            { id: 'clp_plain', assetId: 'ast_a', start: 4, duration: 2 },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('shutterAngle 0..360 (0 off), shutterSamples 2..16, shutterPhase -360..360.');
    expect(prompt).toContain('clp_shutter 0.00→2.00 in 0.00 shutter 180°');
    expect(prompt).toContain('clp_custom 2.00→4.00 in 0.00 shutter 180° x12 0°');
    expect(prompt).toContain('clp_plain 4.00→6.00 in 0.00\n');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('briefs bezier speed ramps and the ramp presets and notes the speed keys on the cut line', () => {
    const film = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_ramp',
              assetId: 'ast_a',
              start: 0,
              duration: 2,
              keyframes: {
                speed: [
                  { at: 0, value: 1, ease: 'linear' },
                  { at: 2, value: 4, ease: 'linear', bezier: [0.42, 0, 0.58, 1] },
                ],
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt).toContain('A speed track is a speed ramp (bezier ok): picture+sound retime.');
    expect(prompt).toContain('template-*, ramp-*.');
    expect(prompt).toContain('clp_ramp 0.00→2.00 in 0.00 keys speed(2)');
    expect(prompt.length).toBeLessThanOrEqual(8500);
  });

  it('keeps every clip and asset of a feature-rich film in the prompt with a compact cut list', () => {
    const clips = Array.from({ length: 132 }, (_unused, index) => ({
      id: `clp_${String(index).padStart(3, '0')}`,
      assetId: 'ast_a',
      start: Number((index * 0.117).toFixed(3)),
      duration: 0.117,
      in: 0,
      ...(index % 4 === 0
        ? { effects: [{ id: 'rgb-split', strength: 0.6 }], grade: { exposure: 0.1, effects: { vignette: 0.3, grain: 0.06, glow: 0.24, glowRadius: 18 } } }
        : {}),
      ...(index % 5 === 0 ? { keyframes: { scale: [{ at: 0, value: 1, ease: 'linear' }, { at: 0.1, value: 1.2, ease: 'back' }] } } : {}),
    }));
    const assets = Array.from({ length: 31 }, (_unused, index) => ({
      id: `ast_${String(index).padStart(2, '0')}`,
      kind: index % 3 === 0 ? 'audio' : 'video',
      path: `assets/ast_${String(index).padStart(2, '0')}.${index % 3 === 0 ? 'wav' : 'mp4'}`,
      duration: 10,
      width: index % 3 === 0 ? null : 320,
      height: index % 3 === 0 ? null : 180,
    }));
    const film = parseProject({
      ...project,
      assets,
      tracks: [{ id: 'trk_v1', kind: 'video', clips }],
    });
    const prompt = systemPrompt({ project: film, dir: 'trip', revision: 0 });
    expect(prompt.length).toBeLessThanOrEqual(14000);
    expect(prompt).toContain('- (compact cut: details on project_read)');
    expect(prompt).not.toContain('timeline truncated');
    for (const clip of clips) expect(prompt).toContain(`${clip.id} ${clip.start.toFixed(2)}→${(clip.start + clip.duration).toFixed(2)} in 0.00`);
    expect(prompt).toContain('Assets:\n- ast_00');
    expect(prompt).toContain('- +19 more');
    /* The playbook and rules stay whole. */
    expect(prompt).toContain('Editing playbook:');
    expect(prompt).toContain('Finish in film terms');
  });
});
