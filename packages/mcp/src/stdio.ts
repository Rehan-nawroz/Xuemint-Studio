#!/usr/bin/env node
import { createRequire } from 'node:module';
import { ProjectStore, type Author } from '@xuemint/core';
import { PluginHost } from '@xuemint/plugins';
import { probeMedia, renderProject } from '@xuemint/render';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

const require = createRequire(import.meta.url);
const { version } = require('../package.json') as { version: string };

/* Same shape as the CLI: `XUEMINT_AUTHOR=agent:claude`, defaulting to an agent called mcp. */
function resolveAuthor(env: Record<string, string | undefined>): Author {
  const raw = env.XUEMINT_AUTHOR?.trim();
  if (raw === undefined || raw === '') return { kind: 'agent', name: 'mcp' };
  const separator = raw.indexOf(':');
  const kind = separator > 0 ? raw.slice(0, separator) : '';
  const name = separator > 0 ? raw.slice(separator + 1).trim() : '';
  if ((kind !== 'user' && kind !== 'agent' && kind !== 'chat') || name === '') {
    throw new Error(`XUEMINT_AUTHOR must look like user:ana or agent:claude, not "${raw}".`);
  }
  return { kind, name };
}

/* stdout belongs to the protocol; every diagnostic in this process goes to stderr. */
const server = await createServer({
  version,
  storeFor: (dir) => ProjectStore.open(dir, { probe: probeMedia }),
  render: renderProject,
  author: resolveAuthor(process.env),
  pluginHost: new PluginHost({ root: process.cwd() }),
});

await server.connect(new StdioServerTransport());
