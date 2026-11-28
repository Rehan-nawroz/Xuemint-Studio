import type { IncomingMessage, ServerResponse } from 'node:http';

export type RouteRequest = {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  body: () => Promise<unknown>;
};

export type RouteHandler = (request: RouteRequest) => Promise<void>;

type CompiledRoute = { method: string; regex: RegExp; keys: string[]; handler: RouteHandler };

function compile(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const source = pattern.replace(/:([A-Za-z0-9_]+)/g, (_, name: string) => {
    keys.push(name);
    return '([^/]+)';
  });
  return { regex: new RegExp(`^${source}$`), keys };
}

/** Patterns compile once at registration; matching walks them in the order routes were added. */
export class Router {
  private readonly routes: CompiledRoute[] = [];

  add(method: string, pattern: string, handler: RouteHandler): void {
    this.routes.push({ method, ...compile(pattern), handler });
  }

  async handle(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    body: () => Promise<unknown>,
  ): Promise<boolean> {
    for (const route of this.routes) {
      if (route.method !== req.method) continue;
      const match = route.regex.exec(url.pathname);
      if (!match) continue;
      const params: Record<string, string> = {};
      route.keys.forEach((key, index) => {
        const value = match[index + 1];
        if (value !== undefined) params[key] = decodeURIComponent(value);
      });
      await route.handler({ req, res, url, params, body });
      return true;
    }
    return false;
  }
}
