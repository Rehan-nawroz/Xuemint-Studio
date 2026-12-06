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
    expect(all.body.items).toHaveLength(24);
    const images = await call(studio, 'GET', 'api/library?kind=image');
    expect(images.body.items).toHaveLength(12);
    const dune = await call(studio, 'GET', 'api/library?q=dune');
    expect(dune.body.items.map((item: { id: string }) => item.id)).toEqual(['morning-dune']);
    expect(dune.body.items[0]).toMatchObject({ license: 'CC0-1.0', orientation: 'landscape' });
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
});