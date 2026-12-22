// @vitest-environment jsdom
import './setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Asset } from '@xuemint/schema';
import { MediaMismatchDialog } from '../src/media/MediaMismatchDialog.js';
import { ASSET_DRAG_AUDIO, ASSET_DRAG_VIDEO, draggedAssetKind, draggedAssetId } from '../src/media/asset-drag.js';
import {
  buildMediaBatchInsert,
  buildMediaInsert,
  matchProjectOps,
  mediaFitLabel,
  mediaSettingsMismatch,
  nextFreeStart,
  projectFitLabel,
} from '../src/media/media-fit.js';
import { makeProject } from './project-fixtures.js';

const video: Asset = {
  id: 'ast_wide',
  kind: 'video',
  path: 'assets/wide.mp4',
  duration: 8,
  width: 1680,
  height: 944,
  fps: 60,
  hasAudio: true,
};

describe('media fit', () => {
  it('describes the picture and frame-rate mismatch in the project', () => {
    const project = makeProject({ width: 1920, height: 1080, fps: 25 });
    expect(mediaSettingsMismatch(project, video)).toBe(true);
    expect(mediaFitLabel(video)).toBe('1680 × 944 · 60 fps');
    expect(projectFitLabel(project)).toBe('1920 × 1080 · 25 fps');
    expect(matchProjectOps(project, video)).toEqual([
      { op: 'project.update', args: { width: 1680, height: 944, fps: 60 } },
    ]);
  });

  it('ignores audio and stills that have no conflicting metadata', () => {
    const project = makeProject({ width: 1920, height: 1080, fps: 25 });
    const audio: Asset = { id: 'ast_a', kind: 'audio', path: 'assets/a.mp3', duration: 4, width: null, height: null, hasAudio: true };
    expect(mediaSettingsMismatch(project, audio)).toBe(false);
    expect(matchProjectOps(project, audio)).toEqual([]);
  });

  it('honours an explicit drop target and places Add after the last occupied span', () => {
    const project = makeProject({ width: 1920, height: 1080, fps: 25 });
    const dropped = buildMediaInsert(project, video, { start: 0 }, 0, true);
    expect(dropped).not.toBeNull();
    expect(dropped?.start).toBe(0);
    expect(dropped?.ops[0]).toEqual({ op: 'project.update', args: { width: 1680, height: 944, fps: 60 } });
    expect(dropped?.ops[1]).toMatchObject({ op: 'clip.add', args: { assetId: 'ast_wide', start: 0, duration: 8 } });

    const added = buildMediaInsert(project, video, {}, 0, true);
    expect(added?.start).toBe(2);
    expect(added?.ops[1]).toMatchObject({ op: 'clip.add', args: { assetId: 'ast_wide', start: 2, duration: 8 } });
  });

  it('creates a compatible track when none exists and refuses a wrong drop target', () => {
    const project = makeProject({ tracks: [], assets: [] });
    const plan = buildMediaInsert(project, video, {}, 4, false);
    expect(plan?.ops[0]).toMatchObject({ op: 'track.add', args: { kind: 'video' } });
    expect(plan?.ops[1]).toMatchObject({ op: 'clip.add', args: { start: 4 } });

    const audioTrack = makeProject({ tracks: [{ ...makeProject().tracks[0]!, id: 'trk_a', kind: 'audio', clips: [] }] });
    expect(buildMediaInsert(audioTrack, video, { trackId: 'trk_a' }, 0, false)).toBeNull();
  });

  it('finds free space without pushing a clip backwards', () => {
    const project = makeProject();
    expect(nextFreeStart(project.tracks[0]!, 1, 3)).toBe(2);
    expect(nextFreeStart(project.tracks[0]!, 5, 3)).toBe(5);
  });

  it('places stills one after another in one batch', () => {
    const project = makeProject({ tracks: [], assets: [] });
    const still = (id: string): Asset => ({ id, kind: 'image', path: `assets/${id}.png`, duration: null, width: 320, height: 180, hasAudio: false });
    const plan = buildMediaBatchInsert(project, [still('ast_one'), still('ast_two')], {}, 1);
    expect(plan).not.toBeNull();
    expect(plan?.ops.filter((op) => op.op === 'track.add')).toHaveLength(1);
    const adds = plan?.ops.filter((op) => op.op === 'clip.add') ?? [];
    expect(adds[0]).toMatchObject({ args: { start: 1, duration: 4 } });
    expect(adds[1]).toMatchObject({ args: { start: 5, duration: 4 } });
    expect(plan?.placements.map((placement) => placement.start)).toEqual([1, 5]);
  });

  it('refuses a batch that mixes kinds on one drop target', () => {
    const project = makeProject();
    const audio: Asset = { id: 'ast_a', kind: 'audio', path: 'assets/a.mp3', duration: 4, width: null, height: null, hasAudio: true };
    const image: Asset = { id: 'ast_i', kind: 'image', path: 'assets/i.png', duration: null, width: 320, height: 180, hasAudio: false };
    expect(buildMediaBatchInsert(project, [audio, image], { trackId: 'trk_v' }, 0)).toBeNull();
  });
  it('reads the media kind from the drag type during dragover', () => {
    expect(draggedAssetKind([ASSET_DRAG_VIDEO, 'text/plain'])).toBe('video');
    expect(draggedAssetKind([ASSET_DRAG_AUDIO, ASSET_DRAG_VIDEO])).toBe('audio');
    expect(draggedAssetKind(['text/plain'])).toBeNull();
    expect(draggedAssetId({ getData: (type) => (type === 'text/plain' ? 'xuemint:ast_a' : '') })).toBe('ast_a');
  });
});

describe('media mismatch dialog', () => {
  const project = makeProject({ width: 1920, height: 1080, fps: 25 });

  it('offers both fits and closes as keep-current', async () => {
    const user = userEvent.setup();
    const choose = vi.fn();
    render(<MediaMismatchDialog asset={video} project={project} onChoose={choose} />);

    expect(screen.getByRole('dialog', { name: 'Xuemint Studio' })).toBeInTheDocument();
    expect(screen.getByText(/resolution or frame rate doesn't match/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1680 × 944 · 60 fps/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1920 × 1080 · 25 fps/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(choose).toHaveBeenCalledWith('keep', false);
  });

  it('passes the remembered choice to either action and handles Escape', async () => {
    const user = userEvent.setup();
    const choose = vi.fn();
    const { unmount } = render(<MediaMismatchDialog asset={video} project={project} onChoose={choose} />);

    await user.click(screen.getByLabelText("Don't show this again"));
    await user.click(screen.getByRole('button', { name: /1680 × 944 · 60 fps/ }));
    expect(choose).toHaveBeenCalledWith('match', true);
    unmount();

    render(<MediaMismatchDialog asset={video} project={project} onChoose={choose} />);
    await user.keyboard('{Escape}');
    expect(choose).toHaveBeenCalledWith('keep', false);
  });
});