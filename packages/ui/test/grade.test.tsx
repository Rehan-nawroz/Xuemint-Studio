// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GRADE_NONE, neutralGrade, type Grade, type Project } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { Stage } from '../src/preview/Stage.js';
import { needsCanvas } from '../src/preview/model.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack, projectWithCaption } from './project-fixtures.js';

function fakeClient(initial: Project) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  let current = initial;
  const client = {
    get: async () => ({ project: current, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: typeof ops }).ops);
      return { project: current, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return {
    client,
    ops,
    setProject(project: Project) {
      current = project;
    },
  };
}

function renderInspector(project: Project, dir = '') {
  const fake = fakeClient(project);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, selection: { trackId: 'trk_v', clipId: 'clp_a' } });
  render(<Inspector store={store} dir={dir} />);
  return fake;
}

async function typeInto(user: ReturnType<typeof userEvent.setup>, label: string | RegExp, value: string): Promise<void> {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  await user.type(input, `${value}{Enter}`);
}

const gradedProject = (grade: Grade, extra: Partial<Project> = {}) =>
  makeProject({ tracks: [makeTrack({ clips: [makeClip({ grade })] })], ...extra });

describe('advanced grade editor', () => {
  it('sends light, levels, wheel, HSL band, split and effect edits as grade patches', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(gradedProject(GRADE_NONE));

    const section = screen.getByRole('region', { name: 'Advanced grade' });
    expect(within(section).getByRole('group', { name: 'Light' })).toBeInTheDocument();
    expect(within(section).getByRole('group', { name: 'Curves' })).toBeInTheDocument();
    expect(within(section).getByRole('group', { name: 'HSL secondaries' })).toBeInTheDocument();

    await typeInto(user, 'Exposure (EV)', '1.5');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', grade: { exposure: 1.5 } } });

    await typeInto(user, 'Hue (°)', '30');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', grade: { hue: 30 } } });

    await typeInto(user, 'Vibrance', '0.4');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', grade: { vibrance: 0.4 } } });

    await typeInto(user, 'Input black', '0.2');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { levels: { inBlack: 0.2 } } },
    });

    await typeInto(user, 'Gamma', '1.4');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { levels: { gamma: 1.4 } } },
    });

    await typeInto(user, 'Lift R', '0.3');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { wheels: { lift: { r: 0.3 } } } },
    });

    await typeInto(user, 'Red Saturation', '-0.5');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { hsl: { red: { saturation: -0.5 } } } },
    });

    const split = screen.getByRole('group', { name: 'Split tone' });
    const highlights = within(split).getByLabelText('Highlight tint');
    fireEvent.change(highlights, { target: { value: '#FF8800' } });
    fireEvent.blur(highlights);
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { split: { highlights: '#ff8800' } } },
    });

    await typeInto(user, 'Vignette', '0.6');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { effects: { vignette: 0.6 } } },
    });

    await typeInto(user, 'Glow radius', '20');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { effects: { glowRadius: 20 } } },
    });

    await user.click(within(section).getByRole('button', { name: 'Reset grade' }));
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', grade: GRADE_NONE } });
  });

  it('commits valid curve points and refuses a malformed or unsorted table', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(gradedProject(GRADE_NONE));
    const curves = screen.getByRole('group', { name: 'Curves' });
    const master = within(curves).getByLabelText('Master curve');

    await user.type(master, '0,0 0.5,0.6 1,1');
    fireEvent.blur(master);
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        grade: { curves: { master: [{ x: 0, y: 0 }, { x: 0.5, y: 0.6 }, { x: 1, y: 1 }] } },
      },
    });

    const before = fake.ops.length;
    await user.clear(master);
    await user.type(master, '1,1 0.5,0.2');
    fireEvent.blur(master);
    expect(master).toHaveAttribute('aria-invalid', 'true');
    expect(within(master.closest('label') as HTMLElement).getByText(/sorted by x/i)).toBeInTheDocument();
    expect(fake.ops.length).toBe(before);

    await user.clear(master);
    await user.type(master, 'banana');
    fireEvent.blur(master);
    expect(master).toHaveAttribute('aria-invalid', 'true');
    expect(fake.ops.length).toBe(before);
  });

  it('shows a stored curve as text and edits the red channel', async () => {
    const user = userEvent.setup();
    const grade: Grade = { ...neutralGrade(), curves: { master: [{ x: 0, y: 0 }, { x: 1, y: 1 }], red: [], green: [], blue: [] } };
    const fake = renderInspector(gradedProject(grade));
    expect(screen.getByLabelText('Master curve')).toHaveValue('0,0 1,1');
    const red = screen.getByLabelText('Red curve');
    await user.type(red, '0,0.1 1,0.9');
    fireEvent.blur(red);
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        grade: { curves: { red: [{ x: 0, y: 0.1 }, { x: 1, y: 0.9 }] } },
      },
    });

    const curveMaster = screen.getByLabelText('Master curve');
    await user.clear(curveMaster);
    fireEvent.blur(curveMaster);
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { curves: { master: [] } } },
    });
  });

  it('picks a project LUT, sets its strength and clears it', async () => {
    const user = userEvent.setup();
    const lut = { id: 'lut_a', name: 'Sepia', path: 'luts/lut_a.cube', size: 2, sha256: 'abc' };
    const fake = renderInspector(gradedProject(GRADE_NONE, { luts: [lut] }));
    const choose = screen.getByTestId('grade-lut-select');

    await user.selectOptions(choose, 'lut_a');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { lut: { id: 'lut_a', intensity: 1 } } },
    });

    cleanup();
    const withLut = gradedProject({ ...neutralGrade(), lut: { id: 'lut_a', intensity: 0.5 } }, { luts: [lut] });
    const editing = renderInspector(withLut);
    const strength = screen.getByLabelText('LUT strength');
    expect(strength).toHaveValue(0.5);
    await user.clear(strength);
    await user.type(strength, '0.8{Enter}');
    expect(editing.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { lut: { id: 'lut_a', intensity: 0.8 } } },
    });

    await user.selectOptions(screen.getByTestId('grade-lut-select'), '');
    expect(editing.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', grade: { lut: null } },
    });
  });

  it('uploads a .cube LUT, selects it and removes it with its clip reference', async () => {
    const user = userEvent.setup();
    const lut = { id: 'lut_new', name: 'Teal', path: 'luts/lut_new.cube', size: 2, sha256: 'def' };
    const initial = gradedProject(GRADE_NONE);
    const fake = renderInspector(initial, 'trip');
    fake.setProject({ ...initial, luts: [lut], revision: 4 });

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ lut }),
    })) as unknown as typeof fetch;
    vi.stubGlobal('fetch', fetchMock);
    try {
      const input = screen.getByTestId('grade-lut-upload');
      const file = new File(['LUT_3D_SIZE 2\n'], 'teal.cube', { type: 'application/octet-stream' });
      fireEvent.change(input, { target: { files: [file] } });
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const [url, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
      expect(url).toBe('api/projects/trip/luts?name=teal.cube');
      expect(init.method).toBe('PUT');
      await waitFor(() =>
        expect(fake.ops.at(-1)).toEqual({
          op: 'clip.update',
          args: { clipId: 'clp_a', grade: { lut: { id: 'lut_new', intensity: 1 } } },
        }),
      );
      const list = await screen.findByRole('list', { name: 'Project LUTs' });
      expect(within(list).getByText('Teal')).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }

    cleanup();
    const removing = renderInspector(
      gradedProject({ ...neutralGrade(), lut: { id: 'lut_new', intensity: 1 } }, { luts: [lut] }),
    );
    await user.click(screen.getByRole('button', { name: 'Remove Teal' }));
    expect(removing.ops).toEqual([
      { op: 'clip.update', args: { clipId: 'clp_a', grade: { lut: null } } },
      { op: 'lut.remove', args: { lutId: 'lut_new' } },
    ]);
  });

  it('reports a failed LUT upload without changing the clip', async () => {
    renderInspector(gradedProject(GRADE_NONE), 'trip');
    const fetchMock = vi.fn(async () => ({
      ok: false,
      json: async () => ({ error: { message: 'teal.txt is not a .cube LUT file.' } }),
    })) as unknown as typeof fetch;
    vi.stubGlobal('fetch', fetchMock);
    try {
      const input = screen.getByTestId('grade-lut-upload');
      fireEvent.change(input, { target: { files: [new File(['x'], 'teal.txt')] } });
      expect(await screen.findByRole('alert')).toHaveTextContent('is not a .cube LUT file');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('grade preview', () => {
  function storeWith(project: Project) {
    const client = {
      get: async () => ({ project, history: [] }),
      post: async () => ({ project, history: [] }),
      del: async () => undefined,
      sse: () => () => {},
    } as StudioApi;
    const store = createEditorStore(client);
    store.setState({ status: 'ready', project, playhead: 0.5 });
    return store;
  }

  it('needs the pixel canvas only for a non-neutral grade or a colour key', () => {
    expect(needsCanvas(makeClip())).toBe(false);
    expect(needsCanvas(makeClip({ grade: { ...neutralGrade(), lut: { id: 'lut_a', intensity: 1 } } }))).toBe(true);
    expect(needsCanvas(makeClip({ grade: { ...neutralGrade(), exposure: 0.5 } }))).toBe(true);
    expect(needsCanvas(makeClip({ selective: { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null } }))).toBe(true);
    expect(
      needsCanvas(
        makeClip({
          mask: [
            {
              shape: 'rect',
              points: [{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 }],
              feather: 0.04,
              invert: false,
              opacity: 1,
              mode: 'hide',
              color: '#000000',
              blurRadius: 12,
              keyframes: [],
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('moves invert into the canvas path when an advanced grade is set', () => {
    const plain = makeProject({ tracks: [makeTrack({ clips: [makeClip({ invert: 0.5 })] })] });
    const { container } = render(<Stage store={storeWith(plain)} />);
    const video = screen.getByTestId('stage-video');
    expect(video).toHaveStyle({ filter: 'invert(0.5)' });
    expect(screen.queryByTestId('stage-keyed')).not.toBeInTheDocument();
    expect(container.querySelector('.stage__scopes')).toBeNull();
    cleanup();

    const graded = gradedProject({ ...neutralGrade(), exposure: 1 });
    graded.tracks[0]!.clips[0]!.invert = 0.5;
    render(<Stage store={storeWith(graded)} />);
    const hidden = screen.getByTestId('stage-video');
    expect(hidden).toHaveStyle({ visibility: 'hidden' });
    expect(hidden).not.toHaveStyle({ filter: 'invert(0.5)' });
    expect(screen.getByTestId('stage-keyed')).toBeInTheDocument();
  });

  it('shows the chosen scopes overlay and hides it when off', () => {
    const project = projectWithCaption();
    const results = ['histogram', 'waveform', 'vectorscope'] as const;
    for (const mode of results) {
      cleanup();
      render(<Stage store={storeWith(project)} scopes={mode} />);
      const scopes = screen.getByTestId('stage-scopes');
      expect(scopes).toHaveAttribute('data-mode', mode);
      expect(scopes).toHaveClass('stage__scopes');
    }
    cleanup();
    render(<Stage store={storeWith(project)} scopes="off" />);
    expect(screen.queryByTestId('stage-scopes')).not.toBeInTheDocument();
  });
});
