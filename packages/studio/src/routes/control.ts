import { XuemintError } from '@xuemint/schema';
import {
  describeControlCommand,
  listControlCommands,
  runControlCommand,
  type ProjectStore,
} from '@xuemint/core';
import { sendJson } from '../body.js';
import type { Router } from '../router.js';

function paramsOf(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new XuemintError('INVALID_ARGS', 'Control command params must be an object.', {});
  }
  return value as Record<string, unknown>;
}

/**
 * The Studio control channel: the same command catalog the CLI and MCP expose, over HTTP, so
 * external automation can inspect the editor state and drive edits without touching files.
 */
export function addControlRoutes(router: Router, openStore: (dir: string) => Promise<ProjectStore>): void {
  router.add('GET', '/api/control/commands', async ({ res, url }) => {
    const q = url.searchParams.get('q') ?? undefined;
    const readOnlyRaw = url.searchParams.get('readOnly');
    const readOnly = readOnlyRaw === null ? undefined : readOnlyRaw === 'true' || readOnlyRaw === '1';
    const commands = listControlCommands({
      ...(q === undefined || q === '' ? {} : { q }),
      ...(readOnly === undefined ? {} : { readOnly }),
    });
    sendJson(res, 200, { commands });
  });

  router.add('GET', '/api/control/commands/:id', async ({ res, params }) => {
    const described = describeControlCommand(params.id!);
    if (described === undefined) {
      throw new XuemintError('INVALID_ARGS', `No control command "${params.id}".`, { id: params.id });
    }
    sendJson(res, 200, described);
  });

  router.add('POST', '/api/projects/:dir/control/execute', async ({ res, params, body }) => {
    const input = ((await body()) as { command?: unknown; params?: unknown } | undefined) ?? {};
    if (typeof input.command !== 'string' || input.command === '') {
      throw new XuemintError('INVALID_ARGS', 'Control execute needs a command id.', {});
    }
    const store = await openStore(params.dir!);
    const outcome = await runControlCommand(store, input.command, paramsOf(input.params), {
      kind: 'agent',
      name: 'control',
    });
    sendJson(res, 200, {
      ok: true,
      command: outcome.command,
      result: outcome.result,
      ops: outcome.ops,
      revision: outcome.project.revision,
      project: outcome.project,
    });
  });

  router.add('GET', '/api/projects/:dir/control/state', async ({ res, params }) => {
    const store = await openStore(params.dir!);
    const outcome = await runControlCommand(store, 'project.state', {}, { kind: 'agent', name: 'control' });
    sendJson(res, 200, { ok: true, revision: outcome.project.revision, state: outcome.result });
  });
}
