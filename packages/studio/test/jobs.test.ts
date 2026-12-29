import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type JobEvent } from '@xuemint/schema';
import { resolveFfmpeg } from '@xuemint/render';
import { RenderQueue } from '../src/jobs.js';
import { boot, call, createProject, stop, type Boot } from './helpers.js';
import { makeClip } from './media-fixtures.js';

const run = promisify(execFile);
let studio: Boot;
let root: string;
let bin: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint jobs '));
  bin = (await resolveFfmpeg()).ffprobe;
});

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

function upload(target: Boot, path: string, file: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req = request(
      `${target.studio.url}${path}`,
      {
        method: 'PUT',
        headers: {
          cookie: target.cookie,
          'x-xuemint-studio': '1',
          'content-type': 'application/octet-stream',
          'transfer-encoding': 'chunked',
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: body === '' ? null : JSON.parse(body) }));
      },
    );
    req.on('error', reject);
    createReadStream(file).pipe(req);
  });
}

async function projectWithClip(clipId?: string): Promise<string> {
  studio = await boot();
  await createProject(studio, 'Trip');
  const file = join(root, `clip-${Date.now()}.mp4`);
  await makeClip(file, 'video');
  const uploaded = await upload(studio, 'api/projects/trip/assets?name=clip.mp4', file);
  expect(uploaded.status).toBe(201);
  const assetId = uploaded.body.asset.id as string;
  const ops = await call(studio, 'POST', 'api/projects/trip/ops', {
    ops: [
      { op: 'track.add', args: { id: 'trk_v', kind: 'video' } },
      { op: 'clip.add', args: { trackId: 'trk_v', assetId, start: 0, duration: 1, ...(clipId === undefined ? {} : { id: clipId }) } },
    ],
  });
  expect(ops.status).toBe(200);
  return assetId;
}

async function collectEvents(url: string, cookie: string): Promise<JobEvent[]> {
  const response = await fetch(url, { headers: { cookie } });
  expect(response.status).toBe(200);
  const text = await response.text();
  return text
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('data: '))
    .map((block) => JSON.parse(block.slice('data: '.length)) as JobEvent);
}

