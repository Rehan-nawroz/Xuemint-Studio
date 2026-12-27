// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Inspector } from '../src/inspector/Inspector.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import type { Project } from '@xuemint/schema';
import { projectWithCaption } from './project-fixtures.js';

function setup(project: Project = projectWithCaption()) {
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
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, selection: { trackId: 'trk_cap', clipId: 'clp_c' } });
  const view = render(<Inspector store={store} dir="trip" />);
  return { ops, store, container: view.container };
}

describe('TextPanel', () => {
  it('opens on the selected text layer with its words and look controls', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Text' })).toBeInTheDocument();
    expect(screen.getByLabelText('Text content')).toHaveValue('Hello');
    expect(screen.getByLabelText('Font')).toHaveValue('Arial');
    expect(screen.getByLabelText('Size')).toHaveValue(48);
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Transform')).toBeInTheDocument();
    expect(screen.getByText('Fill & outline')).toBeInTheDocument();
    expect(screen.getAllByText('Shadow').length).toBeGreaterThan(0);
    expect(screen.getByText('Background')).toBeInTheDocument();
  });

  it('sends an edited draft on blur', () => {
    const { ops } = setup();
    const textarea = screen.getByLabelText('Text content');
    fireEvent.change(textarea, { target: { value: 'Hello there' } });
    fireEvent.blur(textarea);
    expect(ops).toEqual([{ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello there' } }]);
  });

  it('toggles weight, case and alignment through clip.setText', () => {
    const { ops } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uppercase' }));
    fireEvent.click(screen.getByRole('button', { name: 'Align left' }));
    expect(ops).toEqual([
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', bold: true } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', uppercase: true } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', align: 'left' } },
    ]);
  });

  it('applies a preset look and raises an entrance when it animates', () => {
    const { ops } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cinema preset' }));
    expect(ops[0]).toMatchObject({
      op: 'clip.setText',
      args: {
        clipId: 'clp_c',
        value: 'Hello',
        fontFamily: 'Arial Black',
        fontSize: 56,
        bold: true,
        outlineWidth: 7,
        animation: 'rise',
      },
    });
    expect(ops).toHaveLength(1);
  });

  it('sets an animation from the animation tab', () => {
    const { ops } = setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Animation' }));
    fireEvent.click(screen.getByRole('button', { name: /Rise/ }));
    expect(ops).toEqual([{ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', animation: 'rise' } }]);
  });

  it('shows a free position and returns the layer to the frame centre', () => {
    const project = projectWithCaption();
    const text = project.tracks[1]!.clips[0]!.text!;
    text.x = 0.2;
    text.y = 0.3;
    const { ops } = setup(project);
    expect(screen.getByLabelText('Horizontal')).toHaveValue(20);
    expect(screen.getByLabelText('Vertical')).toHaveValue(30);
    fireEvent.click(screen.getByRole('button', { name: 'Centre on frame' }));
    expect(ops).toEqual([
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', x: null, y: null } },
    ]);
  });

  it('resets the look and placement together', () => {
    const project = projectWithCaption();
    project.tracks[1]!.clips[0]!.text!.bold = true;
    project.tracks[1]!.clips[0]!.scale = 1.4;
    const { ops } = setup(project);
    fireEvent.click(screen.getByRole('button', { name: 'Reset style' }));
    expect(ops).toEqual([
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', resetStyle: true } },
      {
        op: 'clip.update',
        args: { clipId: 'clp_c', scale: 1, rotation: 0, opacity: 1, fadeIn: 0, fadeOut: 0 },
      },
    ]);
  });

  it('clears the selection from Done', () => {
    const { store } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(store.getState().selection).toBeNull();
  });

  it('keeps a locked text layer read-only', () => {
    const locked = projectWithCaption();
    locked.tracks[1]!.locked = true;
    setup(locked);
    expect(screen.getByLabelText('Text content')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Bold' })).toBeDisabled();
    expect(screen.getByText(/track is locked/i)).toBeInTheDocument();
  });

  it('styles just the selected words as an inline run', () => {
    const { ops } = setup();
    const textarea = screen.getByLabelText('Text content') as HTMLTextAreaElement;
    const bold = screen.getByRole('button', { name: 'Bold selection' });
    expect(bold).toBeDisabled();
    textarea.setSelectionRange(0, 5);
    fireEvent.mouseUp(textarea);
    expect(bold).not.toBeDisabled();
    fireEvent.click(bold);
    expect(ops).toEqual([
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', runs: [{ start: 0, end: 5, bold: true }] } },
    ]);
  });

  it('toggles a run off and clears run styling', () => {
    const project = projectWithCaption();
    project.tracks[1]!.clips[0]!.text!.runs = [{ start: 0, end: 5, bold: true, color: '#FF0000' }];
    const { ops } = setup(project);
    const textarea = screen.getByLabelText('Text content') as HTMLTextAreaElement;
    textarea.setSelectionRange(0, 5);
    fireEvent.mouseUp(textarea);
    expect(screen.getByRole('button', { name: 'Bold selection' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Bold selection' }));
    expect(ops[0]).toEqual({
      op: 'clip.setText',
      args: { clipId: 'clp_c', value: 'Hello', runs: [{ start: 0, end: 5, color: '#FF0000' }] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection style' }));
    expect(ops[1]).toEqual({ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', runs: [] } });
  });

  it('switches to a gradient fill and edits its end colour and angle', () => {
    const gradient = projectWithCaption({ style: { fill: 'gradient', fillColor2: '#00FF00' } });
    const { ops } = setup(gradient);
    fireEvent.change(screen.getByLabelText('Gradient angle'), { target: { value: '90' } });
    fireEvent.blur(screen.getByLabelText('Gradient angle'));
    expect(ops).toEqual([{ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', fillAngle: 90 } }]);
    expect(screen.getByLabelText('Gradient end')).toHaveValue('#00ff00');
    expect(screen.getByRole('button', { name: 'Gradient' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('switches a solid fill to a gradient', () => {
    const { ops } = setup(projectWithCaption());
    expect(screen.queryByLabelText('Gradient angle')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gradient' }));
    expect(ops).toEqual([{ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', fill: 'gradient' } }]);
  });

  it('reveals text by word or letter with an interval', () => {
    const words = projectWithCaption({ style: { reveal: 'words', revealInterval: 0.25 } });
    const { ops } = setup(words);
    fireEvent.click(screen.getByRole('tab', { name: 'Animation' }));
    expect(screen.getByRole('button', { name: 'By word' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText('Reveal interval'), { target: { value: '0.4' } });
    fireEvent.blur(screen.getByLabelText('Reveal interval'));
    expect(ops).toEqual([{ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', revealInterval: 0.4 } }]);
  });

  it('offers the full animation catalogue and sets the newer looks', () => {
    const { ops, container } = setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Animation' }));
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.text-animation'));
    expect(buttons).toHaveLength(34);
    const labels = buttons.map((button) => button.querySelector('span:last-child')?.textContent);
    for (const label of [
      'Slide left',
      'Slide right',
      'Slide up',
      'Slide down',
      'Flip',
      'Spin',
      'Swing',
      'Bounce',
      'Elastic',
      'Wave',
      'Scatter',
      'Glitch',
      'Flicker',
      'Wipe',
      'Shutter',
      'Focus',
      'Typewriter',
      'Karaoke',
      'Sway',
      'Iris',
      'Diagonal',
      'Blinds',
      'Clock',
      'Split',
      'Curtain',
    ]) {
      expect(labels).toContain(label);
    }
    fireEvent.click(screen.getByRole('button', { name: /Glitch/ }));
    fireEvent.click(screen.getByRole('button', { name: /Typewriter/ }));
    fireEvent.click(screen.getByRole('button', { name: /Karaoke/ }));
    fireEvent.click(screen.getByRole('button', { name: /Blinds/ }));
    expect(ops.map((entry) => entry.args.animation)).toEqual(['glitch', 'typewriter', 'karaoke', 'blinds']);
  });

  it('edits the text effect controls', () => {
    const { ops } = setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Animation' }));
    const glow = screen.getByLabelText('Glow');
    fireEvent.change(glow, { target: { value: '12' } });
    fireEvent.blur(glow);
    const glowColor = screen.getByLabelText('Glow color');
    fireEvent.change(glowColor, { target: { value: '#00ffcc' } });
    fireEvent.blur(glowColor);
    fireEvent.change(screen.getByLabelText('Frame'), { target: { value: 'dashed' } });
    fireEvent.change(screen.getByLabelText('Texture'), { target: { value: 'grunge' } });
    fireEvent.change(screen.getByLabelText('Blend mode'), { target: { value: 'screen' } });
    fireEvent.change(screen.getByLabelText('Easing'), { target: { value: 'back' } });
    fireEvent.change(screen.getByLabelText('Exit animation'), { target: { value: 'glitch' } });
    const extrude = screen.getByLabelText('Extrude depth');
    fireEvent.change(extrude, { target: { value: '8' } });
    fireEvent.blur(extrude);
    const rgb = screen.getByLabelText('RGB split');
    fireEvent.change(rgb, { target: { value: '99' } });
    fireEvent.blur(rgb);
    expect(ops).toEqual([
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', glow: 12 } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', glowColor: '#00ffcc' } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', frame: 'dashed' } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', texture: 'grunge' } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', textBlend: 'screen' } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', easing: 'back' } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', exitAnimation: 'glitch' } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', extrude: 8 } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', rgbSplit: 30 } },
    ]);
  });

  it('edits the karaoke highlight colour and clamps the curve angle', () => {
    const { ops } = setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Animation' }));
    const highlight = screen.getByLabelText('Highlight color');
    expect(highlight).toHaveValue('#ffd166');
    fireEvent.change(highlight, { target: { value: '#00ff00' } });
    fireEvent.blur(highlight);
    expect(ops[0]).toEqual({
      op: 'clip.setText',
      args: { clipId: 'clp_c', value: 'Hello', highlightColor: '#00ff00' },
    });
    const curve = screen.getByLabelText('Curve');
    fireEvent.change(curve, { target: { value: '45' } });
    fireEvent.blur(curve);
    expect(ops[1]).toEqual({ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', curve: 45 } });
    fireEvent.change(curve, { target: { value: '500' } });
    fireEvent.blur(curve);
    expect(ops[2]).toEqual({ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', curve: 180 } });
  });

  it('lists, removes and uploads project fonts', async () => {
    const project = projectWithCaption();
    project.fonts = [{ id: 'fnt_a', family: 'Zmpct', path: 'fonts/fnt_a.ttf', sha256: 'abc', axes: [] }];
    const { ops, container } = setup(project);
    expect(screen.getByRole('option', { name: 'Zmpct' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Zmpct' }));
    expect(ops).toEqual([{ op: 'font.remove', args: { fontId: 'fnt_a' } }]);

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ font: project.fonts[0] }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const input = container.querySelector('input[type="file"]') as HTMLInputElement;
      const file = new File(['font-bytes'], 'Zmpct.ttf', { type: 'font/ttf' });
      fireEvent.change(input, { target: { files: [file] } });
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('api/projects/trip/fonts?name=Zmpct.ttf');
      expect(init.method).toBe('PUT');
      expect((init.headers as Record<string, string>)['x-xuemint-studio']).toBe('1');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
