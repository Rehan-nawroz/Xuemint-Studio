// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseProject, type JobEvent, type Project } from '@xuemint/schema';
import { StudioError } from '../src/api/client.js';
import { BrowserStudioApi } from '../src/web/api.js';
import { BrowserJobs } from '../src/web/export.js';
import { compositeLayers, loadKernel } from '../src/web/kernel.js';
import { MediaCache } from '../src/web/media.js';
import { BrowserProjectStore, type StorageLike } from '../src/web/store.js';
import { filmSeconds, visibleLayers } from '../src/web/timeline.js';

function fakeStorage(): StorageLike & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

function project(): Project {
  return parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_web',
    name: 'Web',
    width: 64,
    height: 36,
    fps: 10,
    background: '#000000',
    assets: [{ id: 'ast_red', kind: 'image', path: 'assets/red.png', duration: 2, width: 64, height: 36 }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1, in: 0 }] }],
  });
}

describe('BM13 browser build: in-browser project store', () => {
  it('creates, edits, undoes, redoes and persists projects in browser storage', () => {
    const storage = fakeStorage();
    const store = new BrowserProjectStore({ storage, now: () => new Date('2026-01-02T03:04:05Z') });
    const summary = store.create({ name: 'My Film', width: 640, height: 360, fps: 25 });
    expect(summary.dir).toBe('my-film');
    expect(summary.name).toBe('My Film');
    expect(summary.tracks).toBe(2);
    expect(store.list()).toHaveLength(1);
    const second = store.create({ name: 'My Film' });
    expect(second.dir).toBe('my-film-2');

    const applied = store.apply('my-film', [{ op: 'marker.add', args: { time: 1, name: 'cue' } }], 0);
    expect(applied.project.revision).toBe(1);
    expect(applied.project.markers).toHaveLength(1);
    expect(applied.history[0]?.ops).toEqual([{ op: 'marker.add' }]);
    expect(() => store.apply('my-film', [{ op: 'marker.add', args: { time: 2 } }], 0)).toThrow(/revision 0/);

    const undone = store.undo('my-film');
    expect(undone.project.revision).toBe(2);
    expect(undone.project.markers).toHaveLength(0);
    const redone = store.redo('my-film');
    expect(redone.project.revision).toBe(3);
    expect(redone.project.markers).toHaveLength(1);
    expect(() => store.redo('my-film')).toThrow(/Nothing in this project can be redone/);

    const reopened = new BrowserProjectStore({ storage });
    expect(reopened.list().map((entry) => entry.dir).sort()).toEqual(['my-film', 'my-film-2']);
    expect(reopened.get('my-film').markers).toHaveLength(1);
    reopened.delete('my-film-2');
    expect(reopened.list()).toHaveLength(1);
  });

  it('imports uploaded assets as revisions and keeps the storyboard board', () => {
    const store = new BrowserProjectStore({ storage: fakeStorage() });
    store.create({ name: 'Uploads' });
    const asset = store.importAsset('uploads', { name: 'card.png', mime: 'image/png', bytes: new Uint8Array([1, 2, 3]) });
    expect(asset.kind).toBe('image');
    expect(asset.path).toBe(`assets/${asset.id}.png`);
    expect(store.get('uploads').assets).toHaveLength(1);
    expect(store.get('uploads').revision).toBe(1);
    const board = store.board('uploads');
    expect(board.revision).toBe(0);
    const saved = store.saveBoard('uploads', { ...board, revision: 0 }, 0);
    expect(saved.revision).toBe(1);
    expect(() => store.saveBoard('uploads', board, 0)).toThrow(/revision 0/);
  });
});

