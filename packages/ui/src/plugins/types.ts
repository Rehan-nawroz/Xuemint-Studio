export type PluginCategory = 'text' | 'media' | 'audio' | 'workflow' | 'utility';

export type PluginPermission = 'project.read' | 'project.write' | 'network' | 'secrets' | 'notifications';

export type PluginRemote = {
  provider: 'github';
  repository: string;
  ref: string;
  commit: string;
  path: string;
  catalogVersion: string;
  verified: boolean;
  license: string | null;
};

export type JsonProperty = {
  type?: string;
  title?: string;
  description?: string;
  enum?: Array<string | number>;
  default?: unknown;
  minimum?: number;
  maximum?: number;
};

export type JsonSchema = {
  type?: string;
  properties?: Record<string, JsonProperty>;
  required?: string[];
};

export type PluginAction = {
  id: string;
  title: string;
  description: string;
  effects: string[];
  permissions: PluginPermission[];
  scope: 'project' | 'global';
  input?: JsonSchema;
  requiresConfirmation: boolean;
  available: boolean;
  missingPermissions: PluginPermission[];
};

export type PluginVfxParam = {
  type: 'number' | 'integer' | 'boolean' | 'string';
  default?: number | string | boolean;
  minimum?: number;
  maximum?: number;
  enum?: string[];
  description?: string;
};

export type PluginVfx = {
  id: string;
  title: string;
  description: string;
  category: string;
  kind: 'ffmpeg' | 'kernel';
  params: Record<string, PluginVfxParam>;
  pluginId: string;
  pluginName: string;
  pluginVersion: string;
  available: boolean;
};

export type PluginStatus = 'ready' | 'disabled' | 'permission' | 'broken';

export type InstalledPlugin = {
  id: string;
  name: string;
  version: string;
  description: string;
  author?: { name: string; url?: string };
  homepage?: string;
  license?: string;
  icon?: string;
  category: PluginCategory;
  status: PluginStatus;
  enabled: boolean;
  permissions: PluginPermission[];
  granted: PluginPermission[];
  missingPermissions: PluginPermission[];
  networkHosts?: string[];
  actions: PluginAction[];
  vfx?: PluginVfx[];
  installedAt: string;
  remote?: PluginRemote;
  error?: string;
};

export type CatalogPublisher = { name: string; github?: string };

export type CatalogPlugin = {
  id: string;
  name: string;
  version: string;
  description: string;
  publisher: CatalogPublisher;
  license: string;
  licensePath: string;
  category: PluginCategory;
  path: string;
  readme: string;
  icon?: string;
  screenshots: string[];
  permissions: PluginPermission[];
  minAppVersion?: string;
};

export type CatalogView = {
  repository: string;
  commit: string;
  fetchedAt: string;
  stale: boolean;
  offline: boolean;
  plugins: CatalogPlugin[];
};

export type CatalogDetail = Omit<CatalogPlugin, 'readme'> & {
  repository: string;
  commit: string;
  verified: boolean;
  readme: string | null;
  readmeError?: string;
  licenseText: string | null;
};

export type CatalogOverview = { catalog: CatalogView; installed: InstalledPlugin[] };

export type CatalogDetailResponse = { plugin: CatalogDetail; installed: InstalledPlugin | null };

export type InstallResponse = {
  manifest: { id: string; name: string; version: string };
  entry: { id: string };
  repository: string;
  commit: string;
  path: string;
  verified: boolean;
  listed: InstalledPlugin | null;
};

export type UpdateResponse =
  | ({ updated: true } & InstallResponse)
  | { updated: false; commit: string; listed: InstalledPlugin | null };

export type GithubPreview = {
  owner: string;
  repository: string;
  ref: string;
  commit: string;
  commitDate: string;
  path: string;
  verified: boolean;
  license: string | null;
  manifest: {
    id: string;
    name: string;
    version: string;
    description: string;
    category: PluginCategory;
    permissions: PluginPermission[];
    actions: Array<{ id: string; title: string }>;
  };
  readme: string | null;
  readmeError?: string;
};

export type PluginFilter = 'all' | 'installed' | 'official' | 'updates';

export const CATEGORY_LABELS: Record<PluginCategory, string> = {
  text: 'Text',
  media: 'Media',
  audio: 'Audio',
  workflow: 'Workflow',
  utility: 'Utility',
};

export const CATEGORY_LABEL_KEYS = {
  text: 'plugin.categoryText',
  media: 'plugin.categoryMedia',
  audio: 'plugin.categoryAudio',
  workflow: 'plugin.categoryWorkflow',
  utility: 'plugin.categoryUtility',
} as const;

export const PERMISSION_LABELS: Record<PluginPermission, string> = {
  'project.read': 'Read this film',
  'project.write': 'Change this film',
  network: 'Reach the network',
  secrets: 'Use saved secrets',
  notifications: 'Show notifications',
};

export const PERMISSION_LABEL_KEYS = {
  'project.read': 'plugin.permRead',
  'project.write': 'plugin.permWrite',
  network: 'plugin.permNetwork',
  secrets: 'plugin.permSecrets',
  notifications: 'plugin.permNotifications',
} as const;
