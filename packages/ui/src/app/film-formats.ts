import type { ProjectSummary } from '@mintdit/schema';
import type { StudioApi } from '../api/client.js';

/** The frame shapes offered when starting a film. Each one is a ready-to-edit canvas. */
export const FILM_FORMATS = [
  { id: '16:9', label: 'Widescreen', width: 1920, height: 1080, fps: 25 },
  { id: '9:16', label: 'Vertical', width: 1080, height: 1920, fps: 25 },
  { id: '1:1', label: 'Square', width: 1080, height: 1080, fps: 25 },
  { id: '4:3', label: 'Standard', width: 640, height: 480, fps: 25 },
  { id: '4:5', label: 'Portrait', width: 1024, height: 1280, fps: 25 },
  { id: '21:9', label: 'Ultrawide', width: 2560, height: 1080, fps: 25 },
  { id: '3:4', label: 'Tall', width: 600, height: 800, fps: 25 },
] as const;

export type FilmFormat = (typeof FILM_FORMATS)[number];
export type FilmFormatId = FilmFormat['id'];

export const DEFAULT_FILM_FORMAT: FilmFormat = FILM_FORMATS[0];

export function filmFormatById(id: string): FilmFormat {
  return FILM_FORMATS.find((format) => format.id === id) ?? DEFAULT_FILM_FORMAT;
}

/** A blank film is named the way a new document is named, then numbered while names are taken. */
export function nextFilmName(names: readonly string[]): string {
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  let candidate = 'Untitled';
  let number = 2;
  while (taken.has(candidate.toLowerCase())) {
    candidate = `Untitled ${number}`;
    number += 1;
  }
  return candidate;
}

async function existingNames(client: StudioApi, known: readonly string[] | undefined): Promise<readonly string[]> {
  if (known !== undefined) return known;
  try {
    const body = await client.get<{ projects: ProjectSummary[] }>('api/projects');
    return body.projects.map((project) => project.name);
  } catch {
    // A missing list should not stop the create request; the server still names the folder.
    return [];
  }
}

/** Creates a blank film at the chosen frame shape and returns it ready to open. */
export async function createFilm(
  client: StudioApi,
  format: FilmFormat,
  knownNames?: readonly string[],
): Promise<ProjectSummary> {
  const name = nextFilmName(await existingNames(client, knownNames));
  const body = await client.post<{ project: ProjectSummary }>('api/projects', {
    name,
    width: format.width,
    height: format.height,
    fps: format.fps,
  });
  return body.project;
}
