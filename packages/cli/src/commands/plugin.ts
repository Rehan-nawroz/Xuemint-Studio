import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ProjectStore } from '@xuemint/core';
import { PLUGIN_PERMISSIONS, PluginHost, loadWasmEffect, loadWasmEffectSandboxed, type PluginPermission, type PluginProjectBridge } from '@xuemint/plugins';
import { EffectHelper, probeMedia } from '@xuemint/render';
import { UsageError, value, type ParsedArgs } from '../flags.js';

type PluginIo = {
  out(line: string): void;
  err(line: string): void;
  cwd: string;
};

function permissions(parsed: ParsedArgs): PluginPermission[] {
  const raw = value(parsed, 'grant');
  if (raw === undefined || raw.trim() === '') return [];
  const allowed = new Set<string>(PLUGIN_PERMISSIONS);
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      if (!allowed.has(entry)) {
        throw new UsageError(`"${entry}" is not a plugin permission; choose from ${PLUGIN_PERMISSIONS.join(', ')}`);
      }
      return entry as PluginPermission;
    });
}

function jsonInput(parsed: ParsedArgs): unknown {
  const raw = value(parsed, 'input');
  if (raw === undefined) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new UsageError('--input must be a JSON object');
  }
}

function show(io: PluginIo, json: boolean, value: unknown, lines: string[]): void {
  if (json) {
    io.out(JSON.stringify({ ok: true, ...(typeof value === 'object' && value !== null ? value : { value }) }));
    return;
  }
  for (const line of lines) io.out(line);
}

/** Workspace-level commands; a project is only opened when an action asks for one. */
export async function pluginCommand(parsed: ParsedArgs, io: PluginIo, json: boolean): Promise<number> {
  const root = resolve(io.cwd, value(parsed, 'root') ?? '.');
  const host = new PluginHost({ root });
  const [action, ...rest] = parsed.positionals;

  if (action === 'list' || action === undefined) {
    const plugins = await host.list();
    show(io, json, { plugins }, plugins.length === 0
      ? ['No plugins are installed.']
      : plugins.map((plugin) => `${plugin.id}  ${plugin.version}  ${plugin.status}  ${plugin.actions.length} action(s)`));
    return 0;
  }

  if (action === 'install') {
    const source = rest[0];
    if (source === undefined) throw new UsageError('plugin install needs a folder');
    const installed = await host.install(resolve(io.cwd, source), {
      enable: parsed.switches.has('enable'),
      granted: permissions(parsed),
    });
    const listed = (await host.list()).find((plugin) => plugin.id === installed.manifest.id);
    show(io, json, { plugin: listed ?? installed.entry }, [
      `Installed ${installed.manifest.name} ${installed.manifest.version} as ${installed.manifest.id}.`,
      ...(listed?.status === 'ready' ? [] : [`It is ${listed?.status ?? 'disabled'}; enable it before running its actions.`]),
    ]);
    return 0;
  }

  if (action === 'remove') {
    const id = rest[0];
    if (id === undefined) throw new UsageError('plugin remove needs an id');
    await host.remove(id);
    show(io, json, { id }, [`Removed ${id}.`]);
    return 0;
  }

  if (action === 'enable' || action === 'disable') {
    const id = rest[0];
    if (id === undefined) throw new UsageError(`plugin ${action} needs an id`);
    const granted = permissions(parsed);
    const entry = await host.update(id, {
      enabled: action === 'enable',
      ...(granted.length === 0 ? {} : { granted }),
    });
    const listed = (await host.list()).find((plugin) => plugin.id === id);
    show(io, json, { plugin: listed ?? entry }, [
      `${action === 'enable' ? 'Enabled' : 'Disabled'} ${id}.`,
      ...(listed === undefined || listed.missingPermissions.length === 0
        ? []
        : [`Still needs approval for: ${listed.missingPermissions.join(', ')}.`]),
    ]);
    return 0;
  }

  if (action === 'run') {
    const id = rest[0];
    const actionId = rest[1];
    if (id === undefined || actionId === undefined) throw new UsageError('plugin run needs an id and an action');
    const projectPath = value(parsed, 'project');
    let store: ProjectStore | undefined;
    let project: PluginProjectBridge | undefined;
    try {
      if (projectPath !== undefined) {
        store = await ProjectStore.open(resolve(io.cwd, projectPath), { probe: probeMedia });
        const held = store;
        project = {
          dir: held.dir,
          read: () => held.read(),
          apply: async (ops, options) =>
            (await held.apply({
              ops,
              baseRevision: options?.baseRevision ?? held.read().revision,
              author: { kind: 'user', name: 'cli' },
            })).project,
        };
      }
      const result = await host.run({
        id,
        action: actionId,
        input: jsonInput(parsed),
        ...(project === undefined ? {} : { project, baseRevision: store!.read().revision }),
        confirm: parsed.switches.has('confirm'),
      });
      show(io, json, { result: result.data, revision: result.revision }, [JSON.stringify(result.data, null, 2)]);
      return 0;
    } finally {
      if (store !== undefined) await store.close();
    }
  }

  if (action === 'wasm') {
    const file = rest[0];
    if (file === undefined) throw new UsageError('plugin wasm needs a .wasm file: xuemint plugin wasm ./effect.wasm [--json]');
    const bytes = await readFile(resolve(io.cwd, file));
    const effect = parsed.switches.has('sandbox') ? await loadWasmEffectSandboxed(bytes) : await loadWasmEffect(bytes);
    try {
      show(io, json, { apiVersion: effect.apiVersion, manifest: effect.manifest }, [
        `${effect.manifest.id}  ${effect.manifest.name}  ${effect.manifest.version}  ABI ${effect.apiVersion}`,
        `${effect.manifest.category}${effect.manifest.description === '' ? '' : ` — ${effect.manifest.description}`}`,
        `${effect.manifest.params.length} parameter(s)`,
      ]);
      return 0;
    } finally {
      if ('close' in effect && typeof effect.close === 'function') await effect.close();
    }
  }

  if (action === 'helper') {
    const command = value(parsed, 'command');
    if (command === undefined) {
      throw new UsageError('plugin helper needs --command <program> [--args \'["arg1","arg2"]\'] [--json]');
    }
    const rawArgs = value(parsed, 'args');
    let args: string[] = [];
    if (rawArgs !== undefined) {
      let parsedArgs: unknown;
      try {
        parsedArgs = JSON.parse(rawArgs);
      } catch {
        throw new UsageError('--args must be a JSON array of strings');
      }
      if (!Array.isArray(parsedArgs) || parsedArgs.some((entry) => typeof entry !== 'string')) {
        throw new UsageError('--args must be a JSON array of strings');
      }
      args = parsedArgs as string[];
    }
    const helper = await EffectHelper.start({ command, args, timeoutMs: 10_000 });
    try {
      const hello = await helper.hello();
      const described = await helper.describe();
      show(io, json, { hello, effects: described.effects, errors: described.errors }, [
        `${hello.name}${hello.helper_version === undefined ? '' : ` ${hello.helper_version}`} — ${described.effects.length} effect(s)`,
        ...described.effects.map((effect) => {
          const manifest = effect.manifest as { id?: string; name?: string };
          return `${manifest.id ?? '?'}  ${manifest.name ?? ''}`;
        }),
        ...described.errors.map((error) => `error: ${error}`),
      ]);
      return 0;
    } finally {
      await helper.close();
    }
  }

  throw new UsageError(`unknown plugin command "${action}"; use list, install, remove, enable, disable, run, wasm or helper`);
}
