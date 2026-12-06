import type { OpInvocation } from '@xuemint/core';
import type { Project } from '@xuemint/schema';

export type PluginLogLevel = 'debug' | 'info' | 'warn' | 'error';
export type PluginNoticeLevel = 'info' | 'warning' | 'error';

export type PluginProject = {
  readonly dir: string;
  read(): Project;
  apply(ops: OpInvocation[], options?: { baseRevision?: number }): Promise<Project>;
};

export type PluginStorage = {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
};

export type PluginSecrets = {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
};

/** The API handed to an activated plugin; it already reflects the grants the person approved. */
export type PluginApi = {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly project: PluginProject;
  readonly storage: PluginStorage;
  readonly secrets: PluginSecrets;
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
  log(message: string, detail?: unknown): void;
  notify(message: string, level?: PluginNoticeLevel): void;
};

export type PluginActionContext = {
  readonly actionId: string;
  readonly signal: AbortSignal;
};

export type PluginHandler = (input: unknown, context: PluginActionContext) => unknown | Promise<unknown>;

export type PluginHandlers = Record<string, PluginHandler>;

export type PluginActivation = PluginHandlers | { handlers: PluginHandlers };

export type PluginModule = {
  activate?: (api: PluginApi) => PluginActivation | Promise<PluginActivation>;
  default?: (api: PluginApi) => PluginActivation | Promise<PluginActivation>;
};

export type PluginProjectApply = OpInvocation;
