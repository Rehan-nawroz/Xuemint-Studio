import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { contrastRatio, lintProject, lintSummary, renderLintMarkdown, renderLintText, renderReadiness } from '../src/index.js';

function base(overrides: Record<string, unknown> = {}): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_lint0001',
    name: 'Lint demo',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#101010',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 1920, height: 1080 }],
    tracks: [
      { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 4 }] },
    ],
    ...overrides,
  });
}

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint-lint-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('BM15 composition lint', () => {
  it('passes a clean project and reports counts', () => {
    const report = lintProject(base());
    expect(report.ok).toBe(true);
    expect(report.errors).toBe(0);
    expect(report.warnings).toBe(0);
    expect(report.issues).toEqual([]);
    expect(lintSummary(report)).toEqual({ ok: true, errors: 0, warnings: 0, infos: 0 });
    expect(renderLintText(report)).toContain('0 errors, 0 warnings, 0 info');
    expect(renderLintMarkdown(report)).toContain('No findings.');
  });

  it('reports dangling references as errors', () => {
    const project = structuredClone(base()) as unknown as {
      tracks: Array<{ clips: Array<Record<string, unknown>> }>;
    };
    const clip = project.tracks[0]!.clips[0]!;
    clip.assetId = 'ast_missing';
    clip.matte = { clipId: 'clp_nope', mode: 'alpha' };
    clip.parentId = 'clp_parent_nope';
    clip.groupId = 'grp_nope';
    project.tracks[0]!.clips.push({ id: 'clp_c', assetId: null, compId: 'cmp_nope', start: 4, duration: 2 });
    const report = lintProject(project as unknown as Project);
    const rules = report.issues.map((issue) => issue.rule);
    expect(rules).toEqual(expect.arrayContaining(['missing-asset', 'missing-comp', 'missing-matte', 'missing-parent', 'missing-group']));
    expect(report.errors).toBe(5);
    expect(report.ok).toBe(false);
  });

  it('checks asset files on disk when a root is given', async () => {
    const project = base();
    const missing = lintProject(project, { root });
    expect(missing.issues.find((issue) => issue.rule === 'missing-file')).toMatchObject({ severity: 'error', assetId: 'ast_v' });
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'ast_v.mp4'), 'x');
    const present = lintProject(project, { root });
    expect(present.issues.some((issue) => issue.rule === 'missing-file')).toBe(false);
  });

  it('flags text overflow, low contrast and shape bounds', () => {
    const project = base({
      background: '#FFFFFF',
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          clips: [
            {
              id: 'clp_shape',
              start: 0,
              duration: 2,
              shape: { shapes: [{ kind: 'rect', center: { x: 0.95, y: 0.5 }, size: { w: 0.3, h: 0.2 } }] },
            },
          ],
        },
        {
          id: 'trk_cap',
          kind: 'caption',
          clips: [
            { id: 'clp_text', start: 0, duration: 2, text: { value: 'A very long title that will not fit', fontSize: 200, color: '#FFFFFF', x: 0.5, y: 0.5 } },
          ],
        },
      ],
    });
    const report = lintProject(project);
    const rules = report.issues.map((issue) => issue.rule);
    expect(rules).toContain('text-overflow');
    expect(rules).toContain('low-contrast');
    expect(rules).toContain('shape-out-of-frame');
    expect(report.errors).toBe(0);
    expect(report.ok).toBe(true);

    const readable = base({
      background: '#000000',
      tracks: [
        {
          id: 'trk_cap',
          kind: 'caption',
          clips: [{ id: 'clp_text', start: 0, duration: 2, text: { value: 'Hi', fontSize: 48, color: '#FFFFFF', x: 0.5, y: 0.5 } }],
        },
      ],
    });
    expect(lintProject(readable).issues.some((issue) => issue.rule === 'low-contrast')).toBe(false);
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
  });

  it('flags caption overlaps and motion sanity problems', () => {
    const project = structuredClone(base()) as unknown as {
      tracks: Array<{ id: string; kind: string; clips: Array<Record<string, unknown>> }>;
    };
    const clip = project.tracks[0]!.clips[0]!;
    Object.assign(clip, {
      fadeIn: 2.5,
      fadeOut: 2.5,
      volume: 2,
      speed: 20,
      transition: { kind: 'fade', duration: 5 },
      keyframes: {
        opacity: [
          { at: 0, value: 0, ease: 'linear' },
          { at: 0, value: 1, ease: 'linear' },
          { at: 5, value: 1, ease: 'linear' },
        ],
        volume: [{ at: 0, value: 1.5, ease: 'linear' }],
      },
    });
    project.tracks.push({
      id: 'trk_cap',
      kind: 'caption',
      clips: [
        { id: 'clp_a', start: 0, duration: 2, text: { value: 'One' } },
        { id: 'clp_b', start: 1.5, duration: 2, text: { value: 'Two' } },
      ],
    });
    const rules = lintProject(project as unknown as Project).issues.map((issue) => issue.rule);
    expect(rules).toEqual(
      expect.arrayContaining([
        'fade-overlap',
        'audio-clipping',
        'extreme-speed',
        'transition-too-long',
        'keyframe-order',
        'keyframe-past-end',
        'caption-overlap',
      ]),
    );
  });

  it('reports empty tracks, unused assets and empty compositions as info or warnings', () => {
    const project = base({
      assets: [
        { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 1920, height: 1080 },
        { id: 'ast_unused', kind: 'video', path: 'assets/ast_unused.mp4', duration: 5, width: 1920, height: 1080 },
      ],
      tracks: [
        { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 4 }] },
        { id: 'trk_empty', kind: 'audio', clips: [] },
      ],
      compositions: [{ id: 'cmp_empty', name: 'Empty', tracks: [] }],
    });
    const report = lintProject(project);
    expect(report.issues.map((issue) => issue.rule)).toEqual(expect.arrayContaining(['empty-track', 'unused-asset', 'empty-composition']));
    expect(report.infos).toBe(2);
    const withoutInfo = lintProject(project, { includeInfo: false });
    expect(withoutInfo.issues.some((issue) => issue.severity === 'info')).toBe(false);
    expect(withoutInfo.warnings).toBe(1);

    const empty = base({ assets: [], tracks: [] });
    expect(lintProject(empty).issues.map((issue) => issue.rule)).toContain('empty-timeline');
  });

  it('flags track/asset kind mismatches and unbundled fonts', () => {
    const project = base({
      assets: [
        { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 1920, height: 1080 },
        { id: 'ast_img', kind: 'image', path: 'assets/ast_img.png', duration: null, width: 1920, height: 1080 },
        { id: 'ast_a', kind: 'audio', path: 'assets/ast_a.wav', duration: 5, width: null, height: null },
        { id: 'ast_silent', kind: 'video', path: 'assets/ast_silent.mp4', duration: 5, width: 1920, height: 1080, hasAudio: false },
      ],
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          clips: [
            { id: 'clp_v', assetId: 'ast_v', start: 0, duration: 4 },
            { id: 'clp_audio_on_video', assetId: 'ast_a', start: 0, duration: 4 },
          ],
        },
        {
          id: 'trk_a',
          kind: 'audio',
          clips: [
            { id: 'clp_img_on_audio', assetId: 'ast_img', start: 0, duration: 2 },
            { id: 'clp_silent_on_audio', assetId: 'ast_silent', start: 2, duration: 2 },
            { id: 'clp_audio', assetId: 'ast_a', start: 0, duration: 2 },
          ],
        },
        {
          id: 'trk_cap',
          kind: 'caption',
          clips: [
            { id: 'clp_bundled', start: 0, duration: 2, text: { value: 'Bundled', fontFamily: 'Inter', fontSize: 40, color: '#FFFFFF' } },
            { id: 'clp_system', start: 2, duration: 2, text: { value: 'System', fontFamily: 'Arial', fontSize: 40, color: '#FFFFFF' } },
            { id: 'clp_custom', start: 4, duration: 2, text: { value: 'Custom', fontFamily: 'Playfair Display', fontSize: 40, color: '#FFFFFF' } },
            { id: 'clp_run', start: 6, duration: 2, text: { value: 'Runs', fontSize: 40, color: '#FFFFFF', runs: [{ start: 0, end: 4, fontFamily: 'Oswald' }] } },
          ],
        },
      ],
      fonts: [{ id: 'fnt_inter', family: 'Inter', path: 'fonts/inter.ttf', sha256: 'a'.repeat(64) }],
    });
    const report = lintProject(project);
    const mismatches = report.issues.filter((issue) => issue.rule === 'track-kind-mismatch');
    expect(mismatches.map((issue) => issue.clipId).sort()).toEqual(['clp_audio_on_video', 'clp_img_on_audio', 'clp_silent_on_audio']);
    expect(mismatches.every((issue) => issue.severity === 'warning')).toBe(true);
    const fonts = report.issues.filter((issue) => issue.rule === 'font-unbundled');
    expect(fonts.map((issue) => issue.clipId).sort()).toEqual(['clp_custom', 'clp_run']);
    expect(fonts.every((issue) => issue.severity === 'info')).toBe(true);
    expect(fonts[0]!.message).toContain('not bundled in the project');
    expect(report.errors).toBe(0);
  });

  it('reports render readiness: blocking errors, warnings and counts', async () => {
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'ast_v.mp4'), 'placeholder', 'utf8');
    const ready = renderReadiness(base(), { root });
    expect(ready.ready).toBe(true);
    expect(ready.blocking).toEqual([]);
    expect(ready.warnings).toEqual([]);
    expect(ready.counts).toEqual({ clips: 1, assets: 1, missingFiles: 0, unbundledFonts: 0 });

    const missing = base({
      assets: [{ id: 'ast_v', kind: 'video', path: 'assets/ast_gone.mp4', duration: 10, width: 1920, height: 1080 }],
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          clips: [
            { id: 'clp_v', assetId: 'ast_v', start: 0, duration: 4 },
            { id: 'clp_bad', assetId: 'ast_missing', start: 0, duration: 1 },
          ],
        },
        { id: 'trk_cap', kind: 'caption', clips: [{ id: 'clp_text', start: 0, duration: 2, text: { value: 'Hi', fontFamily: 'Playfair Display', color: '#FFFFFF' } }] },
      ],
    });
    const blocked = renderReadiness(missing, { root });
    expect(blocked.ready).toBe(false);
    expect(blocked.blocking.map((issue) => issue.rule).sort()).toEqual(['missing-asset', 'missing-file']);
    expect(blocked.warnings).toEqual([]);
    expect(blocked.counts.clips).toBe(3);
    expect(blocked.counts.assets).toBe(1);
    expect(blocked.counts.missingFiles).toBe(1);
    expect(blocked.counts.unbundledFonts).toBe(1);
  });
});

