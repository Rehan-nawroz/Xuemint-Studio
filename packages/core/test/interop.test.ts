import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { exportEdl, exportFcpxml, exportOtio, importLottie, importSvg, parseSvgPath, timecode } from '../src/interop.js';

const lottie = {
  v: '5.7.4',
  w: 400,
  h: 200,
  fr: 30,
  ip: 0,
  op: 90,
  layers: [
    {
      ty: 4,
      nm: 'shapes',
      ks: { p: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, a: { a: 0, k: [0, 0] } },
      shapes: [
        { ty: 'gr', it: [
          { ty: 'rc', p: { a: 0, k: [100, 100] }, s: { a: 0, k: [80, 40] }, r: { a: 0, k: 10 } },
          { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 } },
          { ty: 'tr', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, a: { a: 0, k: [0, 0] } },
        ] },
        { ty: 'el', p: { a: 0, k: [300, 100] }, s: { a: 0, k: [60, 60] } },
        { ty: 'sh', ks: { a: 0, k: { v: [[10, 10], [50, 10], [50, 50]], i: [[0, 0], [0, 0], [-10, 0]], o: [[0, 0], [10, 0], [0, 0]], c: true } } },
        { ty: 'st', c: { a: 0, k: [0, 0, 1, 1] }, o: { a: 0, k: 100 }, w: { a: 0, k: 4 } },
      ],
    },
    {
      ty: 5,
      nm: 'title',
      ks: { p: { a: 0, k: [200, 100] }, o: { a: 0, k: 100 } },
      t: { d: { k: [{ s: { t: 'Hello Lottie', s: 36, fc: [1, 1, 1] } }] } },
    },
    { ty: 2, nm: 'photo', refId: 'image_0' },
  ],
};

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
  <rect x="10" y="20" width="40" height="20" rx="5" fill="#ff0000"/>
  <circle cx="100" cy="50" r="10" fill="blue" stroke="black" stroke-width="2"/>
  <polygon points="150,10 190,10 170,40" fill="rgb(0, 128, 0)"/>
  <path d="M 10 80 L 50 80 C 60 80 60 95 50 95 Z" fill="none" stroke="#00ff00" stroke-width="3"/>
