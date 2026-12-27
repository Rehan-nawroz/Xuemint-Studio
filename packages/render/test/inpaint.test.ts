import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { compile, inpaintMasksOf } from '../src/index.js';

function projectWith(mask: unknown[]): ReturnType<typeof parseProject> {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_inpaint',
    name: 'Inpaint',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0000ff',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 2, width: 320, height: 180 }],
    tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 2, in: 0, mask }] }],
  });
}

const INPAINT = {
  shape: 'rect',
  points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }],
  feather: 0,
  mode: 'inpaint',
  inpaintRadius: 0.2,
};
const HIDE = {
  shape: 'rect',
  points: [{ x: 0, y: 0 }, { x: 0.1, y: 0.1 }],
  feather: 0,
  mode: 'hide',
};

describe('A39 content-aware fill wiring', () => {
  it('collects only the inpaint masks with opacity', () => {
    const project = projectWith([INPAINT, HIDE, { ...INPAINT, opacity: 0 }]);
    const clip = project.tracks[0]!.clips[0]!;
    const masks = inpaintMasksOf(clip);
    expect(masks).toHaveLength(1);
    expect(masks[0]!.mode).toBe('inpaint');
    expect(masks[0]!.inpaintRadius).toBe(0.2);
    expect(inpaintMasksOf(projectWith([HIDE]).tracks[0]!.clips[0]!)).toEqual([]);
  });

  it('reads the inpaint sequence as the clip picture and skips the inpaint roto', () => {
    const project = projectWith([INPAINT]);
    const graph = compile(project, {
      projectDir: '/tmp/xuemint-inpaint-test',
      fps: 10,
      inpaintFiles: { clp_a: { file: '/tmp/xuemint-inpaint-test/.xuemint/inpaint/clp_a/frame-%06d.png', width: 320, height: 180, duration: 2 } },
    });
    expect(graph.inputs.join(' ')).toContain('-framerate 10 -start_number 1 -i');
    expect(graph.inputs.join(' ')).toContain('inpaint/clp_a/frame-%06d.png');
    expect(graph.filterComplex).not.toContain('geq=lum=');
  });

  it('keeps the other roto masks on an inpainted clip', () => {
    const project = projectWith([INPAINT, HIDE]);
    const graph = compile(project, {
      projectDir: '/tmp/xuemint-inpaint-test',
      fps: 10,
      inpaintFiles: { clp_a: { file: '/tmp/xuemint-inpaint-test/.xuemint/inpaint/clp_a/frame-%06d.png', width: 320, height: 180, duration: 2 } },
    });
    expect(graph.filterComplex).toContain('geq=lum=');
    expect(graph.filterComplex).toContain('alphaextract');
  });

  it('leaves a plain clip on its own asset', () => {
    const project = projectWith([HIDE]);
    const graph = compile(project, { projectDir: '/tmp/xuemint-inpaint-test', fps: 10 });
    expect(graph.inputs.join(' ')).not.toContain('inpaint/');
    expect(graph.filterComplex).toContain('geq=lum=');
  });
});
