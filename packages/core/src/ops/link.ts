import {
  LinkMapSchema,
  LinkSchema,
  LinkSourceSchema,
  LinkTargetSchema,
  MAX_LINKS,
  XuemintError,
  describeLink,
  newId,
  type Link,
  type Project,
} from '@xuemint/schema';
import { z } from 'zod';
import { assertLinksValid } from './lookup.js';
import { defineOp } from './registry.js';

function findLink(project: Project, linkId: string): Link {
  const link = project.links.find((candidate) => candidate.id === linkId);
  if (link === undefined) throw new XuemintError('LINK_NOT_FOUND', `No link ${linkId} in this project.`, { linkId });
  return link;
}

function parseLink(input: Record<string, unknown>, linkId: string): Link {
  const parsed = LinkSchema.safeParse(input);
  if (!parsed.success) {
    throw new XuemintError('INVALID_ARGS', `Invalid link: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
      linkId,
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export const linkAddArgs = z
  .object({
    id: z.string().min(1).optional().describe('Optional link id; a fresh lnk_… id is minted when omitted.'),
    target: LinkTargetSchema.describe('The property to drive: {kind:"clip", clipId, property} or {kind:"group", groupId, property}.'),
    source: LinkSourceSchema.describe(
      'What drives it: {kind:"clip"|"group", id, property, delay?} or a generator {kind:"wiggle"|"loop"|"oscillate"|"ramp"|"random"|"counter"|"data", ...}.',
    ),
    map: LinkMapSchema.optional().describe('Map the source value: {scale, offset, min?, max?, clamp?} (default ×1 +0, clamped to the property range).'),
    enabled: z.boolean().optional().describe('Start enabled (default true); a disabled link leaves the property to its own value.'),
  })
  .strict();

export type LinkAddArgs = z.infer<typeof linkAddArgs>;

/**
 * A property link drives one clip or layer-group property from another property (with an
 * optional delay) or from a seeded generator, through a scale/offset/clamp map. Links are pure
 * data, replace the target property's own value while enabled, and apply to root-film clips and
 * groups only.
 */
export const linkAdd = defineOp<LinkAddArgs>({
  name: 'link.add',
  description:
    'Link a clip or layer-group property to another property or a generator. Targets: clip x, y, scale, rotation, opacity, volume; group x, y, scale, rotation, opacity. Sources: another clip or group property (with optional delay in seconds) or a generator — wiggle {frequency, amplitude, seed, octaves}, loop {period, from, to, ease}, oscillate {frequency, amplitude, phase, waveform}, ramp {from, to, start, end, ease}, random {seed, min, max, hold}, counter {from, to, start, end, step, ease}, data {key, hold, loop} (reads a project data series). Map {scale, offset, min?, max?, clamp?} transforms the source value and clamps it to the property range by default. One link per target property, no cycles, chains up to 8 deep, root-film clips and groups only. While enabled the link replaces the target property\'s own value (base, keyframes and motion).',
  schema: linkAddArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const id = args.id ?? newId('lnk');
    if (project.links.some((link) => link.id === id)) {
      throw new XuemintError('INVALID_ARGS', `Link id ${id} is already used in this project.`, { linkId: id });
    }
    if (project.links.length >= MAX_LINKS) {
      throw new XuemintError('INVALID_ARGS', `A film holds at most ${MAX_LINKS} links.`, { limit: MAX_LINKS });
    }
    const link = parseLink(
      { id, target: args.target, source: args.source, map: args.map ?? {}, enabled: args.enabled ?? true },
      id,
    );
    const next: Project = { ...project, links: [...project.links, link] };
    assertLinksValid(next);
    return next;
  },
});

export const linkUpdateArgs = z
  .object({
    linkId: z.string().min(1).describe('The link to change.'),
    target: LinkTargetSchema.optional().describe('New target property.'),
    source: LinkSourceSchema.optional().describe('New source property or generator.'),
    map: LinkMapSchema.optional().describe('New map {scale, offset, min?, max?, clamp?}; replaces the whole map.'),
    enabled: z.boolean().optional().describe('Enable or disable the link.'),
  })
  .strict();

export type LinkUpdateArgs = z.infer<typeof linkUpdateArgs>;

export const linkUpdate = defineOp<LinkUpdateArgs>({
  name: 'link.update',
  description:
    'Change a property link: target, source, map or enabled. Only the fields sent change; map replaces the whole map. The result is validated against the film (one link per target, no cycles, depth ≤ 8).',
  schema: linkUpdateArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const link = findLink(project, args.linkId);
    const merged: Record<string, unknown> = { ...link };
    if (args.target !== undefined) merged.target = args.target;
    if (args.source !== undefined) merged.source = args.source;
    if (args.map !== undefined) merged.map = args.map;
    if (args.enabled !== undefined) merged.enabled = args.enabled;
    const parsed = parseLink(merged, link.id);
    const next: Project = { ...project, links: project.links.map((candidate) => (candidate.id === link.id ? parsed : candidate)) };
    assertLinksValid(next);
    return next;
  },
});

export const linkRemoveArgs = z.object({ linkId: z.string().min(1).describe('The link to remove.') }).strict();

export type LinkRemoveArgs = z.infer<typeof linkRemoveArgs>;

export const linkRemove = defineOp<LinkRemoveArgs>({
  name: 'link.remove',
  description: 'Remove a property link; the target property returns to its own value, keyframes and motion.',
  schema: linkRemoveArgs,
  readOnly: false,
  destructive: true,
  expose: false,
  apply(project, args) {
    const link = findLink(project, args.linkId);
    return { ...project, links: project.links.filter((candidate) => candidate.id !== link.id) };
  },
});

/** One-line summary of a link for CLI output and tool results. */
export function linkSummary(link: Link, project?: Project): string {
  return `${link.id}: ${describeLink(link, project)}`;
}
