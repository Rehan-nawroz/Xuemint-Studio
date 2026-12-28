import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, serializeProject } from '@xuemint/schema';
import { distributeRender, planRenderChunks, runBatchRender, runRenderWorker, writeRenderJobs } from '../src/index.js';

function projectDoc(duration = 1) {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_batch1234',
    name: 'Batch',
    width: 320,
    height: 180,
    fps: 10,
    background: '#102030',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_inst', compId: 'cmp_title', start: 0, duration, templateValues: { title: 'Hi' } }] },
      { id: 'trk_cap', kind: 'caption', clips: [{ id: 'clp_cap', start: 0, duration, text: { value: 'Hello {{name}}', fontSize: 32, color: '#FFFFFF' } }] },
    ],
    compositions: [
      {
        id: 'cmp_title',
        name: 'Title',
        tracks: [{ id: 'trk_t', kind: 'caption', clips: [{ id: 'clp_title', start: 0, duration, text: { value: 'Title', fontSize: 32, color: '#FFFFFF' } }] }],
      },
    ],
    templates: [
      {
        id: 'tpl_title',
        name: 'Title',
        compId: 'cmp_title',
        properties: [
          { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' }, default: 'Title' },
          { id: 'size', label: 'Size', target: { clipId: 'clp_title', property: 'textSize' }, default: 64, minimum: 24, maximum: 120 },
        ],
      },
    ],
  });
}

async function writeProjectDir(dir: string, duration: number): Promise<void> {
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'project.json'), serializeProject(projectDoc(duration)), 'utf8');
}

describe('BM13 batch and distributed render', () => {
  let dir = '';
  let distDir = '';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-batch-'));
    distDir = await mkdtemp(join(tmpdir(), 'xuemint-dist-'));
    await writeProjectDir(dir, 1);
    await writeProjectDir(distDir, 2);
  }, 30_000);

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
    if (distDir !== '') await rm(distDir, { recursive: true, force: true });
  });

  it('plans evenly sized chunks with a half-second floor', () => {
    expect(planRenderChunks(10, 4)).toEqual([
      { start: 0, end: 2.5 },
      { start: 2.5, end: 5 },
      { start: 5, end: 7.5 },
      { start: 7.5, end: 10 },
    ]);
    expect(planRenderChunks(0.6, 4)).toEqual([{ start: 0, end: 0.6 }]);
    expect(planRenderChunks(2, 8)).toHaveLength(4);
    expect(() => planRenderChunks(0, 2)).toThrow(/no duration/);
  });

  it('renders one output per row with variables applied and resumes completed rows', async () => {
    const project = projectDoc(1);
    const manifest = await runBatchRender({
      project,
      projectDir: dir,
      rows: [
        { name: 'Ada', title: 'Ada Lovelace', size: 80 },
        { name: 'Grace', title: 'Grace Hopper', size: 64 },
      ],
      outputTemplate: 'renders/{index}-{name}.mp4',
      format: 'h264',
    });
    expect(manifest.total).toBe(2);
    expect(manifest.completed).toBe(2);
    expect(manifest.failed).toBe(0);
    expect(manifest.rows.map((row) => row.status)).toEqual(['completed', 'completed']);
    expect(manifest.rows[0]!.outputPath).toBe(join(dir, 'renders', '0-Ada.mp4'));
    expect(manifest.rows[0]!.unknown).toEqual([]);
    for (const row of manifest.rows) {
      expect((await stat(row.outputPath)).size).toBeGreaterThan(1000);
    }
    const saved = JSON.parse(await readFile(manifest.manifestPath, 'utf8')) as { completed: number; total: number };
    expect(saved).toMatchObject({ completed: 2, total: 2 });

    const resumed = await runBatchRender({
      project,
      projectDir: dir,
      rows: [{ name: 'Ada', title: 'Ada Lovelace', size: 80 }, { name: 'Grace', title: 'Grace Hopper', size: 64 }],
      outputTemplate: 'renders/{index}-{name}.mp4',
      format: 'h264',
      resume: true,
    });
    expect(resumed.skipped).toBe(2);
    expect(resumed.completed).toBe(0);
  }, 120_000);

  it('rejects colliding output paths and stops on the first failure with failFast', async () => {
    const project = projectDoc(1);
    await expect(
      runBatchRender({
        project,
        projectDir: dir,
        rows: [{ name: 'Ada' }, { name: 'Ada' }],
        outputTemplate: 'renders/{name}.mp4',
        format: 'h264',
      }),
    ).rejects.toThrow(/both resolve/);

    const manifest = await runBatchRender({
      project,
      projectDir: dir,
      rows: [{ name: 'Bad', size: 5 }, { name: 'Good', size: 64 }],
      outputTemplate: 'renders/fail-{index}-{name}.mp4',
      format: 'h264',
      failFast: true,
    });
    expect(manifest.rows[0]!.status).toBe('failed');
    expect(manifest.rows[0]!.error).toMatch(/at least 24/);
    expect(manifest.rows[1]!.status).toBe('skipped');
    expect(manifest.failed).toBe(1);
  }, 120_000);

  it('renders chunks through the shared queue and joins them into one file', async () => {
    const queueDir = join(distDir, 'queue');
    const outPath = join(distDir, 'out.mp4');
    const result = await distributeRender({
      projectDir: distDir,
      outPath,
      queueDir,
      chunks: 2,
      format: 'h264',
      local: true,
      timeoutMs: 120_000,
      pollMs: 20,
    });
    expect(result.chunks).toBe(2);
    expect(result.results).toHaveLength(2);
    expect(result.results.every((entry) => entry.ok)).toBe(true);
    expect((await stat(outPath)).size).toBeGreaterThan(1000);
    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8')) as { chunks: number; results: Array<{ ok: boolean }> };
    expect(manifest.results.every((entry) => entry.ok)).toBe(true);
    const jobFiles = (await import('node:fs/promises')).readdir(queueDir);
    expect((await jobFiles).filter((name) => name.endsWith('.result.json'))).toHaveLength(2);
  }, 120_000);

  it('claims a job from the queue in a worker and writes its result', async () => {
    const queueDir = join(distDir, 'worker-queue');
    const outPath = join(distDir, 'worker-out.mp4');
    await writeRenderJobs(queueDir, [
      {
        id: 'job-1',
        projectDir: distDir,
        outPath,
        range: { start: 0, end: 1 },
        format: 'h264',
        createdAt: new Date().toISOString(),
      },
    ]);
    const results = await runRenderWorker({ queueDir, maxJobs: 1, pollMs: 20 });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: 'job-1', ok: true, outPath });
    expect((await stat(outPath)).size).toBeGreaterThan(1000);
    const saved = JSON.parse(await readFile(join(queueDir, 'job-1.result.json'), 'utf8')) as { ok: boolean; id: string };
    expect(saved).toMatchObject({ id: 'job-1', ok: true });
  }, 120_000);
});