</svg>`;

describe('BM4 interop: Lottie and SVG import', () => {
  it('imports Lottie shape, solid and text layers and reports skipped layers', () => {
    const imported = importLottie(lottie);
    expect(imported.width).toBe(400);
    expect(imported.height).toBe(200);
    expect(imported.fps).toBe(30);
    expect(imported.duration).toBe(3);
    expect(imported.shapes.length).toBe(3);
    const [rect, ellipse, path] = imported.shapes;
    expect(rect!.kind).toBe('rect');
    expect(rect!.center).toEqual({ x: 0.25, y: 0.5 });
    expect(rect!.size).toEqual({ w: 0.2, h: 0.2 });
    expect(rect!.fill.color).toBe('#FF0000');
    expect(rect!.roundness).toBeCloseTo(0.25, 3);
    expect(ellipse!.kind).toBe('ellipse');
    expect(ellipse!.center).toEqual({ x: 0.75, y: 0.5 });
    expect(path!.kind).toBe('path');
    expect(path!.nodes.length).toBe(3);
    expect(path!.nodes[2]!.in).toEqual({ x: -0.025, y: 0 });
    expect(path!.stroke.enabled).toBe(true);
    expect(path!.stroke.color).toBe('#0000FF');
    expect(imported.texts).toEqual([{ value: 'Hello Lottie', x: 0.5, y: 0.5, fontSize: 36, color: '#FFFFFF' }]);
    expect(imported.skipped).toEqual(['layer photo (type 2)']);
  });

  it('imports SVG rect, circle, polygon and path into canvas fractions', () => {
    const imported = importSvg(svg);
    expect(imported.viewBox).toEqual([0, 0, 200, 100]);
    expect(imported.shapes.length).toBe(4);
    const [rect, circle, polygon, path] = imported.shapes;
    expect(rect!.kind).toBe('rect');
    expect(rect!.center).toEqual({ x: 0.15, y: 0.3 });
    expect(rect!.size).toEqual({ w: 0.2, h: 0.2 });
    expect(rect!.fill.color).toBe('#FF0000');
    expect(rect!.roundness).toBeCloseTo(0.25, 3);
    expect(circle!.kind).toBe('ellipse');
    expect(circle!.center).toEqual({ x: 0.5, y: 0.5 });
    expect(circle!.size).toEqual({ w: 0.1, h: 0.2 });
    expect(circle!.fill.color).toBe('#0000FF');
    expect(circle!.stroke.enabled).toBe(true);
    expect(circle!.stroke.color).toBe('#000000');
    expect(polygon!.kind).toBe('polygon');
    expect(polygon!.points).toEqual([
      { x: 0.75, y: 0.1 },
      { x: 0.95, y: 0.1 },
      { x: 0.85, y: 0.4 },
    ]);
    expect(polygon!.fill.color).toBe('#008000');
    expect(path!.kind).toBe('path');
    expect(path!.closed).toBe(true);
    expect(path!.nodes.length).toBe(3);
    expect(path!.fill.enabled).toBe(false);
    expect(path!.stroke.color).toBe('#00FF00');
    expect(path!.nodes[1]!.out).toEqual({ x: 0.05, y: 0 });
    expect(path!.nodes[2]!.in).toEqual({ x: 0.05, y: 0 });
  });

  it('parses relative and quadratic SVG path commands', () => {
    const ctx = { vbX: 0, vbY: 0, vbW: 100, vbH: 100 };
    const parsed = parseSvgPath('m 10 10 l 20 0 q 10 10 0 20 z', ctx);
    expect(parsed).not.toBeNull();
    expect(parsed!.closed).toBe(true);
    expect(parsed!.nodes.length).toBe(3);
    expect(parsed!.nodes[1]!.x).toBeCloseTo(0.3, 4);
    expect(parsed!.nodes[2]!.y).toBeCloseTo(0.3, 4);
  });
});

describe('BM4 interop: timeline export', () => {
  const project = parseProject({
    schemaVersion: 1,
    id: 'prj_interop1',
    name: 'Interop',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 1920, height: 1080, hasAudio: true },
      { id: 'ast_m', kind: 'audio', path: 'assets/m.m4a', duration: 20, width: null, height: null },
    ],
    compositions: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_1', assetId: 'ast_a', start: 0, duration: 2, in: 1, speed: 1, volume: 1, text: null },
          { id: 'clp_2', assetId: 'ast_a', start: 3, duration: 1.5, in: 4, speed: 1, volume: 1, text: null },
        ],
      },
      {
        id: 'trk_a1',
        kind: 'audio',
        clips: [{ id: 'clp_m', assetId: 'ast_m', start: 0.5, duration: 4, in: 0, speed: 1, volume: 1, text: null }],
      },
    ],
  });

  it('exports FCPXML 1.9 with assets, gaps and clips', () => {
    const xml = exportFcpxml(project);
    expect(xml).toContain('<fcpxml version="1.9">');
    expect(xml).toContain('<format id="r1"');
    expect(xml).toContain('width="1920" height="1080"');
    expect(xml).toContain('src="file://assets/a.mp4"');
    expect(xml).toContain('<gap offset="2s" duration="1s"/>');
    expect(xml).toContain('<asset-clip ref="r2" offset="0s" name="clp_1" start="1s" duration="2s"/>');
    expect(xml).toContain('<asset-clip ref="r3" lane="-1" offset="0.5s" name="clp_m" start="0s" duration="4s"/>');
    expect(xml).toContain('duration="4.5s"');
  });

  it('exports OpenTimelineIO JSON with tracks, clips and source ranges', () => {
    const otio = JSON.parse(exportOtio(project)) as Record<string, any>;
    expect(otio.OTIO_SCHEMA).toBe('Timeline.1');
    expect(otio.name).toBe('Interop');
    expect(otio.tracks.OTIO_SCHEMA).toBe('Stack.1');
    expect(otio.tracks.children.length).toBe(2);
    const video = otio.tracks.children[0];
    expect(video.kind).toBe('Video');
    expect(video.children.length).toBe(2);
    expect(video.children[0].OTIO_SCHEMA).toBe('Clip.1');
    expect(video.children[0].source_range.start_time).toEqual({ OTIO_SCHEMA: 'RationalTime.1', rate: 30, value: 30 });
    expect(video.children[0].media_reference.target_url).toBe('assets/a.mp4');
    expect(otio.tracks.children[1].kind).toBe('Audio');
  });

  it('exports a CMX3600 EDL with timecoded events', () => {
    const edl = exportEdl(project);
    expect(edl).toContain('TITLE: Interop');
    expect(edl).toContain('FCM: NON-DROP FRAME');
    expect(edl).toContain('001  AX       V     C        00:00:01:00 00:00:03:00 00:00:00:00 00:00:02:00');
    expect(edl).toContain('* FROM CLIP NAME: clp_1 (assets/a.mp4)');
    expect(edl).toContain('003  AX       A     C        00:00:00:00 00:00:04:00 00:00:00:15 00:00:04:15');
    expect(timecode(1.5, 30)).toBe('00:00:01:15');
    expect(timecode(3661, 30)).toBe('01:01:01:00');
  });
});
