import { MintditError } from '@mintdit/schema';

const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';
const CODELOAD = 'https://codeload.github.com';
const ALLOWED_HOSTS = new Set(['github.com', 'api.github.com', 'raw.githubusercontent.com', 'codeload.github.com']);
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 30_000;

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}$/;
const SIMPLE_REF = /^[A-Za-z0-9._-]{1,200}$/;

export type GithubTarget = { owner: string; repo: string; ref?: string };

export type ParsedGithubUrl = {
  owner: string;
  repo: string;
  ref?: string;
  path?: string;
};

export type GithubRepository = {
  owner: string;
  repo: string;
  defaultBranch: string;
  commit: string;
  commitDate: string;
  htmlUrl: string;
  description: string | null;
  license: string | null;
};

function invalid(message: string): never {
  throw new MintditError('PLUGIN_INVALID', message, {});
}

function safeRepoPath(path: string, label = 'path'): string {
  if (path === '' || path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
    invalid(`The GitHub ${label} is not a repository path.`);
  }
  const parts = path.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    invalid(`The GitHub ${label} is not a repository path.`);
  }
  return parts.join('/');
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return invalid('The GitHub URL contains invalid escaping.');
  }
}

export function parseGithubUrl(input: string): ParsedGithubUrl {
  const trimmed = input.trim();
  if (trimmed === '') invalid('A GitHub repository URL is required.');
  if (/(?:^|\/)(?:\.\.|%2e%2e)(?:\/|$)/i.test(trimmed)) invalid('The GitHub URL contains a path escape.');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return invalid('That is not a valid GitHub repository URL.');
  }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port !== '' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    invalid('Use an https://github.com/owner/repository URL.');
  }
  const segments = url.pathname.split('/').filter(Boolean).map(decodeSegment);
  if (segments.length < 2) invalid('The GitHub URL must include an owner and a repository.');
  const owner = segments[0]!;
  const repo = segments[1]!.endsWith('.git') ? segments[1]!.slice(0, -4) : segments[1]!;
  if (!OWNER.test(owner)) invalid('The GitHub owner name is not valid.');
  if (!REPO.test(repo) || repo === '.' || repo === '..') invalid('The GitHub repository name is not valid.');
  if (segments.length === 2) return { owner, repo };
  if (segments[2] !== 'tree') invalid('Only a repository or a tree URL can be installed.');
  const ref = segments[3];
  if (ref === undefined || !SIMPLE_REF.test(ref) || ref.includes('..')) invalid('The GitHub tree URL needs a valid branch or tag.');
  if (segments.length === 4) return { owner, repo, ref };
  return { owner, repo, ref, path: safeRepoPath(segments.slice(4).join('/')) };
}

function assertCommit(commit: string): string {
  if (!/^[0-9a-f]{40}$/.test(commit)) invalid('A GitHub source must be pinned to a full commit SHA.');
  return commit;
}

function encodePath(path: string): string {
  return safeRepoPath(path).split('/').map(encodeURIComponent).join('/');
}

