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

  it('draws no caption for a hidden track', () => {
    render(<Stage store={storeWith(projectWithCaption({ hidden: true }))} />);
    expect(screen.queryByText('Hello')).not.toBeInTheDocument();
  });

  it('drags from the pointer-down position and locks an axis with Shift', () => {
    render(<Stage store={storeWith()} />);
    const layer = screen.getByTestId('stage-video').parentElement;
    if (layer === null) throw new Error('The stage layer is missing');
    expect(layer).toHaveStyle({ left: '0px', top: '0px' });

    fireEvent.pointerDown(layer, { pointerId: 1, clientX: 50, clientY: 50, button: 0 });
    fireEvent.pointerMove(layer, { pointerId: 1, clientX: 90, clientY: 70 });
    expect(layer).toHaveStyle({ left: '40px', top: '20px' });

    fireEvent.pointerMove(layer, { pointerId: 1, clientX: 130, clientY: 90, shiftKey: true });
    expect(layer).toHaveStyle({ left: '80px', top: '0px' });
  });
});
