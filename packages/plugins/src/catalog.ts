import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';
import {
  PluginCategorySchema,
  PluginPermissionSchema,
  type PluginCategory,
  type PluginPermission,
} from './manifest.js';

export const CATALOG_SCHEMA_VERSION = 1;
export const OFFICIAL_CATALOG_REPOSITORY = 'Rehan-nawroz/xuemint-plugins';

const ID = /^[a-z0-9][a-z0-9._-]{1,79}$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/;
const GITHUB_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

const CatalogPublisherSchema = z
  .object({
    name: z.string().min(1).max(100),
    github: z.string().regex(GITHUB_NAME, 'a GitHub name may contain letters, digits and dashes').optional(),
  })
  .strict();

const CatalogPluginSchema = z
  .object({
    id: z.string().regex(ID, 'a plugin id must be lower-case letters, digits, dots, dashes or underscores'),
    name: z.string().min(1).max(80),
    version: z.string().regex(VERSION, 'a plugin version must look like 1.2.3').max(64),
    description: z.string().max(500).default(''),
    publisher: CatalogPublisherSchema,
    license: z.string().min(1).max(80),
    licensePath: z.string().min(1).max(300).regex(PATH, 'a license path must stay inside the repository'),
    category: PluginCategorySchema.default('utility'),
    path: z.string().min(1).max(300).regex(PATH, 'a plugin path must stay inside the repository'),
    readme: z.string().min(1).max(300).regex(PATH, 'a readme path must stay inside the repository'),
    icon: z.string().min(1).max(300).regex(PATH, 'an icon path must stay inside the repository').optional(),
    screenshots: z.array(z.string().min(1).max(300).regex(PATH, 'a screenshot path must stay inside the repository')).max(8).default([]),
    permissions: z.array(PluginPermissionSchema).max(8).default([]),
    minAppVersion: z.string().regex(VERSION, 'a minimum app version must look like 1.2.3').max(64).optional(),
  })
  .strict()
  .superRefine((plugin, context) => {
    if (plugin.path !== `plugins/${plugin.id}`) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['path'], message: `path must be plugins/${plugin.id}` });
    }
    const inside = (value: string): boolean => value.startsWith(`${plugin.path}/`);
    for (const [field, value] of [
      ['readme', plugin.readme],
      ['licensePath', plugin.licensePath],
      ...(plugin.icon === undefined ? [] : [['icon', plugin.icon] as const]),
      ...plugin.screenshots.map((entry, index) => [`screenshots.${String(index)}`, entry] as const),
    ] as Array<readonly [string, string]>) {
      if (!inside(value)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: field.split('.'), message: `${field} must stay inside ${plugin.path}` });
      }
    }
    if (new Set(plugin.permissions).size !== plugin.permissions.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['permissions'], message: 'permissions must be unique' });
    }
  });

export const PluginCatalogSchema = z
  .object({
    schemaVersion: z.literal(CATALOG_SCHEMA_VERSION),
    plugins: z.array(CatalogPluginSchema).max(100).default([]),
  })
  .strict()
  .superRefine((catalog, context) => {
    const ids = new Set<string>();
    for (const [index, plugin] of catalog.plugins.entries()) {
      if (ids.has(plugin.id)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['plugins', index, 'id'], message: `plugin id "${plugin.id}" is used twice` });
      }
      ids.add(plugin.id);
    }
  });

export type CatalogPublisher = z.infer<typeof CatalogPublisherSchema>;
export type CatalogPlugin = z.infer<typeof CatalogPluginSchema> & {
  category: PluginCategory;
  permissions: PluginPermission[];
};
export type PluginCatalog = { schemaVersion: typeof CATALOG_SCHEMA_VERSION; plugins: CatalogPlugin[] };

export function parsePluginCatalog(value: unknown): PluginCatalog {
  const parsed = PluginCatalogSchema.safeParse(value);
  if (!parsed.success) {
    throw new XuemintError('PLUGIN_INVALID', 'The plugin catalog has an unexpected shape.', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data as PluginCatalog;
}

export function isOfficialRepository(repository: string): boolean {
  return repository.trim().toLowerCase() === OFFICIAL_CATALOG_REPOSITORY.toLowerCase();
}
