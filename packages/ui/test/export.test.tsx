// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JobEvent } from '@xuemint/schema';
import { ExportPanel } from '../src/export/ExportPanel.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeProject } from './project-fixtures.js';

type CacheStats = { stills: { count: number; bytes: number }; renders: { count: number; bytes: number } };

function fakeClient(project = makeProject(), options: { jobs?: unknown[]; cache?: CacheStats } = {}) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  let listener: ((event: JobEvent) => void) | null = null;
  const client = {
    get: async (path: string) => {
      if (path === 'api/jobs') return { jobs: options.jobs ?? [] };
      if (path.endsWith('/cache')) return options.cache ?? { stills: { count: 0, bytes: 0 }, renders: { count: 0, bytes: 0 } };
      return { project, history: [] };
    },
    post: async (path: string, body?: unknown) => {
      calls.push({ method: 'POST', path, body });
      if (path.endsWith('/stills')) return { path: 'out/poster.png' };
      if (path.endsWith('/generate/voice')) {
        return { asset: { id: 'ast_voice', kind: 'audio', path: 'assets/voice.mp3', duration: 1.4 } };
      }
      return { jobId: 'job_1' };
    },
    del: async (path: string) => {
      calls.push({ method: 'DELETE', path });
      if (path.endsWith('/cache')) return { stills: { count: 0, bytes: 0 }, renders: { count: 0, bytes: 0 } };
      return undefined;
    },
    sse: (path: string, onEvent: (event: JobEvent) => void) => {
      calls.push({ method: 'SSE', path });
      listener = onEvent;
      return () => { listener = null; };
    },
  } as unknown as StudioApi;
  return {
    client,
    calls,
    emit(type: JobEvent['type'], data: Record<string, unknown> = {}) {
      if (listener === null) throw new Error('No stream is open.');
      listener({ type, ...data } as JobEvent);
    },
  };
}

function renderExport(project = makeProject(), options: { jobs?: unknown[]; cache?: CacheStats } = {}) {
  const fake = fakeClient(project, options);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, playhead: 1 });
  render(<ExportPanel store={store} dir="trip" />);
  return fake;
}

