import { join } from 'node:path';
import type { ProjectStore } from '@xuemint/core';
import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';
import { sendJson } from '../body.js';
import type { CloudService } from '../cloud/service.js';
import type { Router } from '../router.js';

const CONFIG_BODY = z
  .object({
    clientId: z.string().trim().min(1).max(500),
    clientSecret: z.string().max(500).optional(),
  })
  .strict();

const CALLBACK_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function page(res: import('node:http').ServerResponse, status: number, title: string, text: string): void {
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#101715;color:#e8f0ec;font:16px/1.5 system-ui,sans-serif}main{max-width:32rem;padding:2rem}h1{font-size:1.35rem;margin:0 0 .65rem}p{margin:0;color:#a9b8b2}</style></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'content-security-policy': CALLBACK_CSP,
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

export function addCloudRoutes(
  router: Router,
  service: CloudService,
  openStore: (dir: string) => Promise<ProjectStore>,
  projectDir: (dir: string) => string,
  redirectUri: () => string,
): void {
  router.add('GET', '/api/cloud', async ({ res }) => {
    sendJson(res, 200, { providers: await service.listProviders() });
  });

  router.add('PUT', '/api/cloud/:provider/config', async ({ res, params, body }) => {
    const parsed = CONFIG_BODY.safeParse(await body());
    if (!parsed.success) throw new XuemintError('INVALID_ARGS', 'Enter the OAuth client ID for this provider.');
    await service.configure(params.provider!, {
      clientId: parsed.data.clientId,
      ...(parsed.data.clientSecret === undefined ? {} : { clientSecret: parsed.data.clientSecret }),
    });
    sendJson(res, 200, { providers: await service.listProviders() });
  });

  router.add('POST', '/api/cloud/:provider/start', async ({ res, params }) => {
    const url = await service.start(params.provider!, redirectUri());
    sendJson(res, 200, { url });
  });

  router.add('GET', '/api/cloud/:provider/files', async ({ res, params, url }) => {
    const cursor = url.searchParams.get('cursor');
    sendJson(res, 200, await service.files(params.provider!, cursor === null || cursor === '' ? null : cursor));
  });

  router.add('DELETE', '/api/cloud/:provider', async ({ res, params }) => {
    await service.disconnect(params.provider!);
    res.writeHead(204, { 'cache-control': 'no-store' });
    res.end();
  });

  router.add('POST', '/api/projects/:dir/cloud/:provider/:fileId', async ({ res, params }) => {
    const store = await openStore(params.dir!);
    const asset = await service.import(
      params.provider!,
      params.fileId!,
      store,
      join(projectDir(params.dir!), '.xuemint', 'incoming'),
    );
    sendJson(res, 201, { asset });
  });

  router.add('GET', '/oauth/callback', async ({ res, url }) => {
    const state = url.searchParams.get('state') ?? '';
    const failure = url.searchParams.get('error');
    if (failure !== null) {
      service.cancel(state);
      page(res, 400, 'Sign-in was not completed', 'The provider did not finish the connection. Return to the Studio and try again.');
      return;
    }
    if (state === '') {
      page(res, 400, 'Sign-in was not completed', 'This sign-in link is missing its request. Return to the Studio and try again.');
      return;
    }
    try {
      await service.callback(state, url.searchParams.get('code') ?? '');
    } catch {
      page(res, 400, 'Sign-in was not completed', 'The connection could not be saved. Return to the Studio and start again.');
      return;
    }
    page(res, 200, 'Drive connected', 'The Studio can now import media from this account. You can close this window.');
  });
}