describe('BP18 source audio lint', () => {
  it('warns when a picture clip mixes embedded video audio and stays quiet when muted', () => {
    const project = base({
      assets: [{ id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 1920, height: 1080, hasAudio: true }],
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          clips: [
            { id: 'clp_loud', assetId: 'ast_v', start: 0, duration: 2, volume: 1 },
            { id: 'clp_silent', assetId: 'ast_v', start: 2, duration: 2, volume: 0 },
            { id: 'clp_ramp', assetId: 'ast_v', start: 4, duration: 2, volume: 0, keyframes: { volume: [{ at: 0, value: 0 }, { at: 2, value: 1 }] } },
          ],
        },
        {
          id: 'trk_muted',
          kind: 'video',
          muted: true,
          clips: [{ id: 'clp_muted_track', assetId: 'ast_v', start: 0, duration: 2, volume: 1 }],
        },
      ],
    });
    const report = lintProject(project);
    const issues = report.issues.filter((issue) => issue.rule === 'source-audio-mix');
    expect(issues.map((issue) => issue.clipId).sort()).toEqual(['clp_loud', 'clp_ramp']);
    expect(issues.every((issue) => issue.severity === 'warning')).toBe(true);
    expect(issues[0]!.hint).toContain('volume to 0');
  });
});