describe('ExportPanel', () => {
  it('shows progress and the finished path', async () => {
    const fake = renderExport();
    await userEvent.setup().click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({ method: 'POST', path: 'api/projects/trip/renders' });
    fake.emit('progress', { frame: 30, outTime: 1 });
    expect(await screen.findByRole('progressbar')).toHaveAttribute('aria-valuenow', '30');
    fake.emit('done', { path: 'out/film.mp4', frames: 60, duration: 2 });
    expect(await screen.findByText(/out\/film\.mp4/)).toBeInTheDocument();
  });

  it('renders only the chosen range', async () => {
    const fake = renderExport();
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: /export a range/i }));
    fireEvent.change(screen.getByLabelText('Range in'), { target: { value: '0.5' } });
    fireEvent.change(screen.getByLabelText('Range out'), { target: { value: '1.5' } });
    await user.click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({
      method: 'POST',
      path: 'api/projects/trip/renders',
      body: { range: { start: 0.5, end: 1.5 } },
    });
  });

  it('refuses a range that ends before it starts', async () => {
    const fake = renderExport();
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: /export a range/i }));
    fireEvent.change(screen.getByLabelText('Range in'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Range out'), { target: { value: '1' } });
    await user.click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls).toHaveLength(0);
    expect(screen.getByText(/end after its start/i)).toBeInTheDocument();
  });
  it('sends loudness, true-peak ceiling, master gain and loudness range with the render', async () => {
    const fake = renderExport();
    fireEvent.change(screen.getByLabelText('Loudness'), { target: { value: '-3.7' } });
    fireEvent.change(screen.getByLabelText('True peak'), { target: { value: '-1.5' } });
    fireEvent.change(screen.getByLabelText('Master gain'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Loudness range (LRA)'), { target: { value: '7.3' } });
    await userEvent.setup().click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({
      method: 'POST',
      path: 'api/projects/trip/renders',
      body: { loudness: -3.7, truePeak: -1.5, masterGain: 4, loudnessRange: 7.3 },
    });
  });

  it('offers and sends the 1440x1600 portrait preset', async () => {
    const fake = renderExport();
    const select = screen.getByLabelText('Preset');
    expect(screen.getByRole('option', { name: 'Portrait 1440 × 1600' })).toHaveValue('portrait-1440');
    fireEvent.change(select, { target: { value: 'portrait-1440' } });
    await userEvent.setup().click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({
      method: 'POST',
      path: 'api/projects/trip/renders',
      body: { preset: 'portrait-1440' },
    });
  });

  it('offers 44.1, 48 and 96 kHz output rates and sends the chosen one with the render', async () => {
    const fake = renderExport();
    const select = screen.getByLabelText('Sample rate');
    expect(select).toHaveValue('48000');
    expect(Array.from(select.querySelectorAll('option')).map((option) => option.value)).toEqual(['44100', '48000', '96000']);
    fireEvent.change(select, { target: { value: '44100' } });
    await userEvent.setup().click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({
      method: 'POST',
      path: 'api/projects/trip/renders',
      body: { sampleRate: 44100 },
    });
  });

  it('offers ProRes, ProRes 4444, DNxHR, WebM, H.265 and PNG delivery formats and sends the chosen one', async () => {
    const fake = renderExport();
    const select = screen.getByLabelText('Format');
    expect(select).toHaveValue('h264');
    expect(Array.from(select.querySelectorAll('option')).map((option) => option.value)).toEqual(['h264', 'h265', 'prores', 'prores4444', 'dnxhr', 'webm', 'png']);
    expect(screen.getByRole('option', { name: 'ProRes 422 HQ' })).toHaveValue('prores');
    expect(screen.getByRole('option', { name: 'ProRes 4444' })).toHaveValue('prores4444');
    expect(screen.getByRole('option', { name: 'DNxHR HQ' })).toHaveValue('dnxhr');
    expect(screen.getByRole('option', { name: 'WebM VP9' })).toHaveValue('webm');
    expect(screen.getByRole('option', { name: 'PNG sequence' })).toHaveValue('png');
    fireEvent.change(select, { target: { value: 'prores' } });
    expect(document.querySelector('.export__head span')).toHaveTextContent('ProRes 422 HQ');
    await userEvent.setup().click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({
      method: 'POST',
      path: 'api/projects/trip/renders',
      body: { format: 'prores' },
    });
  });

  it('enables the alpha channel only for alpha-capable formats and sends it', async () => {
    const fake = renderExport();
    const select = screen.getByLabelText('Format');
    const alpha = screen.getByLabelText('Alpha channel');
    expect(alpha).toBeDisabled();
    expect(alpha).not.toBeChecked();
    fireEvent.change(select, { target: { value: 'prores4444' } });
    expect(alpha).toBeEnabled();
    expect(alpha).not.toBeChecked();
    await userEvent.setup().click(alpha);
    expect(alpha).toBeChecked();
    await userEvent.setup().click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({
      method: 'POST',
      path: 'api/projects/trip/renders',
      body: { format: 'prores4444', alpha: true },
    });
    fireEvent.change(select, { target: { value: 'webm' } });
    expect(alpha).toBeEnabled();
    expect(alpha).toBeChecked();
    fireEvent.change(select, { target: { value: 'h264' } });
    expect(alpha).toBeDisabled();
  });

  it('defaults the alpha channel to the project transparent background and lets it be turned off', async () => {
    const fake = renderExport(makeProject({ transparentBackground: true }));
    const select = screen.getByLabelText('Format');
    const alpha = screen.getByLabelText('Alpha channel');
    expect(alpha).toBeDisabled();
    fireEvent.change(select, { target: { value: 'webm' } });
    expect(alpha).toBeEnabled();
    expect(alpha).toBeChecked();
    await userEvent.setup().click(alpha);
    expect(alpha).not.toBeChecked();
    await userEvent.setup().click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({
      method: 'POST',
      path: 'api/projects/trip/renders',
      body: { format: 'webm', alpha: false },
    });
  });

  it('cancels the running job', async () => {
    const fake = renderExport();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^render$/i }));
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(fake.calls.some((entry) => entry.method === 'DELETE' && entry.path === 'api/jobs/job_1')).toBe(true);
  });

  it('confirms the estimated cost before generating a voice-over', async () => {
    const fake = renderExport();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /voice-over/i }));
    expect(screen.getByRole('dialog', { name: /generate voice-over/i })).toBeInTheDocument();
    const generate = screen.getByRole('button', { name: /^generate$/i });
    expect(generate).toBeDisabled();
    await user.type(screen.getByLabelText(/voice-over script/i), 'Hello');
    await user.click(screen.getByRole('checkbox', { name: /understand this sends/i }));
    expect(generate).toBeEnabled();
    expect(screen.getByText(/estimated cost: \$0\.0001/i)).toBeInTheDocument();
    await user.click(generate);
    expect(fake.calls.find((entry) => entry.path.endsWith('/generate/voice'))).toMatchObject({
      method: 'POST',
      body: { text: 'Hello', voice: 'alloy', confirm: true },
    });
    expect(await screen.findByRole('button', { name: /add to timeline/i })).toBeInTheDocument();
  });

  it('exports a poster at the playhead', async () => {
    const fake = renderExport();
    await userEvent.setup().click(screen.getByRole('button', { name: /poster/i }));
    expect(fake.calls[0]).toMatchObject({ method: 'POST', path: 'api/projects/trip/stills', body: { at: 1 } });
    expect(await screen.findByText(/out\/poster\.png/)).toBeInTheDocument();
  });

  it('offers render workers and sends them only when more than one is chosen', async () => {
    const fake = renderExport();
    const select = screen.getByLabelText('Render workers');
    expect(select).toHaveValue('1');
    expect(Array.from(select.querySelectorAll('option')).map((option) => option.value)).toEqual(['1', '2', '4', '8']);
    fireEvent.change(select, { target: { value: '4' } });
    await userEvent.setup().click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({ method: 'POST', path: 'api/projects/trip/renders', body: { workers: 4 } });
  });

  it('adds a render to the queue and lists only this project jobs', async () => {
    const jobs = [
      { id: 'job_9', status: 'running', name: 'trip', project: 'trip', outPath: 'out/a.mp4', progress: { frame: 12, outTime: 0.4 }, error: null },
      { id: 'job_8', status: 'done', name: 'other', project: 'other', outPath: 'out/b.mp4', progress: null, error: null },
    ];
    const fake = renderExport(makeProject(), { jobs });
    expect(await screen.findByText('Rendering')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.queryByText('other')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /add to queue/i }));
    expect(fake.calls.some((entry) => entry.method === 'POST' && entry.path === 'api/projects/trip/renders')).toBe(true);
    await userEvent.setup().click(screen.getByRole('button', { name: /cancel/i }));
    expect(fake.calls.some((entry) => entry.method === 'DELETE' && entry.path === 'api/jobs/job_9')).toBe(true);
  });

  it('shows cache stats and clears the render cache', async () => {
    const fake = renderExport(makeProject(), { cache: { stills: { count: 2, bytes: 100 }, renders: { count: 1, bytes: 200 } } });
    expect(await screen.findByText('Cache: 2 stills, 1 renders')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /clear cache/i }));
    expect(fake.calls.some((entry) => entry.method === 'DELETE' && entry.path === 'api/projects/trip/cache')).toBe(true);
    expect(await screen.findByText('Render cache cleared.')).toBeInTheDocument();
    expect(await screen.findByText('Cache: 0 stills, 0 renders')).toBeInTheDocument();
  });

  it('sends the master compressor when it is turned on', async () => {
    const fake = renderExport();
    const user = userEvent.setup();
    expect(screen.queryByLabelText('Compressor threshold (dB)')).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Master compressor' }));
    await user.click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({
      method: 'POST',
      path: 'api/projects/trip/renders',
      body: { compressor: { threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 } },
    });
  });

  it('sends the edited master compressor values', async () => {
    const fake = renderExport();
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'Master compressor' }));
    fireEvent.change(screen.getByLabelText('Compressor threshold (dB)'), { target: { value: '-24' } });
    fireEvent.change(screen.getByLabelText('Compressor ratio'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Compressor makeup (dB)'), { target: { value: '3' } });
    await user.click(screen.getByRole('button', { name: /^render$/i }));
    expect(fake.calls[0]).toMatchObject({
      method: 'POST',
      path: 'api/projects/trip/renders',
      body: { compressor: { threshold: -24, ratio: 6, attack: 20, release: 250, makeup: 3 } },
    });
  });
});