describe('BM13 browser build: Studio API adapter', () => {
  it('serves the editor endpoints from the in-browser store', async () => {
    const api = new BrowserStudioApi({ storage: fakeStorage(), now: () => new Date('2026-01-02T03:04:05Z') });
    const created = await api.post<{ project: { dir: string } }>('api/projects', { name: 'Browser Film', width: 640, height: 360, fps: 25 });
    const dir = created.project.dir;
    expect(dir).toBe('browser-film');
    expect((await api.get<{ projects: Array<{ dir: string }> }>('api/projects')).projects).toHaveLength(1);
    const payload = await api.get<{ project: Project; history: unknown[] }>(`api/projects/${encodeURIComponent(dir)}`);
    expect(payload.project.name).toBe('Browser Film');
    const edited = await api.post<{ project: Project }>(`api/projects/${encodeURIComponent(dir)}/ops`, { ops: [{ op: 'marker.add', args: { time: 2, name: 'beat' } }], baseRevision: 0 });
    expect(edited.project.markers).toHaveLength(1);
    const undone = await api.post<{ project: Project }>(`api/projects/${encodeURIComponent(dir)}/undo`, {});
    expect(undone.project.markers).toHaveLength(0);
    const redone = await api.post<{ project: Project }>(`api/projects/${encodeURIComponent(dir)}/redo`, {});
    expect(redone.project.markers).toHaveLength(1);
    await expect(api.post(`api/projects/${encodeURIComponent(dir)}/ops`, { ops: [{ op: 'marker.add', args: { time: 3 } }], baseRevision: 0 })).rejects.toMatchObject({ code: 'STALE_REVISION', status: 409 });

    const uploaded = await api.put<{ asset: { id: string; kind: string } }>(`api/projects/${encodeURIComponent(dir)}/assets?name=card.png`, new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    expect(uploaded.asset.kind).toBe('image');
    expect(api.media.get(dir, uploaded.asset.id)).toBeInstanceOf(Blob);

    expect(await api.get('api/settings')).toMatchObject({ settings: { approveDestructive: false } });
    expect(await api.get('api/providers')).toEqual({ providers: [] });
    expect(await api.get('api/plugins')).toEqual({ plugins: [] });
    expect(await api.get('api/plugin-catalog')).toMatchObject({ offline: true, plugins: [] });
    expect(await api.get('api/stock')).toEqual({ configured: false });
    expect(await api.get('api/cloud')).toEqual({ providers: [] });
    expect(await api.get('api/library')).toEqual({ items: [] });
    expect(await api.get(`api/projects/${encodeURIComponent(dir)}/cache`)).toEqual({ stills: { count: 0 }, renders: { count: 0 } });
    expect(await api.get('api/jobs')).toEqual({ jobs: [] });
    await expect(api.get('api/unknown')).rejects.toBeInstanceOf(StudioError);
    await api.del(`api/projects/${encodeURIComponent(dir)}`);
    expect((await api.get<{ projects: unknown[] }>('api/projects')).projects).toHaveLength(0);
  });

  it('streams render job events through the SSE adapter', async () => {
    const jobs = new BrowserJobs({
      render: async (_project, _dir, _media, _options, onEvent, signal) => {
        onEvent({ type: 'progress', frame: 1, outTime: 0 });
        if (signal.aborted) throw new Error('cancelled');
        onEvent({ type: 'progress', frame: 2, outTime: 0.1 });
        return { path: 'film.webm', duration: 0.2, frames: 2 };
      },
    });
    const api = new BrowserStudioApi({ storage: fakeStorage(), jobs });
    const created = await api.post<{ project: { dir: string } }>('api/projects', { name: 'Jobs' });
    const dir = created.project.dir;
    const started = await api.post<{ jobId: string }>(`api/projects/${encodeURIComponent(dir)}/renders`, { format: 'webm' });
    const events: JobEvent[] = [];
    const stop = api.sse<JobEvent>(`api/jobs/${started.jobId}/events`, (event) => events.push(event));
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    expect(events.map((event) => event.type)).toEqual(['queued', 'progress', 'progress', 'done']);
    expect(events.at(-1)).toMatchObject({ type: 'done', path: 'film.webm', frames: 2 });
    expect((await api.get<{ jobs: Array<{ status: string }> }>('api/jobs')).jobs[0]?.status).toBe('done');
  });
});

describe('BM13 browser build: wasm kernel and timeline', () => {
  it('loads the assembled wasm kernel and composites premultiplied pixels', async () => {
    const bytes = readFileSync(resolve('packages/ui/src/web/xuemint_kernel.wasm'));
    const kernel = await loadKernel(new Uint8Array(bytes));
    const dst = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0]);
    const src = new Float32Array([1, 0.5, 0.25, 1, 0.5, 0.5, 0.5, 1]);
    kernel.composite(dst, src, 0.5);
    expect(dst[0]).toBeCloseTo(0.5, 5);
    expect(dst[1]).toBeCloseTo(0.25, 5);
    expect(dst[2]).toBeCloseTo(0.125, 5);
    expect(dst[3]).toBeCloseTo(0.5, 5);
    expect(dst[4]).toBeCloseTo(0.25, 5);
    kernel.brightness(dst, 2);
    expect(dst[0]).toBeCloseTo(1, 5);
    expect(dst[3]).toBeCloseTo(0.5, 5);
    kernel.fill(dst, 1, 0.5, 0.25, 0.5);
    expect([...dst.slice(0, 4)].map((value) => Number(value.toFixed(3)))).toEqual([0.5, 0.25, 0.125, 0.5]);

    const layers = [
      { pixels: new Float32Array([1, 0, 0, 1]), opacity: 1 },
      { pixels: new Float32Array([0, 0, 1, 1]), opacity: 0.5 },
    ];
    const out = compositeLayers(1, 1, layers, kernel);
    expect(out[0]).toBeCloseTo(0.5, 5);
    expect(out[2]).toBeCloseTo(0.5, 5);
    expect(out[3]).toBeCloseTo(1, 5);
  });

  it('finds the picture layers playing at a moment and the film length', () => {
    const film = project();
    expect(filmSeconds(film)).toBe(1);
    const at = visibleLayers(film, 0.5);
    expect(at).toHaveLength(1);
    expect(at[0]?.clip.id).toBe('clp_red');
    expect(at[0]?.asset?.id).toBe('ast_red');
    expect(at[0]?.localTime).toBe(0.5);
    expect(visibleLayers(film, 1.5)).toHaveLength(0);
  });

  it('ships the web entry, Vite config, service worker and wasm builder', async () => {
    const html = readFileSync(resolve('packages/ui/web.html'), 'utf8');
    expect(html).toContain('/src/web/main.tsx');
    expect(html).toContain('Xuemint Studio — Web');
    const config = readFileSync(resolve('packages/ui/vite.web.config.ts'), 'utf8');
    expect(config).toContain("'@xuemint/core': here('../core/src/browser.ts')");
    expect(config).toContain("outDir: 'dist-web'");
    expect(config).toContain("input: here('./web.html')");
    const sw = readFileSync(resolve('public/web-sw.js'), 'utf8');
    expect(sw).toContain('xuemint-web-media-v1');
    expect(sw).toContain('media');
    expect(sw).toContain('caches.open');
    const builder = (await import('../scripts/build-wasm.mjs')) as { buildKernel: () => Uint8Array };
    const built = builder.buildKernel();
    const checkedIn = readFileSync(resolve('packages/ui/src/web/xuemint_kernel.wasm'));
    expect(Buffer.from(built).equals(checkedIn)).toBe(true);
  });
});
