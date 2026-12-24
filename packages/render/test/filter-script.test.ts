import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { FILTER_INLINE_LIMIT, compile, filterComplexArgs, renderProject, resolveFfmpeg } from '../src/index.js';

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint filter-script '));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('filter graph command-line limit', () => {
  it('keeps short graphs inline', async () => {
    const result = await filterComplexArgs('[0:v]null[v]', join(dir, 'short.txt'));
    expect(result.args).toEqual(['-filter_complex', '[0:v]null[v]']);
    expect(result.script).toBeNull();
  });

  it('writes long graphs to a script file', async () => {
    const long = `${'[0:v]null[v];'.repeat(1)}${'#'.repeat(FILTER_INLINE_LIMIT + 10)}`;
    const scriptPath = join(dir, 'nested', 'long.txt');
    const result = await filterComplexArgs(long, scriptPath);
    expect(result.args).toEqual(['-/filter_complex', scriptPath]);
    expect(result.script).toBe(scriptPath);
    expect(await readFile(scriptPath, 'utf8')).toBe(long);
  });

  it('renders a project whose compiled graph is too long for the command line', async () => {
    const paths = await resolveFfmpeg();
    const projectDir = join(dir, 'project');
    await mkdir(join(projectDir, 'assets'), { recursive: true });
    await new Promise<void>((resolve, reject) => {
      execFile(
        paths.ffmpeg,
        ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=160x160:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(projectDir, 'assets', 'ast_red.mp4')],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    await new Promise<void>((resolve, reject) => {
      execFile(
        paths.ffmpeg,
        ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', join(projectDir, 'assets', 'ast_tone.m4a')],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    // A long fitted volume curve pushes the graph past 12,000 characters — the same shape that
    // broke a 29-cut graded edit on Windows with "spawn ENAMETOOLONG".
    const keys = Array.from({ length: 180 }, (_, i) => ({ at: i * 0.0111, value: 0.5 + 0.5 * Math.sin(i) }));
    const project = parseProject({
      schemaVersion: 1,
      id: 'prj_script01',
      name: 'Long graph',
      width: 160,
      height: 160,
      fps: 10,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
      assets: [
        { id: 'ast_red', kind: 'video', path: 'assets/ast_red.mp4', duration: 2, width: 160, height: 160 },
        { id: 'ast_tone', kind: 'audio', path: 'assets/ast_tone.m4a', duration: 2, width: null, height: null },
      ],
      tracks: [
        { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_red', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null }] },
        { id: 'trk_a', kind: 'audio', clips: [{ id: 'clp_m', assetId: 'ast_tone', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null, keyframes: { volume: keys } }] },
      ],
    });
    const compiled = compile(project, { projectDir });
    expect(compiled.filterComplex.length).toBeGreaterThan(FILTER_INLINE_LIMIT);
    const outPath = join(projectDir, 'out.mp4');
    const result = await renderProject(project, { projectDir, outPath });
    expect(result.frames).toBe(20);
    // The script file is cleaned up with the render's other temporary files.
    const leftover = await readFile(join(projectDir, '.xuemint', `filter-graph-${process.pid}.txt`), 'utf8').catch(() => null);
    expect(leftover).toBeNull();
  }, 30000);
});
