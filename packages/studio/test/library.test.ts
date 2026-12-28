import { afterEach, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

let studio: Boot;

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
});

describe('the free library', () => {
  it('lists and filters its seed pack', async () => {
    studio = await boot();
    const all = await call(studio, 'GET', 'api/library');
    expect(all.status).toBe(200);
    expect(all.body.items).toHaveLength(58);
    const images = await call(studio, 'GET', 'api/library?kind=image');
    expect(images.body.items).toHaveLength(12);
    const dune = await call(studio, 'GET', 'api/library?q=dune');
    expect(dune.body.items.map((item: { id: string }) => item.id)).toEqual(['morning-dune']);
    expect(dune.body.items[0]).toMatchObject({ license: 'CC0-1.0', orientation: 'landscape', tags: ['background', 'warm', 'sand'] });
  });

  it('carries tagged SFX and music items searchable by tag, category and BPM', async () => {
    studio = await boot();
    const audio = await call(studio, 'GET', 'api/library?kind=audio');
    expect(audio.body.items).toHaveLength(40);
    const whooshes = await call(studio, 'GET', 'api/library?tag=whoosh');
    expect(whooshes.body.items.map((item: { id: string }) => item.id).sort()).toEqual(['whoosh-deep', 'whoosh-fast', 'whoosh-rise', 'whoosh-soft']);
    const impacts = await call(studio, 'GET', 'api/library?category=impact');
    expect(impacts.body.items.map((item: { id: string }) => item.id)).toEqual(['impact-sub', 'impact-punch', 'impact-metal', 'hit-snap', 'boom-cinematic', 'drop-bass']);
    const ambience = await call(studio, 'GET', 'api/library?category=ambience');
    expect(ambience.body.items.map((item: { id: string }) => item.id)).toEqual(['ambience-rain', 'ambience-wind', 'ambience-fire', 'ambience-thunder', 'ambience-room', 'ambience-city']);
    const drums = await call(studio, 'GET', 'api/library?category=drums');
    expect(drums.body.items.map((item: { id: string; bpm: number; loop: boolean }) => `${item.id}:${item.bpm}:${item.loop}`)).toEqual(['drums-90:90:true', 'drums-100:100:true', 'drums-120:120:true', 'drums-128:128:true', 'drums-140:140:true']);
    const at120 = await call(studio, 'GET', 'api/library?bpm=120');
    expect(at120.body.items.map((item: { id: string }) => item.id)).toEqual(['drums-120', 'bed-kinetic-120']);
    const range = await call(studio, 'GET', 'api/library?bpmMin=100&bpmMax=130');
    expect(range.body.items.map((item: { id: string }) => item.id)).toEqual(['drums-100', 'drums-120', 'drums-128', 'bed-kinetic-120', 'bed-lofi-100']);
    const music = await call(studio, 'GET', 'api/library?category=music');
    expect(music.body.items.map((item: { id: string }) => item.id)).toEqual(['bed-warm-90', 'bed-kinetic-120', 'bed-cinematic-80', 'bed-lofi-100']);
    const search = await call(studio, 'GET', 'api/library?q=thunder');
    expect(search.body.items.map((item: { id: string }) => item.id)).toEqual(['ambience-thunder']);
    const foley = await call(studio, 'GET', 'api/library?tag=foley');
    expect(foley.body.items).toHaveLength(7);
    const sfx = audio.body.items.find((item: { id: string }) => item.id === 'whoosh-soft');
    expect(sfx).toMatchObject({ category: 'whoosh', tags: ['whoosh', 'sweep', 'transition'], bpm: null, loop: false, duration: 0.9 });
  });

  it('previews a byte range', async () => {
    studio = await boot();
    const response = await fetch(`${studio.studio.url}api/library/sea-glass/file`, {
      headers: { cookie: studio.cookie, range: 'bytes=0-7' },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('content-range')).toMatch(/^bytes 0-7\/\d+$/);
    expect((await response.arrayBuffer()).byteLength).toBe(8);
  });

  it('imports one copy and reports a duplicate without another revision', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const first = await call(studio, 'POST', 'api/projects/trip/library/morning-dune');
    expect(first.status).toBe(201);
    expect(first.body.asset).toMatchObject({ origin: 'library', license: 'CC0-1.0', credit: 'Xuemint Studio seed pack' });
    const again = await call(studio, 'POST', 'api/projects/trip/library/morning-dune');
    expect(again.body.asset.id).toBe(first.body.asset.id);
    const project = await call(studio, 'GET', 'api/projects/trip');
    expect(project.body.project.assets).toHaveLength(1);
    expect(project.body.project.revision).toBe(1);
  });

  it('imports a tagged SFX item as an audio asset', async () => {
    studio = await boot();
    await createProject(studio, 'Sfx');
    const imported = await call(studio, 'POST', 'api/projects/sfx/library/drums-120');
    expect(imported.status).toBe(201);
    expect(imported.body.asset).toMatchObject({ kind: 'audio', origin: 'library', duration: 4 });
  });
});
