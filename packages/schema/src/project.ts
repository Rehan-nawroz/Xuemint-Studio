import { z } from 'zod';
import { MintditError } from './errors.js';

/* The document version this build reads and writes. A bump is a new file format, not an edit. */
export const SCHEMA_VERSION = 1 as const;

const COLOR = /^#[0-9A-Fa-f]{6}$/;

/** A text block a caption clip draws: the words, where they sit, and how they look. */
export const ClipTextSchema = z
  .object({
    value: z.string(),
    align: z.enum(['left', 'center', 'right']).default('center'),
    fontSize: z.number().finite().positive().max(400).default(48),
    color: z.string().regex(COLOR).default('#FFFFFF'),
  })
  .strict();

/**
 * One clip on a track. `start`/`duration` are timeline seconds; `in` is the offset into the
 * source asset, so trimming the head keeps picture and sound in sync.
 */
export const ClipSchema = z
  .object({
    id: z.string().min(1),
    assetId: z.string().min(1).nullable().default(null),
    start: z.number().finite().nonnegative(),
    duration: z.number().finite().nonnegative(),
    in: z.number().finite().nonnegative().default(0),
    speed: z.number().finite().positive().default(1),
    volume: z.number().finite().min(0).max(1).default(1),
    text: ClipTextSchema.nullable().default(null),
  })
  .strict();

/** A track holds clips of one kind; layering follows track order. */
export const TrackSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(['video', 'audio', 'caption']),
    clips: z.array(ClipSchema).default([]),
  })
  .strict();

/** A media file imported into the project, addressed by id and stored under `assets/`. */
export const AssetSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(['video', 'audio', 'image']),
    path: z.string().min(1),
    duration: z.number().finite().nonnegative().nullable(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
  })
  .strict();

/** The whole film: canvas, tracks, assets, and the revision the next write must build on. */
export const ProjectSchema = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    id: z.string().min(1),
    name: z.string(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: z.number().finite().positive().max(240),
    background: z.string().regex(COLOR),
    tracks: z.array(TrackSchema).default([]),
    assets: z.array(AssetSchema).default([]),
    revision: z.number().int().nonnegative(),
    updatedAt: z.string().min(1),
  })
  .strict();

export type ClipText = z.infer<typeof ClipTextSchema>;
export type Clip = z.infer<typeof ClipSchema>;
export type Track = z.infer<typeof TrackSchema>;
export type Asset = z.infer<typeof AssetSchema>;
export type Project = z.infer<typeof ProjectSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read a project document from anything. A version this build does not know is its own
 * error, because the fix is a newer app, not a corrected file.
 */
export function parseProject(value: unknown): Project {
  if (isRecord(value) && 'schemaVersion' in value && value.schemaVersion !== SCHEMA_VERSION) {
    throw new MintditError(
      'UNSUPPORTED_SCHEMA',
      `Unsupported project schema version ${JSON.stringify(value.schemaVersion)}; this build reads version ${SCHEMA_VERSION}.`,
      { schemaVersion: value.schemaVersion },
    );
  }
  const parsed = ProjectSchema.safeParse(value);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`)
      .join('; ');
    throw new MintditError('INVALID_PROJECT', `Invalid project document: ${summary}`, {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/** Write the document a person or an agent can read: two-space JSON with new fields explicit. */
export function serializeProject(project: Project): string {
  return `${JSON.stringify(project, null, 2)}\n`;
}

/** The film ends where its furthest clip ends; an empty film is zero seconds long. */
export function durationOf(project: Project): number {
  let end = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration);
  }
  return end;
}
