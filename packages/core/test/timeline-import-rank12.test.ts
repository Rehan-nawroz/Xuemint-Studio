import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { exportAaf } from '../src/aaf.js';
import { writeCfb } from '../src/cfb.js';
import { exportEdl, exportFcpxml, exportOtio } from '../src/interop.js';
import { exportOmf } from '../src/omf.js';
import {
  importAaf,
  importEdl,
  importFcpxml,
  importOmf,
  importOtio,
  importTimeline,
  timelineImportOps,
  type TimelineImport,
} from '../src/timeline-import.js';

function editProject() {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_rank12',
    name: 'Rank 12',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_a', kind: 'video', path: 'assets/a.mp4', duration: 10, width: 1920, height: 1080, hasAudio: true },
      { id: 'ast_m', kind: 'audio', path: 'assets/m.wav', duration: 20, width: null, height: null },
    ],
    compositions: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        name: 'Video 1',
        clips: [
          { id: 'clp_1', assetId: 'ast_a', start: 0, duration: 2, in: 1, speed: 1, volume: 1, text: null },
          { id: 'clp_2', assetId: 'ast_a', start: 3, duration: 1, in: 4, speed: 2, volume: 1, text: null },
        ],
      },
      {
        id: 'trk_a1',
        kind: 'audio',
        name: 'Audio 1',
        clips: [{ id: 'clp_m', assetId: 'ast_m', start: 0.5, duration: 4, in: 0, speed: 1, volume: 1, text: null }],
      },
    ],
  });
}

