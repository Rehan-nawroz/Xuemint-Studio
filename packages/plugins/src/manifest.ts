import { MAX_PLUGIN_VFX, VfxContributionSchema, XuemintError } from '@xuemint/schema';
import { z } from 'zod';

/** Bump only when the manifest shape changes in a way old hosts cannot read. */
export const PLUGIN_SCHEMA_VERSION = 1;

export const PLUGIN_PERMISSIONS = [
  'project.read',
  'project.write',
  'network',
  'secrets',
  'notifications',
] as const;

export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];

export const PLUGIN_EFFECTS = ['read', 'write', 'spend', 'send'] as const;
export type PluginEffect = (typeof PLUGIN_EFFECTS)[number];

export const PLUGIN_CATEGORIES = ['text', 'media', 'audio', 'workflow', 'utility'] as const;
export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];

const ID = /^[a-z0-9][a-z0-9._-]{1,79}$/;
const ACTION_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const HANDLER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ENTRY = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/;

export const PluginPermissionSchema = z.enum(PLUGIN_PERMISSIONS);
export const PluginEffectSchema = z.enum(PLUGIN_EFFECTS);
export const PluginCategorySchema = z.enum(PLUGIN_CATEGORIES);

/** JSON Schema stays open so an action can describe any JSON-shaped input. */
export const JsonSchemaSchema = z.record(z.unknown());

export const PluginActionSchema = z
  .object({
    id: z.string().regex(ACTION_ID, 'an action id must be lower-case letters, digits, dots, dashes or underscores'),
    title: z.string().min(1).max(80),
    description: z.string().max(500).default(''),
    handler: z.string().regex(HANDLER, 'a handler must be a JavaScript identifier'),
    input: JsonSchemaSchema.default({ type: 'object', properties: {}, additionalProperties: false }),
    effects: z.array(PluginEffectSchema).min(1).max(4).default(['read']),
    permissions: z.array(PluginPermissionSchema).max(8).default([]),
    scope: z.enum(['project', 'global']).default('project'),
    timeoutMs: z.number().int().min(100).max(120_000).default(15_000),
  })
  .strict();

export const PluginAuthorSchema = z
  .object({
    name: z.string().min(1).max(100),
    url: z.string().url().max(500).optional(),
  })
  .strict();

export const PluginManifestSchema = z
  .object({
    schemaVersion: z.literal(PLUGIN_SCHEMA_VERSION),
    id: z.string().regex(ID, 'a plugin id must be lower-case letters, digits, dots, dashes or underscores'),
    name: z.string().min(1).max(80),
    version: z.string().regex(VERSION, 'a plugin version must look like 1.2.3'),
    description: z.string().max(500).default(''),
    author: PluginAuthorSchema.optional(),
    homepage: z.string().url().max(500).optional(),
    license: z.string().max(80).optional(),
    icon: z.string().max(8).optional(),
    category: PluginCategorySchema.default('utility'),
    main: z.string().min(1).max(240).regex(ENTRY, 'a main entry must be a relative POSIX path inside the plugin'),
    permissions: z.array(PluginPermissionSchema).max(8).default([]),
    networkHosts: z.array(z.string().min(1).max(253)).max(20).optional(),
    actions: z.array(PluginActionSchema).max(100).default([]),
    /** Visual-effect / shader contributions (A45): parameter schema plus an FFmpeg graph fragment or a sandboxed JS pixel kernel. */
    vfx: z.array(VfxContributionSchema).max(MAX_PLUGIN_VFX).default([]),
    engines: z.object({ xuemint: z.string().max(80).optional() }).strict().default({}),
  })
  .strict()
  .superRefine((manifest, context) => {
    const permissions = new Set(manifest.permissions);
    if (permissions.size !== manifest.permissions.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['permissions'], message: 'permissions must be unique' });
    }
    if (manifest.actions.length === 0 && manifest.vfx.length === 0) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['actions'], message: 'a plugin needs at least one action or one vfx effect' });
    }
    const vfxIds = new Set<string>();
    manifest.vfx.forEach((contribution, index) => {
      if (vfxIds.has(contribution.id)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['vfx', index, 'id'], message: `vfx id "${contribution.id}" is used twice` });
      }
      vfxIds.add(contribution.id);
    });
    const actionIds = new Set<string>();
    manifest.actions.forEach((action, index) => {
      if (actionIds.has(action.id)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['actions', index, 'id'], message: `action id "${action.id}" is used twice` });
      }
      actionIds.add(action.id);
      const effects = new Set(action.effects);
      if (effects.size !== action.effects.length) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['actions', index, 'effects'], message: 'effects must be unique' });
      }
      const local = new Set(action.permissions);
      if (local.size !== action.permissions.length) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['actions', index, 'permissions'], message: 'permissions must be unique' });
      }
      action.permissions.forEach((permission) => {
        if (!permissions.has(permission)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['actions', index, 'permissions'],
            message: `"${permission}" must also be declared at the plugin level`,
          });
        }
      });
    });
  });

export type PluginAction = z.infer<typeof PluginActionSchema>;
export type PluginManifest = z.infer<typeof PluginManifestSchema>;
export type JsonSchema = z.infer<typeof JsonSchemaSchema>;

function issueMessage(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`)
    .join('; ');
}

/** Parse a manifest from disk and turn a schema mistake into the host's normal failure type. */
export function parsePluginManifest(value: unknown, source = 'plugin.json'): PluginManifest {
  const parsed = PluginManifestSchema.safeParse(value);
  if (!parsed.success) {
    throw new XuemintError('PLUGIN_INVALID', `${source} is not a valid plugin manifest: ${issueMessage(parsed.error)}`, {
      source,
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/** Effects that require an explicit confirmation from the person paying or sending. */
export function needsConfirmation(action: PluginAction): boolean {
  return action.effects.includes('spend') || action.effects.includes('send');
}

export function isReadOnly(action: PluginAction): boolean {
  return action.effects.every((effect) => effect === 'read');
}

/** A safe relative file inside a plugin directory, or undefined when the path escapes it. */
export function safePluginPath(root: string, relative: string): string | undefined {
  if (!ENTRY.test(relative)) return undefined;
  const normalized = relative.replace(/\\/g, '/');
  if (normalized.split('/').some((part) => part === '' || part === '.' || part === '..')) return undefined;
  return `${root}/${normalized}`;
}
