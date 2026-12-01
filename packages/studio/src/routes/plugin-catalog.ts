import { MintditError } from '@mintdit/schema';
import type { PluginCatalogService } from '@mintdit/plugins';
import type { PluginHost } from '@mintdit/plugins';
import { sendJson } from '../body.js';
import type { Router } from '../router.js';

type PluginCatalogRoutes = {
  catalog: PluginCatalogService;
  host: PluginHost;
};

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new MintditError('INVALID_ARGS', `${label} must be a non-empty string.`, {});
  }
  return value;
}

function commit(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/.test(value)) {
    throw new MintditError('INVALID_ARGS', 'commit must be a full lowercase commit id.', {});
  }
  return value;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new MintditError('INVALID_ARGS', `${label} must be a JSON object.`, {});
  }
  return value as Record<string, unknown>;
}

export function addPluginCatalogRoutes(router: Router, routes: PluginCatalogRoutes): void {
  const { catalog, host } = routes;

  async function overview(refresh: boolean): Promise<{ catalog: Awaited<ReturnType<PluginCatalogService['getCatalog']>>; installed: Awaited<ReturnType<PluginHost['list']>> }> {
    return { catalog: await catalog.getCatalog(refresh ? { refresh: true } : {}), installed: await host.list() };
  }

  router.add('GET', '/api/plugin-catalog', async ({ res }) => {
    sendJson(res, 200, await overview(false));
  });

  router.add('POST', '/api/plugin-catalog/refresh', async ({ res }) => {
    sendJson(res, 200, await overview(true));
  });

  router.add('GET', '/api/plugin-catalog/asset', async ({ res, url }) => {
    const repository = text(url.searchParams.get('repo'), 'repo');
    const sha = text(url.searchParams.get('commit'), 'commit');
    if (!/^[0-9a-f]{40}$/.test(sha)) {
      throw new MintditError('INVALID_ARGS', 'commit must be a full lowercase commit id.', {});
    }
    const path = text(url.searchParams.get('path'), 'path');
    const asset = await catalog.asset(repository, sha, path);
    res.writeHead(200, {
      'content-type': asset.contentType,
      'content-length': asset.bytes.length,
      'cache-control': 'public, max-age=300, immutable',
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
    });
    res.end(asset.bytes);
  });

  router.add('GET', '/api/plugin-catalog/:id', async ({ res, params }) => {
    const detail = await catalog.getDetail(params.id!);
    sendJson(res, 200, {
      plugin: detail,
      installed: (await host.list()).find((plugin) => plugin.id === detail.id) ?? null,
    });
  });

  router.add('POST', '/api/plugin-catalog/:id/install', async ({ res, params }) => {
    const installed = await catalog.install(params.id!);
    sendJson(res, 201, {
      ...installed,
      listed: (await host.list()).find((plugin) => plugin.id === installed.manifest.id) ?? null,
    });
  });

  router.add('POST', '/api/plugin-catalog/:id/update', async ({ res, params }) => {
    const updated = await catalog.update(params.id!);
    sendJson(res, 200, {
      ...updated,
      listed: (await host.list()).find((plugin) => plugin.id === params.id) ?? null,
    });
  });

  router.add('POST', '/api/plugin-catalog/github/preview', async ({ res, body }) => {
    const payload = record(await body(), 'The preview request');
    const url = text(payload.url, 'url');
    sendJson(res, 200, { preview: await catalog.previewGithub(url) });
  });

  router.add('POST', '/api/plugin-catalog/github/install', async ({ res, body }) => {
    const payload = record(await body(), 'The install request');
    const url = text(payload.url, 'url');
    const sha = commit(payload.commit);
    const installed = await catalog.installGithub(url, sha);
    sendJson(res, 201, {
      ...installed,
      listed: (await host.list()).find((plugin) => plugin.id === installed.manifest.id) ?? null,
    });
  });
}
