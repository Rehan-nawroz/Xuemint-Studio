import { afterEach, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

let studio: Boot;

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
});

const SRT = '1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nBye\n';

describe('subtitle routes', () => {
  it('replaces the caption track clips and keeps its style', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const added = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [
        { op: 'track.add', args: { id: 'trk_cap', kind: 'caption' } },
        { op: 'clip.add', args: { trackId: 'trk_cap', start: 0, duration: 1, text: { value: 'Old' } } },
        { op: 'track.update', args: { trackId: 'trk_cap', caption: { fontSize: 60 } } },
      ],
    });
    expect(added.status).toBe(200);
    const imported = await call(studio, 'POST', 'api/projects/trip/subtitles', { format: 'srt', text: SRT });
    expect(imported.status).toBe(200);
    const caption = imported.body.project.tracks.find((track: { kind: string }) => track.kind === 'caption');
    expect(caption.caption.fontSize).toBe(60);
    expect(caption.clips.map((clip: { text: { value: string } }) => clip.text.value)).toEqual(['Hello', 'Bye']);
    expect(caption.clips.map((clip: { start: number }) => clip.start)).toEqual([1, 3]);
  });

  it('exports SRT and VTT', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    await call(studio, 'POST', 'api/projects/trip/subtitles/import', { format: 'srt', text: SRT });
    const srt = await call(studio, 'GET', 'api/projects/trip/subtitles?format=srt');
    expect(srt.status).toBe(200);
    expect(srt.text).toMatch(/00:00:01,000 --> 00:00:02,000/);
    const vtt = await call(studio, 'GET', 'api/projects/trip/subtitles?format=vtt');
    expect(vtt.text).toMatch(/^WEBVTT/);
  });
});