describe('rank 12 timeline import: FCPXML', () => {
  it('round-trips the FCPXML 1.9 export with gaps, lanes and source ranges', () => {
    const imported = importFcpxml(exportFcpxml(editProject()));
    expect(imported.format).toBe('fcpxml');
    expect(imported.name).toBe('Rank 12');
    expect(imported.width).toBe(1920);
    expect(imported.height).toBe(1080);
    expect(imported.fps).toBe(30);
    expect(imported.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    const video = imported.tracks[0]!;
    expect(video.clips.length).toBe(2);
    expect(video.clips[0]).toMatchObject({ name: 'clp_1', path: 'assets/a.mp4', kind: 'video', start: 0, duration: 2, in: 1 });
    expect(video.clips[1]).toMatchObject({ name: 'clp_2', path: 'assets/a.mp4', start: 3, duration: 1, in: 4 });
    const audio = imported.tracks[1]!;
    expect(audio.clips.length).toBe(1);
    expect(audio.clips[0]).toMatchObject({ name: 'clp_m', path: 'assets/m.wav', kind: 'audio', start: 0.5, duration: 4, in: 0 });
  });

  it('reads rational time values, audio assets and unknown asset warnings', () => {
    const xml = `<?xml version="1.0"?>
<fcpxml version="1.9">
  <resources>
    <format id="r1" frameDuration="100/2500s" width="1280" height="720"/>
    <asset id="r2" src="file:///C:/media/shot%20one.mov" hasVideo="0" hasAudio="1" duration="10s"/>
  </resources>
  <library><event name="Event"><project name="Clip"><sequence format="r1" duration="3s">
    <spine>
      <gap offset="0s" duration="0.5s"/>
      <asset-clip ref="r2" offset="0.5s" duration="1s" start="2s" lane="-1" name="voice"/>
      <asset-clip ref="r9" offset="2s" duration="1s" name="lost"/>
    </spine>
  </sequence></project></event></library>
</fcpxml>`;
    const imported = importFcpxml(xml);
    expect(imported.fps).toBe(25);
    expect(imported.width).toBe(1280);
    expect(imported.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    const lost = imported.tracks[0]!.clips[0]!;
    expect(lost).toMatchObject({ name: 'lost', path: null, kind: 'video', start: 2, duration: 1 });
    const clip = imported.tracks[1]!.clips[0]!;
    expect(clip).toMatchObject({ name: 'voice', kind: 'audio', start: 0.5, duration: 1, in: 2 });
    expect(clip.path).toMatch(/C:\/media\/shot one\.mov$/);
    expect(imported.warnings.some((warning) => warning.includes('unknown asset r9'))).toBe(true);
  });

  it('rejects XML entities, excessive nesting and malformed documents', () => {
    expect(() => importFcpxml('<!DOCTYPE fcpxml [<!ENTITY x "boom">]><fcpxml/>')).toThrow(/entity declarations/i);
    const deep = `<fcpxml>${'<a>'.repeat(260)}${'</a>'.repeat(260)}</fcpxml>`;
    expect(() => importFcpxml(deep)).toThrow(/nesting exceeds 256/);
    expect(() => importFcpxml('<fcpxml><sequence></fcpxml>')).toThrow(/unexpected closing tag/i);
    expect(() => importFcpxml('<fcpxml/>')).toThrow(/no <sequence>/i);
  });
});

describe('rank 12 timeline import: OTIO', () => {
  it('round-trips the OpenTimelineIO JSON export with clip metadata', () => {
    const imported = importOtio(exportOtio(editProject()));
    expect(imported.format).toBe('otio');
    expect(imported.name).toBe('Rank 12');
    expect(imported.width).toBe(1920);
    expect(imported.height).toBe(1080);
    expect(imported.fps).toBe(30);
    expect(imported.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    const video = imported.tracks[0]!;
    expect(video.clips[0]).toMatchObject({ name: 'clp_1', path: 'assets/a.mp4', start: 0, duration: 2, in: 1, speed: 1, volume: 1 });
    expect(video.clips[1]).toMatchObject({ name: 'clp_2', start: 3, duration: 1, in: 4, speed: 2 });
    const audio = imported.tracks[1]!;
    expect(audio.clips[0]).toMatchObject({ name: 'clp_m', path: 'assets/m.wav', start: 0.5, duration: 4, kind: 'audio' });
  });

  it('reads gaps, file URLs and missing references without xuemint metadata', () => {
    const timeline = {
      OTIO_SCHEMA: 'Timeline.1',
      name: 'Plain OTIO',
      global_start_time: { OTIO_SCHEMA: 'RationalTime.1', rate: 24, value: 0 },
      metadata: { xuemint: { width: 640, height: 360 } },
      tracks: {
        OTIO_SCHEMA: 'Stack.1',
        children: [
          {
            OTIO_SCHEMA: 'Track.1',
            name: 'V1',
            kind: 'Video',
            children: [
              { OTIO_SCHEMA: 'Gap.1', source_range: { OTIO_SCHEMA: 'TimeRange.1', start_time: { rate: 24, value: 0 }, duration: { rate: 24, value: 24 } } },
              {
                OTIO_SCHEMA: 'Clip.1',
                name: 'shot',
                source_range: { OTIO_SCHEMA: 'TimeRange.1', start_time: { rate: 24, value: 12 }, duration: { rate: 24, value: 48 } },
                media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: 'file:///tmp/a%20b.mov' },
              },
              {
                OTIO_SCHEMA: 'Clip.1',
                name: 'title card',
                source_range: { OTIO_SCHEMA: 'TimeRange.1', start_time: { rate: 24, value: 0 }, duration: { rate: 24, value: 24 } },
                media_reference: { OTIO_SCHEMA: 'MissingReference.1' },
              },
            ],
          },
        ],
      },
    };
    const imported = importOtio(timeline);
    expect(imported.fps).toBe(24);
    expect(imported.width).toBe(640);
    const clips = imported.tracks[0]!.clips;
    expect(clips.length).toBe(2);
    expect(clips[0]).toMatchObject({ name: 'shot', path: '/tmp/a b.mov', start: 1, duration: 2, in: 0.5, speed: 1, volume: 1 });
    expect(clips[1]).toMatchObject({ name: 'title card', path: null, start: 3, duration: 1 });
  });

  it('rejects invalid JSON, non-timeline roots and excessive nesting', () => {
    expect(() => importOtio('{bad')).toThrow(/not valid JSON/);
    expect(() => importOtio('{"OTIO_SCHEMA":"Clip.1"}')).toThrow(/not a Timeline/);
    let nested: Record<string, unknown> = { OTIO_SCHEMA: 'Timeline.1', tracks: { OTIO_SCHEMA: 'Stack.1', children: [] } };
    for (let i = 0; i < 260; i += 1) nested = { value: nested };
    expect(() => importOtio(nested)).toThrow(/nesting exceeds 256/);
  });
});

describe('rank 12 timeline import: EDL', () => {
  it('round-trips the CMX3600 EDL export including speed and clip names', () => {
    const imported = importEdl(exportEdl(editProject()), { fps: 30 });
    expect(imported.format).toBe('edl');
    expect(imported.name).toBe('Rank 12');
    expect(imported.fps).toBe(30);
    expect(imported.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    const video = imported.tracks[0]!;
    expect(video.clips.length).toBe(2);
    expect(video.clips[0]).toMatchObject({ name: 'clp_1', path: 'assets/a.mp4', kind: 'video', start: 0, duration: 2, in: 1, speed: 1 });
    expect(video.clips[1]).toMatchObject({ name: 'clp_2', path: 'assets/a.mp4', start: 3, duration: 1, in: 4 });
    expect(video.clips[1]!.speed).toBeCloseTo(2, 3);
    const audio = imported.tracks[0]!.clips.length === 2 ? imported.tracks[1]! : null;
    expect(audio).not.toBeNull();
    expect(audio!.clips[0]).toMatchObject({ name: 'clp_m', path: 'assets/m.wav', kind: 'audio', start: 0.5, duration: 4, in: 0 });
  });

  it('reads hand-written events, channels, comments and warns about transitions and drop-frame', () => {
    const edl = `TITLE: Hand EDL
FCM: DROP FRAME
001  AX       V     C        00:00:01:00 00:00:03:00 00:00:00:00 00:00:02:00
* FROM CLIP NAME: opening (media/open.mov)
002  AX       A2    D        00:00:00:00 00:00:02:00 00:00:02:00 00:00:04:00
* FROM CLIP: score
003  AX       V     C        00:00:00:00 00:00:01:00 00:00:04:00 00:00:05:00
`;
    const imported = importEdl(edl, { fps: 25 });
    expect(imported.name).toBe('Hand EDL');
    expect(imported.tracks.map((track) => `${track.kind}:${track.name}`)).toEqual(['video:Video', 'audio:Audio A2']);
    expect(imported.tracks[0]!.clips[0]).toMatchObject({ name: 'opening', path: 'media/open.mov', start: 0, duration: 2, in: 1 });
    expect(imported.tracks[0]!.clips[1]).toMatchObject({ name: 'clip 3', path: null, start: 4, duration: 1 });
    expect(imported.tracks[1]!.clips[0]).toMatchObject({ name: 'score', path: null, kind: 'audio', start: 2, duration: 2 });
    expect(imported.warnings.some((warning) => warning.includes('drop-frame'))).toBe(true);
    expect(imported.warnings.some((warning) => warning.includes('transition D'))).toBe(true);
  });

  it('rejects empty or malformed EDL input', () => {
    expect(() => importEdl('TITLE: Nothing\n')).toThrow(/no CMX3600 events/);
    expect(() => importEdl('not an edl at all')).toThrow(/no CMX3600 events/);
    expect(() => importEdl('TITLE: Bad\n001 AX V C 00:00:00:00', { fps: 30 })).toThrow(/no CMX3600 events/);
  });
});

describe('rank 12 timeline import: AAF', () => {
  it('round-trips the AAF Edit Protocol export through the compound file and properties', () => {
    const bytes = exportAaf(editProject(), { now: new Date('2026-01-02T03:04:05Z') });
    const imported = importAaf(bytes);
    expect(imported.format).toBe('aaf');
    expect(imported.name).toBe('Rank 12');
    expect(imported.width).toBe(1920);
    expect(imported.height).toBe(1080);
    expect(imported.fps).toBe(30);
    expect(imported.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    const video = imported.tracks[0]!;
    expect(video.name).toBe('Video 1');
    expect(video.clips.length).toBe(2);
    expect(video.clips[0]).toMatchObject({ name: 'a.mp4', path: 'assets/a.mp4', kind: 'video', start: 0, duration: 2, in: 1 });
    expect(video.clips[1]).toMatchObject({ name: 'a.mp4', path: 'assets/a.mp4', start: 3, duration: 1, in: 4 });
    const audio = imported.tracks[1]!;
    expect(audio.name).toBe('Audio 1');
    expect(audio.clips[0]).toMatchObject({ name: 'm.wav', path: 'assets/m.wav', kind: 'audio', start: 0.5, duration: 4, in: 0 });
  });

  it('rejects non-compound bytes and compound files without a composition mob', () => {
    expect(() => importAaf(Uint8Array.of(1, 2, 3, 4))).toThrow(/not a compound file/i);
    const empty = writeCfb({ name: 'Root Entry', kind: 'root', children: [] }, 3);
    expect(() => importAaf(empty)).toThrow(/no composition mob/i);
  });
});

describe('rank 12 timeline import: OMF', () => {
  it('round-trips the OMF 2.0 Bento export with clip offsets and gain effects', () => {
    const project = parseProject({
      schemaVersion: 4,
      id: 'prj_rank12_omf',
      name: 'Audio Post',
      width: 1920,
      height: 1080,
      fps: 30,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [{ id: 'ast_audio', kind: 'audio', path: 'assets/voice.wav', duration: 4, width: null, height: null, hasAudio: true }],
      compositions: [],
      tracks: [
        {
          id: 'trk_a1',
          kind: 'audio',
          name: 'Dialogue',
          clips: [
            { id: 'clp_1', assetId: 'ast_audio', start: 0, duration: 2, in: 0.5, speed: 1, volume: 1, text: null },
            { id: 'clp_2', assetId: 'ast_audio', start: 3, duration: 1, in: 0, speed: 1, volume: 0.5, text: null },
          ],
        },
      ],
    });
    const imported = importOmf(exportOmf(project));
    expect(imported.format).toBe('omf');
    expect(imported.name).toBe('Audio Post');
    expect(imported.fps).toBe(30);
    expect(imported.tracks.length).toBe(1);
    const track = imported.tracks[0]!;
    expect(track.kind).toBe('audio');
    expect(track.name).toBe('Dialogue');
    expect(track.clips.length).toBe(2);
    expect(track.clips[0]).toMatchObject({ name: 'voice.wav', path: 'assets/voice.wav', kind: 'audio', start: 0, duration: 2, in: 0.5 });
    expect(track.clips[0]!.volume).toBeCloseTo(1, 4);
    expect(track.clips[1]!.start).toBeCloseTo(3, 4);
    expect(track.clips[1]!.duration).toBeCloseTo(1, 4);
    expect(track.clips[1]!.volume).toBeCloseTo(0.5, 4);
  });

  it('rejects bytes without a Bento label', () => {
    expect(() => importOmf(Uint8Array.of(1, 2, 3, 4))).toThrow(/no Bento label/i);
  });
});

describe('rank 12 timeline import: dispatch and placement ops', () => {
  it('dispatches by format from bytes', () => {
    const project = editProject();
    expect(importTimeline(new TextEncoder().encode(exportFcpxml(project)), 'fcpxml').format).toBe('fcpxml');
    expect(importTimeline(new TextEncoder().encode(exportOtio(project)), 'otio').format).toBe('otio');
    expect(importTimeline(new TextEncoder().encode(exportEdl(project)), 'edl', { fps: 30 }).format).toBe('edl');
    expect(importTimeline(exportAaf(project), 'aaf').format).toBe('aaf');
  });

  it('plans track.add and clip.add ops, skips missing media and clamps speed and volume', async () => {
    const imported: TimelineImport = {
      format: 'otio',
      name: 'Plan',
      width: 1920,
      height: 1080,
      fps: 30,
      warnings: [],
      tracks: [
        {
          name: 'Picture',
          kind: 'video',
          clips: [
            { name: 'ok', path: 'assets/a.mp4', kind: 'video', start: 1, duration: 2, in: 0.5, speed: 250, volume: 9 },
            { name: 'missing', path: 'assets/gone.mp4', kind: 'video', start: 4, duration: 1, in: 0, speed: 1, volume: 1 },
          ],
        },
        {
          name: 'Empty',
          kind: 'audio',
          clips: [{ name: 'also missing', path: 'assets/gone.mp4', kind: 'audio', start: 0, duration: 1, in: 0, speed: 1, volume: 1 }],
        },
        {
          name: 'Sound',
          kind: 'audio',
          clips: [{ name: 'no path', path: null, kind: 'audio', start: 0, duration: 1, in: 0, speed: 1, volume: 1 }],
        },
      ],
    };
    const plan = await timelineImportOps(imported, {
      at: 2,
      resolveAsset: async (path) => (path === 'assets/a.mp4' ? 'ast_a' : null),
    });
    expect(plan.missing).toEqual(['assets/gone.mp4']);
    expect(plan.warnings.some((warning) => warning.includes('missing media: assets/gone.mp4'))).toBe(true);
    expect(plan.warnings.some((warning) => warning.includes('no media path'))).toBe(true);
    expect(plan.trackIds.length).toBe(1);
    expect(plan.clipIds.length).toBe(1);
    expect(plan.ops.map((op) => op.op)).toEqual(['track.add', 'clip.add']);
    expect(plan.ops[0]!.args).toMatchObject({ id: plan.trackIds[0], kind: 'video', name: 'Picture' });
    expect(plan.ops[1]!.args).toMatchObject({
      id: plan.clipIds[0],
      trackId: plan.trackIds[0],
      assetId: 'ast_a',
      start: 3,
      duration: 2,
      in: 0.5,
      speed: 100,
      volume: 4,
    });
  });
});
