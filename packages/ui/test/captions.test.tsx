// @vitest-environment jsdom
import './setup.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CaptionsPanel } from '../src/captions/CaptionsPanel.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import type { Project } from '@mintdit/schema';
import { projectWithCaption } from './project-fixtures.js';

function fakeClient(project: Project = projectWithCaption()) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: typeof ops }).ops);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return { client, ops };
}

function renderCaptions(project = projectWithCaption()) {
  const fake = fakeClient(project);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, playhead: 0 });
  render(<CaptionsPanel store={store} dir="trip" />);
  return fake;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('CaptionsPanel', () => {
  it('edits the words of a cue after a pause', async () => {
    vi.useFakeTimers();
    const fake = renderCaptions();
    fireEvent.change(screen.getByLabelText(/cue 1 text/i), { target: { value: 'Hello!' } });
    expect(fake.ops).toHaveLength(0);
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(fake.ops).toEqual([{ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello!' } }]);
  });

  it('adds a cue at the playhead', async () => {
    const fake = renderCaptions();
    await userEvent.setup().click(screen.getByRole('button', { name: /add cue/i }));
    expect(fake.ops[0]).toMatchObject({
      op: 'clip.add',
      args: { trackId: 'trk_cap', start: 0, duration: 1, text: { value: 'New caption' } },
    });
  });

  it('lists cues and links the export', () => {
    renderCaptions();
    expect(screen.getByDisplayValue('Hello')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /download srt/i })).toHaveAttribute('href', 'api/projects/trip/subtitles?format=srt');
  });
});
