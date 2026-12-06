import { describe, expect, it, vi } from 'vitest';
import type { ProjectSummary } from '@xuemint/schema';
import type { StudioApi } from '../src/api/client.js';
import {
  createFilm,
  DEFAULT_FILM_FORMAT,
  FILM_FORMATS,
  filmFormatById,
  nextFilmName,
} from '../src/app/film-formats.js';

function summary(name = 'Untitled'): ProjectSummary {
  return {
    id: 'prj_untitled',
    dir: 'untitled',
    name,
    revision: 0,
    duration: 0,
    tracks: 1,
    clips: 0,
    updatedAt: new Date(0).toISOString(),
    hasCover: false,
  };
}

describe('film formats', () => {
  it('offers the frame shapes used by new films', () => {
    expect(FILM_FORMATS.map((format) => [format.id, format.width, format.height, format.fps])).toEqual([
      ['16:9', 1920, 1080, 25],
      ['9:16', 1080, 1920, 25],
      ['1:1', 1080, 1080, 25],
      ['4:3', 640, 480, 25],
      ['4:5', 1024, 1280, 25],
      ['21:9', 2560, 1080, 25],
      ['3:4', 600, 800, 25],
    ]);
    expect(filmFormatById('missing')).toBe(DEFAULT_FILM_FORMAT);
  });

  it('numbers blank films without reusing a name', () => {
    expect(nextFilmName([])).toBe('Untitled');
    expect(nextFilmName(['Untitled'])).toBe('Untitled 2');
    expect(nextFilmName(['untitled', 'Untitled 2', 'Untitled 4'])).toBe('Untitled 3');
  });

  it('creates a film at the chosen shape with the next free name', async () => {
    const post = vi.fn(async () => ({ project: summary('Untitled 3') }));
    const get = vi.fn(async () => ({ projects: [] }));
    const client = { get, post } as unknown as StudioApi;

    const project = await createFilm(client, filmFormatById('21:9'), ['Untitled', 'Untitled 2']);

    expect(get).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith('api/projects', {
      name: 'Untitled 3',
      width: 2560,
      height: 1080,
      fps: 25,
    });
    expect(project.name).toBe('Untitled 3');
  });

  it('reads the project list when the caller has none', async () => {
    const post = vi.fn(async () => ({ project: summary('Untitled 2') }));
    const get = vi.fn(async () => ({ projects: [summary('Untitled')] }));
    const client = { get, post } as unknown as StudioApi;

    await createFilm(client, DEFAULT_FILM_FORMAT);

    expect(get).toHaveBeenCalledWith('api/projects');
    expect(post).toHaveBeenCalledWith('api/projects', expect.objectContaining({ name: 'Untitled 2' }));
  });
});
