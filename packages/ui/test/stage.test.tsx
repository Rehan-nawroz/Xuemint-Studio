// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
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
});