function assertAllowed(url: URL): void {
  if (url.protocol !== 'https:' || !ALLOWED_HOSTS.has(url.hostname)) {
    throw new MintditError('PLUGIN_REMOTE', 'GitHub redirected to a host this Studio does not fetch from.', { host: url.hostname });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type RequestOptions = {
  accept?: string;
  maxBytes?: number;
  notFound?: string;
};

export class GithubClient {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: { fetch?: typeof fetch; timeoutMs?: number } = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  private async request(url: string, options: RequestOptions = {}): Promise<{ bytes: Buffer; contentType: string; url: URL }> {
    let current = new URL(url);
    assertAllowed(current);
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(current, {
          redirect: 'manual',
          signal: AbortSignal.timeout(this.timeoutMs),
          headers: {
            accept: options.accept ?? 'application/vnd.github+json',
            'user-agent': 'mintdit-studio',
          },
        });
      } catch (error) {
        throw new MintditError('PLUGIN_REMOTE', `GitHub could not be reached: ${messageOf(error)}`, { host: current.hostname });
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (location === null) throw new MintditError('PLUGIN_REMOTE', 'GitHub returned an empty redirect.', {});
        current = new URL(location, current);
        assertAllowed(current);
        continue;
      }
      if (response.status === 404) {
        throw new MintditError('PLUGIN_NOT_FOUND', options.notFound ?? 'The GitHub repository or file could not be found.', { url: current.toString() });
      }
      if (response.status === 401 || response.status === 403 || response.status === 429) {
        const remaining = response.headers.get('x-ratelimit-remaining');
        if (response.status !== 401 && remaining !== '0') {
          throw new MintditError('PLUGIN_REMOTE', 'GitHub refused the request. The repository may be private.', { status: response.status });
        }
        throw new MintditError('PLUGIN_REMOTE', 'GitHub rate-limited this request. Try again later.', {
          status: response.status,
          reset: response.headers.get('x-ratelimit-reset'),
        });
      }
      if (!response.ok) {
        throw new MintditError('PLUGIN_REMOTE', `GitHub returned HTTP ${String(response.status)}.`, { status: response.status });
      }
      let bytes: Buffer;
      try {
        bytes = Buffer.from(await response.arrayBuffer());
      } catch (error) {
        throw new MintditError('PLUGIN_REMOTE', `The GitHub response could not be read: ${messageOf(error)}`, {});
      }
      const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
      if (bytes.byteLength > maxBytes) {
        throw new MintditError('PLUGIN_LIMIT', `The GitHub response is larger than ${String(Math.round(maxBytes / 1024))} KB.`, { maxBytes });
      }
      return { bytes, contentType: response.headers.get('content-type') ?? 'application/octet-stream', url: current };
    }
    throw new MintditError('PLUGIN_REMOTE', 'GitHub redirected too many times.', {});
  }

  private async json<T>(url: string, notFound?: string): Promise<T> {
    const response = await this.request(url, { notFound });
    try {
      return JSON.parse(response.bytes.toString('utf8')) as T;
    } catch {
      throw new MintditError('PLUGIN_REMOTE', 'GitHub returned a response that was not JSON.', { url: response.url.toString() });
    }
  }

  async repository(target: GithubTarget): Promise<GithubRepository> {
    const prefix = `${API}/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;
    const repo = await this.json<Record<string, unknown>>(prefix, 'The GitHub repository could not be found. It may be private.');
    const defaultBranch = typeof repo.default_branch === 'string' ? repo.default_branch : undefined;
    if (defaultBranch === undefined || !SIMPLE_REF.test(defaultBranch)) {
      throw new MintditError('PLUGIN_REMOTE', 'GitHub did not report a branch for this repository.', {});
    }
    const ref = target.ref ?? defaultBranch;
    const commitResponse = await this.json<Record<string, unknown>>(
      `${prefix}/commits/${encodeURIComponent(ref)}`,
      'The requested GitHub branch or commit could not be found.',
    );
    const sha = typeof commitResponse.sha === 'string' ? commitResponse.sha : undefined;
    if (sha === undefined || !/^[0-9a-f]{40}$/.test(sha)) {
      throw new MintditError('PLUGIN_REMOTE', 'GitHub did not report a commit for this repository.', {});
    }
    const commit = commitResponse.commit;
    const date =
      typeof commit === 'object' && commit !== null && typeof (commit as Record<string, unknown>).committer === 'object' && (commit as Record<string, unknown>).committer !== null
        ? (commit as { committer: { date?: unknown } }).committer.date
        : undefined;
    const license =
      typeof repo.license === 'object' && repo.license !== null && typeof (repo.license as { spdx_id?: unknown }).spdx_id === 'string'
        ? (repo.license as { spdx_id: string }).spdx_id
        : null;
    return {
      owner: target.owner,
      repo: target.repo,
      defaultBranch,
      commit: sha,
      commitDate: typeof date === 'string' ? date : new Date(0).toISOString(),
      htmlUrl: typeof repo.html_url === 'string' ? repo.html_url : `https://github.com/${target.owner}/${target.repo}`,
      description: typeof repo.description === 'string' ? repo.description : null,
      license: license === 'NOASSERTION' ? null : license,
    };
  }

  async readText(target: GithubTarget, commit: string, path: string, maxBytes = 2 * 1024 * 1024): Promise<string> {
    const response = await this.request(`${RAW}/${target.owner}/${target.repo}/${assertCommit(commit)}/${encodePath(path)}`, {
      accept: 'text/plain, text/markdown, application/json',
      maxBytes,
      notFound: `GitHub has no file at ${path}.`,
    });
    return response.bytes.toString('utf8');
  }

  async readBytes(target: GithubTarget, commit: string, path: string, maxBytes = 5 * 1024 * 1024): Promise<{ bytes: Buffer; contentType: string }> {
    const response = await this.request(`${RAW}/${target.owner}/${target.repo}/${assertCommit(commit)}/${encodePath(path)}`, {
      accept: 'image/*, application/octet-stream',
      maxBytes,
      notFound: `GitHub has no file at ${path}.`,
    });
    return { bytes: response.bytes, contentType: response.contentType };
  }

  async archive(target: GithubTarget, commit: string): Promise<Buffer> {
    const response = await this.request(`${CODELOAD}/${target.owner}/${target.repo}/zip/${assertCommit(commit)}`, {
      accept: 'application/zip',
      maxBytes: 50 * 1024 * 1024,
      notFound: 'The GitHub repository archive could not be downloaded.',
    });
    return response.bytes;
  }
}
