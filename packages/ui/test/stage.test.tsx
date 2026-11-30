// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createEditorStore } from '../src/store/editor.js';
import { Stage } from '../src/preview/Stage.js';
import type { StudioApi } from '../src/api/client.js';
import { projectWithCaption } from './project-fixtures.js';

function storeWith(project = projectWithCaption()) {
  const client = { get: async () => ({}), post: async () => ({}), del: async () => undefined, sse: () => () => {} } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead: 0.5 });
  return store;
}

describe('Stage', () => {
  it('renders one video element per visible clip and the caption text', () => {
    render(<Stage store={storeWith(projectWithCaption())} />);
    expect(screen.getAllByTestId('stage-video')).toHaveLength(1);
    expect(screen.getByText('Hello')).toBeInTheDocument();
  });


  it('clips the fitted picture to the kept crop and flips the picture itself', () => {
    const project = projectWithCaption();
    const clip = project.tracks[0]!.clips[0]!;
    clip.crop = { left: 0.1, top: 0.2, right: 0.3, bottom: 0.4 };
    clip.flipH = true;
    clip.brightness = 0.2;
    render(<Stage store={storeWith(project)} />);
    const video = screen.getByTestId('stage-video');
    expect(video.closest('.stage__visual')).toHaveStyle({ clipPath: 'inset(20% 30% 40% 10%)' });
    expect(video).toHaveStyle({ filter: 'brightness(1.2)', transform: 'scale(-1, 1)' });
  });
  it('draws a free text layer with its own look, scale and rotation', () => {
    const project = projectWithCaption();
    const clip = project.tracks[1]!.clips[0]!;
    clip.text = { ...clip.text!, x: 0.25, y: 0.75, fontFamily: 'Georgia', fontSize: 72, bold: true };
    clip.scale = 2;
    clip.rotation = 15;
    clip.opacity = 0.8;
    render(<Stage store={storeWith(project)} />);
    const text = screen.getByRole('button', { name: 'Text: Hello' });
    expect(text).toHaveStyle({ fontFamily: 'Georgia', fontSize: '144px', fontWeight: '700', opacity: '0.8' });
    expect(text.parentElement).toHaveClass('stage-captions__cue--free');
    expect(text.parentElement?.style.left).toBe('25%');
    expect(text.parentElement?.style.top).toBe('75%');
    expect(text.style.transform).toContain('rotate(15deg)');
  });

  it('pads a text box with the same border width the film renders', () => {
    const project = projectWithCaption();
    project.tracks[1]!.clips[0]!.text = {
      ...project.tracks[1]!.clips[0]!.text!,
      box: true,
      outlineWidth: 6,
      boxColor: '#101010',
      boxOpacity: 0.5,
    };
    render(<Stage store={storeWith(project)} />);
    expect(screen.getByRole('button', { name: 'Text: Hello' })).toHaveStyle({
      padding: '6px',
      backgroundColor: 'rgba(16, 16, 16, 0.5)',
    });
  });

  it('draws no caption for a hidden track', () => {
    render(<Stage store={storeWith(projectWithCaption({ hidden: true }))} />);
    expect(screen.queryByText('Hello')).not.toBeInTheDocument();
  });

  it('selects a text layer by clicking it in the preview', () => {
    const store = storeWith();
    render(<Stage store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'Text: Hello' }));
    expect(store.getState().selection).toEqual({ trackId: 'trk_cap', clipId: 'clp_c' });
    expect(screen.getByRole('button', { name: 'Text: Hello' })).toHaveAttribute('aria-current', 'true');
  });

  it('drags from the pointer-down position and locks an axis with Shift', () => {
    render(<Stage store={storeWith()} />);
    const layer = screen.getByTestId('stage-video').closest('.stage__layer');
    if (layer === null) throw new Error('The stage layer is missing');
    expect(layer).toHaveStyle({ left: '0px', top: '0px' });

    fireEvent.pointerDown(layer, { pointerId: 1, clientX: 50, clientY: 50, button: 0 });
    fireEvent.pointerMove(layer, { pointerId: 1, clientX: 90, clientY: 70 });
    expect(layer).toHaveStyle({ left: '40px', top: '20px' });

    fireEvent.pointerMove(layer, { pointerId: 1, clientX: 130, clientY: 90, shiftKey: true });
    expect(layer).toHaveStyle({ left: '80px', top: '0px' });
  });
});