async function audioRate(file: string): Promise<number> {
  const { stdout } = await run(bin, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', file]);
  return Number(stdout.trim());
}

async function projectWithSound(): Promise<void> {
  studio = await boot();
  await createProject(studio, 'Trip');
  const file = join(root, `tone-${Date.now()}.mp3`);
  await makeClip(file, 'audio');
  const uploaded = await upload(studio, 'api/projects/trip/assets?name=tone.mp3', file);
  expect(uploaded.status).toBe(201);
  const ops = await call(studio, 'POST', 'api/projects/trip/ops', {
    ops: [
      { op: 'track.add', args: { id: 'trk_a', kind: 'audio' } },
      { op: 'clip.add', args: { trackId: 'trk_a', assetId: uploaded.body.asset.id, start: 0, duration: 1 } },
    ],
  });
  expect(ops.status).toBe(200);
}

async function videoCodec(file: string): Promise<{ codec: string; pixFmt: string }> {
  const { stdout } = await run(bin, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,pix_fmt', '-of', 'json', file]);
  const parsed = JSON.parse(stdout) as { streams: Array<{ codec_name: string; pix_fmt: string }> };
  return { codec: parsed.streams[0]!.codec_name, pixFmt: parsed.streams[0]!.pix_fmt };
}

async function dimensions(file: string): Promise<{ width: number; height: number }> {
  const { stdout } = await run(bin, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file]);
  const parsed = JSON.parse(stdout) as { streams: Array<{ width: number; height: number }> };
  return { width: parsed.streams[0]!.width, height: parsed.streams[0]!.height };
}

describe('render jobs', () => {
  it('renders to the chosen preset and reports frames', async () => {
    await projectWithClip();
    const created = await call(studio, 'POST', 'api/projects/trip/renders', { preset: '720p' });
    expect(created.status).toBe(202);
    expect(created.body.jobId).toMatch(/^job_/);
    const events = await collectEvents(`${studio.studio.url}api/jobs/${created.body.jobId}/events`, studio.cookie);
    expect(events.some((event) => event.type === 'progress')).toBe(true);
    const done = events.at(-1);
    expect(done).toMatchObject({ type: 'done' });
    if (done?.type !== 'done') throw new Error('no done event');
    expect(done.frames).toBeGreaterThan(0);
    expect(await dimensions(done.path)).toEqual({ width: 1280, height: 720 });
    const replay = await collectEvents(`${studio.studio.url}api/jobs/${created.body.jobId}/events`, studio.cookie);
    expect(replay).toContainEqual(done);
  }, 120_000);

  it('renders only the requested range', async () => {
    await projectWithClip();
    const created = await call(studio, 'POST', 'api/projects/trip/renders', { range: { start: 0.2, end: 0.7 } });
    expect(created.status).toBe(202);
    const events = await collectEvents(`${studio.studio.url}api/jobs/${created.body.jobId}/events`, studio.cookie);
    const done = events.at(-1);
    expect(done).toMatchObject({ type: 'done' });
    if (done?.type !== 'done') throw new Error('no done event');
    expect(done.duration).toBeCloseTo(0.5, 6);
  }, 120_000);

  it('refuses a range that ends before it starts', async () => {
    await projectWithClip();
    const refused = await call(studio, 'POST', 'api/projects/trip/renders', { range: { start: 1, end: 0.5 } });
    expect(refused.status).toBe(400);
  });
  it('renders the AAC stream at the requested sample rate and defaults to 48 kHz', async () => {
    await projectWithSound();
    const low = await call(studio, 'POST', 'api/projects/trip/renders', { sampleRate: 44100 });
    expect(low.status).toBe(202);
    const lowEvents = await collectEvents(`${studio.studio.url}api/jobs/${low.body.jobId}/events`, studio.cookie);
    const lowDone = lowEvents.at(-1);
    expect(lowDone).toMatchObject({ type: 'done' });
    if (lowDone?.type !== 'done') throw new Error('no done event');
    expect(await audioRate(lowDone.path)).toBe(44100);
    const plain = await call(studio, 'POST', 'api/projects/trip/renders', {});
    expect(plain.status).toBe(202);
    const plainEvents = await collectEvents(`${studio.studio.url}api/jobs/${plain.body.jobId}/events`, studio.cookie);
    const plainDone = plainEvents.at(-1);
    expect(plainDone).toMatchObject({ type: 'done' });
    if (plainDone?.type !== 'done') throw new Error('no done event');
    expect(await audioRate(plainDone.path)).toBe(48000);
  }, 120_000);

  it('renders the requested delivery format: ProRes MOV and a PNG frame folder', async () => {
    await projectWithClip();
    const prores = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'prores' });
    expect(prores.status).toBe(202);
    const proresEvents = await collectEvents(`${studio.studio.url}api/jobs/${prores.body.jobId}/events`, studio.cookie);
    const proresDone = proresEvents.at(-1);
    expect(proresDone).toMatchObject({ type: 'done' });
    if (proresDone?.type !== 'done') throw new Error('no done event');
    expect(proresDone.path).toMatch(/out[\\/].*\.mov$/);
    expect(await videoCodec(proresDone.path)).toEqual({ codec: 'prores', pixFmt: 'yuv422p10le' });

    const png = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'png' });
    expect(png.status).toBe(202);
    const pngEvents = await collectEvents(`${studio.studio.url}api/jobs/${png.body.jobId}/events`, studio.cookie);
    const pngDone = pngEvents.at(-1);
    expect(pngDone).toMatchObject({ type: 'done' });
    if (pngDone?.type !== 'done') throw new Error('no done event');
    expect(pngDone.path).toMatch(/out[\\/].*-frames$/);
    expect((await stat(pngDone.path)).isDirectory()).toBe(true);
    const frames = (await readdir(pngDone.path)).sort();
    expect(frames.length).toBeGreaterThan(0);
    expect(frames[0]).toBe('frame-000001.png');
    expect(await videoCodec(join(pngDone.path, frames[0]!))).toEqual({ codec: 'png', pixFmt: 'rgb24' });
  }, 120_000);

  it('renders an alpha-channel ProRes 4444 MOV and WebM VP9 through the render route', async () => {
    await projectWithClip();
    const prores = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'prores4444', alpha: true });
    expect(prores.status).toBe(202);
    const proresEvents = await collectEvents(`${studio.studio.url}api/jobs/${prores.body.jobId}/events`, studio.cookie);
    const proresDone = proresEvents.at(-1);
    expect(proresDone).toMatchObject({ type: 'done' });
    if (proresDone?.type !== 'done') throw new Error('no done event');
    expect(await videoCodec(proresDone.path)).toEqual({ codec: 'prores', pixFmt: 'yuva444p12le' });

    const webm = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'webm', alpha: true });
    expect(webm.status).toBe(202);
    const webmEvents = await collectEvents(`${studio.studio.url}api/jobs/${webm.body.jobId}/events`, studio.cookie);
    const webmDone = webmEvents.at(-1);
    expect(webmDone).toMatchObject({ type: 'done' });
    if (webmDone?.type !== 'done') throw new Error('no done event');
    expect(webmDone.path).toMatch(/out[\\/].*\.webm$/);
    expect(await videoCodec(webmDone.path)).toEqual({ codec: 'vp9', pixFmt: 'yuv420p' });
  }, 120_000);

  it('renders a managed-colour float PNG sequence and refuses HDR10 on H.264 through the render route', async () => {
    await projectWithClip();
    const ops = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'project.update', args: { color: { workingSpace: 'acescg', output: 'hdr10', float: true } } }],
    });
    expect(ops.status).toBe(200);
    const refused = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'h264' });
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('INVALID_ARGS');
    expect(refused.body.error.message).toContain('Output hdr10 needs a 10-bit or 16-bit format');
    const png = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'png' });
    expect(png.status).toBe(202);
    const events = await collectEvents(`${studio.studio.url}api/jobs/${png.body.jobId}/events`, studio.cookie);
    const done = events.at(-1);
    expect(done).toMatchObject({ type: 'done' });
    if (done?.type !== 'done') throw new Error('no done event');
    const frames = (await readdir(done.path)).sort();
    expect(frames.length).toBeGreaterThan(0);
    expect(await videoCodec(join(done.path, frames[0]!))).toEqual({ codec: 'png', pixFmt: 'rgb48be' });
  }, 120_000);

  it('lists the render queue and renders with parallel workers', async () => {
    await projectWithClip();
    const first = await call(studio, 'POST', 'api/projects/trip/renders', { preset: '720p', workers: 2 });
    expect(first.status).toBe(202);
    const events = await collectEvents(`${studio.studio.url}api/jobs/${first.body.jobId}/events`, studio.cookie);
    const done = events.at(-1);
    expect(done).toMatchObject({ type: 'done' });
    if (done?.type !== 'done') throw new Error('no done event');
    expect(await dimensions(done.path)).toEqual({ width: 1280, height: 720 });
    const listed = await call(studio, 'GET', 'api/jobs');
    expect(listed.status).toBe(200);
    const entry = listed.body.jobs.find((job: { id: string }) => job.id === first.body.jobId);
    expect(entry).toMatchObject({ id: first.body.jobId, status: 'done', project: 'trip', name: 'trip' });
    expect(entry.outPath).toBe(done.path);
    const refused = await call(studio, 'POST', 'api/projects/trip/renders', { workers: 9 });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toBe('Render workers must be a whole number from 1 to 8.');
    const badCache = await call(studio, 'POST', 'api/projects/trip/renders', { cache: 'yes' });
    expect(badCache.status).toBe(400);
    expect(badCache.body.error.message).toBe('Cache must be true or false.');
  }, 120_000);

  it('reuses the render cache through the render route and clears it', async () => {
    await projectWithClip();
    const first = await call(studio, 'POST', 'api/projects/trip/renders', {});
    expect(first.status).toBe(202);
    const firstEvents = await collectEvents(`${studio.studio.url}api/jobs/${first.body.jobId}/events`, studio.cookie);
    expect(firstEvents.at(-1)).toMatchObject({ type: 'done' });
    const firstSnapshot = await call(studio, 'GET', `api/jobs/${first.body.jobId}`);
    expect(firstSnapshot.body.result.cached).toBeUndefined();
    const stats = await call(studio, 'GET', 'api/projects/trip/cache');
    expect(stats.status).toBe(200);
    expect(stats.body.renders.count).toBe(1);
    const second = await call(studio, 'POST', 'api/projects/trip/renders', {});
    expect(second.status).toBe(202);
    const secondEvents = await collectEvents(`${studio.studio.url}api/jobs/${second.body.jobId}/events`, studio.cookie);
    expect(secondEvents.at(-1)).toMatchObject({ type: 'done' });
    const secondSnapshot = await call(studio, 'GET', `api/jobs/${second.body.jobId}`);
    expect(secondSnapshot.body.result.cached).toBe(true);
    expect((await stat(secondSnapshot.body.outPath)).isFile()).toBe(true);
    const poster = await call(studio, 'POST', 'api/projects/trip/stills', { at: 0.5 });
    expect(poster.status).toBe(201);
    const posterAgain = await call(studio, 'POST', 'api/projects/trip/stills', { at: 0.5 });
    expect(posterAgain.status).toBe(201);
    const withStill = await call(studio, 'GET', 'api/projects/trip/cache');
    expect(withStill.body.stills.count).toBe(1);
    const cleared = await call(studio, 'DELETE', 'api/projects/trip/cache');
    expect(cleared.status).toBe(200);
    expect(cleared.body).toEqual({ stills: { count: 0, bytes: 0 }, renders: { count: 0, bytes: 0 } });
    const badStill = await call(studio, 'POST', 'api/projects/trip/stills', { at: 0.5, cache: 'no' });
    expect(badStill.status).toBe(400);
  }, 120_000);

  it('builds, lists and clears proxy media through the project routes', async () => {
    await projectWithClip();
    const built = await call(studio, 'POST', 'api/projects/trip/proxies');
    expect(built.status).toBe(201);
    expect(built.body.built).toHaveLength(1);
    expect(Object.keys(built.body.files)).toHaveLength(1);
    const listed = await call(studio, 'GET', 'api/projects/trip/proxies');
    expect(listed.status).toBe(200);
    expect(listed.body.proxies).toHaveLength(1);
    expect(listed.body.proxies[0].bytes).toBeGreaterThan(0);
    const again = await call(studio, 'POST', 'api/projects/trip/proxies');
    expect(again.body.built).toEqual([]);
    const cleared = await call(studio, 'DELETE', 'api/projects/trip/proxies');
    expect(cleared.status).toBe(200);
    const empty = await call(studio, 'GET', 'api/projects/trip/proxies');
    expect(empty.body.proxies).toEqual([]);
  }, 120_000);

  it('lists plugin VFX, renders a clip with a plugin effect and refuses a missing plugin', async () => {
    await projectWithClip('clp_vfx');
    const clipId = 'clp_vfx';
    const source = join(root, `vfx-plugin-${Date.now()}`);
    await mkdir(source, { recursive: true });
    await writeFile(
      join(source, 'plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'acme.fx',
        name: 'Acme FX',
        version: '1.0.0',
        main: 'index.mjs',
        vfx: [
          {
            id: 'red-gain',
            title: 'Red gain',
            category: 'stylize',
            kind: 'ffmpeg',
            params: { gain: { type: 'number', default: 2, minimum: 0, maximum: 4 } },
            graph: "{in}format=gbrp,lutrgb=r='clip(val*{gain},0,255)':g='val':b='val',format=rgba{out}",
          },
        ],
      }),
    );
    await writeFile(join(source, 'index.mjs'), 'export function activate() { return {}; }\n');
    const installed = await call(studio, 'POST', 'api/plugins', { path: source, enable: true });
    expect(installed.status).toBe(201);
    const listed = await call(studio, 'GET', 'api/vfx');
    expect(listed.status).toBe(200);
    expect(listed.body.vfx.map((item: any) => `${item.pluginId}/${item.id}`)).toEqual(['acme.fx/red-gain']);

    const updated = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'clip.update', args: { clipId, pluginEffects: [{ plugin: 'acme.fx', effect: 'red-gain', params: { gain: 2 } }] } }],
    });
    expect(updated.status).toBe(200);
    const still = await call(studio, 'POST', 'api/projects/trip/stills', { at: 0.5, cache: false });
    expect(still.status).toBe(201);
    expect((await stat(still.body.path)).size).toBeGreaterThan(0);

    const queued = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'h264', cache: false });
    expect(queued.status).toBe(202);
    const events = await collectEvents(`${studio.studio.url}api/jobs/${queued.body.jobId}/events`, studio.cookie);
    expect(events.at(-1)?.type).toBe('done');

    const missing = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'clip.update', args: { clipId, pluginEffects: [{ plugin: 'acme.fx', effect: 'ghost' }] } }],
    });
    expect(missing.status).toBe(200);
    const refused = await call(studio, 'POST', 'api/projects/trip/stills', { at: 0.5, cache: false });
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('INVALID_ARGS');
    const failedJob = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'h264', cache: false });
    expect(failedJob.status).toBe(202);
    const failedEvents = await collectEvents(`${studio.studio.url}api/jobs/${failedJob.body.jobId}/events`, studio.cookie);
    expect(failedEvents.at(-1)).toMatchObject({ type: 'error', code: 'INVALID_ARGS' });
  }, 120_000);

  it('exposes a composition as a template, applies template values through ops and renders the instance', async () => {
    await projectWithClip();
    const ops = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [
        { op: 'comp.add', args: { id: 'cmp_title', name: 'Title' } },
      ],
    });
    expect(ops.status).toBe(200);
    const comp = ops.body.project.compositions.find((candidate: any) => candidate.id === 'cmp_title');
    const trackId = comp.tracks[0].id;
    const built = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [
        { op: 'clip.add', args: { id: 'clp_title', trackId, start: 0, duration: 1, text: { value: 'Title', color: '#FFFFFF', fontSize: 64 } } },
        {
          op: 'template.add',
          args: {
            id: 'tpl_title',
            name: 'Title package',
            comp: 'cmp_title',
            properties: [
              { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' } },
              { id: 'accent', label: 'Accent', target: { clipId: 'clp_title', property: 'textColor' }, default: '#FFCC00' },
            ],
          },
        },
        { op: 'track.add', args: { id: 'trk_tpl', kind: 'video' } },
        { op: 'clip.add', args: { id: 'clp_inst', trackId: 'trk_tpl', compId: 'cmp_title', start: 0, duration: 1, templateValues: { title: 'Hello', accent: '#00FF00' } } },
      ],
    });
    expect(built.status).toBe(200);
    const read = await call(studio, 'GET', 'api/projects/trip');
    expect(read.body.project.templates).toHaveLength(1);
    expect(read.body.project.templates[0]).toMatchObject({ id: 'tpl_title', name: 'Title package', compId: 'cmp_title' });
    expect(read.body.project.templates[0].properties.map((prop: any) => [prop.id, prop.default])).toEqual([['title', 'Title'], ['accent', '#FFCC00']]);
    const instance = read.body.project.tracks.find((track: any) => track.id === 'trk_tpl').clips.find((clip: any) => clip.id === 'clp_inst');
    expect(instance.templateValues).toEqual({ title: 'Hello', accent: '#00FF00' });

    const still = await call(studio, 'POST', 'api/projects/trip/stills', { at: 0.5, cache: false });
    expect(still.status).toBe(201);
    expect((await stat(still.body.path)).size).toBeGreaterThan(0);

    const bad = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'clip.update', args: { clipId: 'clp_inst', templateValues: { ghost: 1 } } }],
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_ARGS');
    expect(bad.body.error.message).toContain('no exposed property "ghost"');
    const removed = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'template.remove', args: { template: 'tpl_title' } }],
    });
    expect(removed.status).toBe(409);
    expect(removed.body.error.code).toBe('TEMPLATE_IN_USE');
    const forced = await call(studio, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'template.remove', args: { template: 'tpl_title', force: true } }],
    });
    expect(forced.status).toBe(200);
    expect(forced.body.project.templates).toEqual([]);
    const cleared = forced.body.project.tracks.find((track: any) => track.id === 'trk_tpl').clips.find((clip: any) => clip.id === 'clp_inst');
    expect(cleared.templateValues).toEqual({});
  }, 120_000);

  it('refuses an unknown export format or a bad alpha request before queueing', async () => {
    await projectWithClip();
    const refused = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'vp8' });
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('INVALID_ARGS');
    expect(refused.body.error.message).toBe('Format must be one of: h264, h265, av1, prores, prores4444, dnxhr, webm, hls, gif, png, exr, tiff, targa, jpeg.');
    const numeric = await call(studio, 'POST', 'api/projects/trip/renders', { format: 5 });
    expect(numeric.status).toBe(400);
    expect(numeric.body.error.message).toBe('Format must be one of: h264, h265, av1, prores, prores4444, dnxhr, webm, hls, gif, png, exr, tiff, targa, jpeg.');
    const noAlpha = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'h264', alpha: true });
    expect(noAlpha.status).toBe(400);
    expect(noAlpha.body.error.code).toBe('INVALID_ARGS');
    expect(noAlpha.body.error.message).toBe('Format h264 has no alpha channel; use prores4444, webm, png, exr, tiff, targa.');
    const badAlpha = await call(studio, 'POST', 'api/projects/trip/renders', { format: 'webm', alpha: 'yes' });
    expect(badAlpha.status).toBe(400);
    expect(badAlpha.body.error.message).toBe('Alpha must be true or false.');
  });

  it('refuses an unsupported sample rate before queueing', async () => {
    await projectWithClip();
    const odd = await call(studio, 'POST', 'api/projects/trip/renders', { sampleRate: 22050 });
    expect(odd.status).toBe(400);
    expect(odd.body.error.message).toContain('Sample rate must be 44100, 48000 or 96000 Hz');
    const text = await call(studio, 'POST', 'api/projects/trip/renders', { sampleRate: 'fast' });
    expect(text.status).toBe(400);
    expect(text.body.error.message).toContain('Sample rate must be a number');
  });

  it('refuses out-of-range mastering values before queueing', async () => {
    await projectWithClip();
    const hot = await call(studio, 'POST', 'api/projects/trip/renders', { loudness: 1 });
    expect(hot.status).toBe(400);
    expect(hot.body.error.message).toContain('Loudness must be between -70 and 0 LUFS');
    const peak = await call(studio, 'POST', 'api/projects/trip/renders', { truePeak: -12 });
    expect(peak.status).toBe(400);
    expect(peak.body.error.message).toContain('True peak must be between -9 and 6');
    const tooHot = await call(studio, 'POST', 'api/projects/trip/renders', { truePeak: 6.5 });
    expect(tooHot.status).toBe(400);
    expect(tooHot.body.error.message).toContain('True peak must be between -9 and 6');
    const gain = await call(studio, 'POST', 'api/projects/trip/renders', { masterGain: 30 });
    expect(gain.status).toBe(400);
    expect(gain.body.error.message).toContain('Master gain must be between -40 and 24');
    const lra = await call(studio, 'POST', 'api/projects/trip/renders', { loudnessRange: 31 });
    expect(lra.status).toBe(400);
    expect(lra.body.error.message).toContain('Loudness range must be between 0 and 30');
    const lraText = await call(studio, 'POST', 'api/projects/trip/renders', { loudnessRange: 'wide' });
    expect(lraText.status).toBe(400);
    expect(lraText.body.error.message).toContain('Loudness range must be a number');
    const text = await call(studio, 'POST', 'api/projects/trip/renders', { truePeak: 'loud' });
    expect(text.status).toBe(400);
    expect(text.body.error.message).toContain('True peak must be a number');
  });

  it('accepts a master compressor and refuses a malformed one before queueing', async () => {
    await projectWithClip();
    const ok = await call(studio, 'POST', 'api/projects/trip/renders', { compressor: { threshold: -24, ratio: 6, attack: 5, release: 120, makeup: 3 } });
    expect(ok.status).toBe(202);
    const bad = await call(studio, 'POST', 'api/projects/trip/renders', { compressor: { ratio: 99 } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toContain('Master compressor');
    const notObject = await call(studio, 'POST', 'api/projects/trip/renders', { compressor: 'loud' });
    expect(notObject.status).toBe(400);
    expect(notObject.body.error.message).toContain('Master compressor');
  });

  it('cancels a running render and keeps no partial file', async () => {
    await projectWithClip();
    const created = await call(studio, 'POST', 'api/projects/trip/renders', { preset: '1080p' });
    expect(created.status).toBe(202);
    const cancelled = await call(studio, 'DELETE', `api/jobs/${created.body.jobId}`);
    expect(cancelled.status).toBe(200);
    const events = await collectEvents(`${studio.studio.url}api/jobs/${created.body.jobId}/events`, studio.cookie);
    expect(events).toContainEqual({ type: 'cancelled' });
    const out = join(studio.root, 'trip', 'out');
    let files: string[] = [];
    try {
      files = await readdir(out);
    } catch {
      await mkdir(out, { recursive: true });
    }
    expect(files.filter((name) => name.endsWith('.mp4'))).toHaveLength(0);
  }, 120_000);

  it('exports a poster at a time', async () => {
    await projectWithClip();
    const poster = await call(studio, 'POST', 'api/projects/trip/stills', { at: 0.5 });
    expect(poster.status).toBe(201);
    expect(poster.body.path).toMatch(/out[\\/]still-.*\.png$/);
    expect((await stat(poster.body.path)).isFile()).toBe(true);
  }, 120_000);

  it('answers 404 for a job that was never queued', async () => {
    studio = await boot();
    const missing = await call(studio, 'GET', 'api/jobs/job_nope/events');
    expect(missing.status).toBe(404);
  });

  it('reports a render job as plain JSON status without SSE', async () => {
    await projectWithClip();
    const created = await call(studio, 'POST', 'api/projects/trip/renders', { preset: '720p' });
    expect(created.status).toBe(202);
    const jobId = created.body.jobId as string;
    let snapshot: any = null;
    for (let attempt = 0; attempt < 600; attempt += 1) {
      const response = await call(studio, 'GET', `api/jobs/${jobId}`);
      expect(response.status).toBe(200);
      snapshot = response.body;
      if (snapshot.status === 'done' || snapshot.status === 'error' || snapshot.status === 'cancelled') break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(snapshot).toMatchObject({ id: jobId, status: 'done', error: null });
    expect(snapshot.result).toMatchObject({ outPath: snapshot.outPath, frames: expect.any(Number) });
    expect(snapshot.outPath).toMatch(/out[\\/].*\.mp4$/);
    expect(snapshot.progress).toMatchObject({ frame: expect.any(Number), outTime: expect.any(Number) });
    expect(snapshot.result.outPath).toBe(snapshot.outPath);
    expect((await stat(snapshot.outPath)).isFile()).toBe(true);

    const missing = await call(studio, 'GET', 'api/jobs/job_nope');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('JOB_NOT_FOUND');
  }, 120_000);
});

describe('job retention', () => {
  it('keeps a finished job only for the retention window', async () => {
    const queue = new RenderQueue({
      retentionMs: 10,
      render: async (_project, options) => ({ outPath: options.outPath, duration: 0, frames: 0 }),
    });
    const project = parseProject({
      schemaVersion: 3,
      id: 'prj_retention',
      name: 'Retention',
      width: 320,
      height: 180,
      fps: 30,
      background: '#000000',
      revision: 1,
      updatedAt: '2026-11-29T00:00:00.000Z',
      assets: [],
      tracks: [],
    });
    const job = queue.add({ project, projectDir: root, name: 'retention' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(queue.get(job.id)?.status).toBe('done');
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(queue.get(job.id)).toBeUndefined();
    queue.shutdown();
  });
});