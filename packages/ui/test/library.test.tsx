// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Asset, Project } from '@xuemint/schema';
import { createEditorStore } from '../src/store/editor.js';
import { LibraryPanel, type LibrarySection } from '../src/library/LibraryPanel.js';
import type { StudioApi } from '../src/api/client.js';
import { makeProject, projectWithCaption } from './project-fixtures.js';
import { filterGradeStyle } from '../src/library/previews.js';

const stickerAsset: Asset = {
  id: 'ast_st',
  kind: 'image',
  path: 'assets/sticker-star.png',
  duration: null,
  width: 512,
  height: 512,
  hasAudio: false,
};

function fakeClient(initial: Project) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const posted: string[] = [];
  let project = initial;
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (path: string, body?: unknown) => {
      posted.push(path);
      if (path.includes('/stickers/')) return { asset: stickerAsset };
      ops.push(...(body as { ops: typeof ops }).ops);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return { client, ops, posted };
}

function setup(section: LibrarySection, options: { selection?: { trackId: string; clipId: string }; project?: Project } = {}) {
  const project = options.project ?? makeProject();
  const fake = fakeClient(project);
  const store = createEditorStore(fake.client);
  store.setState({
    status: 'ready',
    project,
    playhead: 1,
    ...(options.selection === undefined ? {} : { selection: options.selection }),
  });
  const onInsert = vi.fn();
  render(<LibraryPanel store={store} dir="trip" client={fake.client} section={section} onInsert={onInsert} />);
  return { fake, store, onInsert };
}

describe('LibraryPanel', () => {
  it('places a styled title from a text preset', async () => {
    const { fake } = setup('text');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add Punch' }));
    expect(fake.ops[0]).toMatchObject({ op: 'track.add', args: { kind: 'caption' } });
    expect(fake.ops[1]).toMatchObject({ op: 'clip.add', args: { start: 1, duration: 3 } });
    expect(fake.ops[2]).toMatchObject({
      op: 'clip.setText',
      args: { value: 'Your title', fontFamily: 'Arial Black', animation: 'pop', uppercase: true },
    });
  });

  it('grades every picture clip when nothing is selected', async () => {
    const { fake } = setup('filters');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add Noir' }));
    expect(fake.ops.length).toBeGreaterThan(0);
    for (const op of fake.ops) {
      expect(op).toMatchObject({ op: 'clip.update', args: { look: 'mono', lookStrength: 1 } });
    }
  });

  it('grades only the selection when one clip is picked', async () => {
    const { fake } = setup('filters', { selection: { trackId: 'trk_v', clipId: 'clp_a' } });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add Noir' }));
    expect(fake.ops).toHaveLength(1);
    expect(fake.ops[0]).toMatchObject({ op: 'clip.update', args: { trackId: 'trk_v', clipId: 'clp_a', look: 'mono' } });
  });

  it('moves the picture from an effect preset', async () => {
    const { fake } = setup('effects');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add Push In' }));
    expect(fake.ops[0]).toMatchObject({ op: 'clip.update', args: { motion: 'zoom-in', motionStrength: 0.8 } });
  });

  it('previews each effect on a still wearing its camera', () => {
    setup('effects');
    const card = screen.getByTestId('library-item-fx-push-in');
    const preview = card.querySelector('.creative__preview');
    const img = card.querySelector('.creative__preview-img');
    expect(preview?.getAttribute('data-motion')).toBe('zoom-in');
    expect(preview?.getAttribute('style')).toContain('--fx-strength');
    expect(img?.getAttribute('src')).toBe('/previews/desert-caravan.jpg');
  });

  it('previews each filter on a still wearing the grade and temperature wash', () => {
    setup('filters');
    const noir = screen.getByTestId('library-item-filter-noir');
    const noirImg = noir.querySelector('.creative__preview-img');
    // mono collapses saturation to zero, spelled the way the stage spells it
    expect(noirImg?.getAttribute('style') ?? '').toContain('saturate(0)');
    expect(noir.querySelector('.creative__preview-tint')).toBeNull();

    // a cool grade paints a blue wash; a warm one paints orange
    const night = screen.getByTestId('library-item-filter-night');
    expect(night.querySelector('.creative__preview-tint')).not.toBeNull();
    expect(filterGradeStyle({ id: 'x', name: 'x', category: 'mood', look: 'cool', lookStrength: 1, tone: {} }).tint).toBe('#4AA3FF');
    expect(filterGradeStyle({ id: 'x', name: 'x', category: 'mood', look: 'warm', lookStrength: 1, tone: {} }).tint).toBe('#FF9A3C');
  });

  it('styles captions through the track', async () => {
    const { fake } = setup('captions', { project: projectWithCaption() });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add Bold' }));
    expect(fake.ops).toHaveLength(1);
    expect(fake.ops[0]).toMatchObject({
      op: 'track.update',
      args: { trackId: 'trk_cap', caption: { fontFamily: 'Arial Black', position: 'bottom' } },
    });
  });

  it('dresses the whole film from a template', async () => {
    const { fake } = setup('templates');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add Clean Promo' }));
    const names = fake.ops.map((op) => op.op);
    expect(names).toContain('clip.update');
    expect(names).toContain('clip.setText');
    expect(names).toContain('track.update');
    expect(fake.ops.some((op) => op.args.look === 'mono')).toBe(true);
    expect(fake.ops.some((op) => op.args.transition !== undefined)).toBe(true);
  });

  it('brings a sticker in as a project asset', async () => {
    const { fake, onInsert } = setup('stickers');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add Star' }));
    expect(fake.posted).toContain('/api/projects/trip/stickers/sticker-star');
    expect(onInsert).toHaveBeenCalledWith(stickerAsset);
  });

  it('narrows the grid by category and by search', async () => {
    setup('text');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Titles' }));
    expect(screen.getByRole('button', { name: 'Add Punch' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Light Sub' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'All' }));
    await user.type(screen.getByLabelText('Search text'), 'editorial');
    expect(screen.getByRole('button', { name: 'Add Editorial' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Punch' })).toBeNull();
  });

  it('remembers a favorite per section', async () => {
    setup('text');
    const star = screen.getByRole('button', { name: 'Favorite Punch' });
    expect(star).toHaveAttribute('aria-pressed', 'false');
    await userEvent.setup().click(star);
    expect(star).toHaveAttribute('aria-pressed', 'true');
  });

  it('sends slider values as clip updates', () => {
    const { fake } = setup('adjustments');
    fireEvent.change(screen.getByLabelText(/brightness/i), { target: { value: '0.4' } });
    expect(fake.ops.at(-1)).toMatchObject({ op: 'clip.update', args: { brightness: 0.4 } });
  });

  it('says plainly when the film has no audio yet', () => {
    const { onInsert } = setup('audio');
    expect(screen.getByText(/no audio in this film yet/i)).toBeInTheDocument();
    expect(onInsert).not.toHaveBeenCalled();
  });
});