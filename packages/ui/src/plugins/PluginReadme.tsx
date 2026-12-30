import { useMemo, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { ExternalLink } from '../components/ExternalLink.js';
import { useT } from '../i18n/index.js';

const README_UI_LIMIT = 200_000;

export type PluginReadmeProps = {
  readme: string;
  repository: string;
  commit: string;
  path: string;
};

const schema = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    href: ['http', 'https', 'mailto'],
    src: ['http', 'https'],
  },
};

/** The detail hero already names the plugin, so a leading readme title would repeat it. */
function withoutLeadingTitle(markdown: string): string {
  const match = /^(?:[ \t]*\r?\n)*[ \t]*#(?!#)[ \t]+[^\r\n]*(?:\r?\n|$)/.exec(markdown);
  if (match === null) return markdown;
  const rest = markdown.slice(match[0].length);
  return rest.trim() === '' ? markdown : rest;
}

function encodePath(path: string): string {
  return path.split('/').map((part) => encodeURIComponent(part)).join('/');
}

function resolveRelative(directory: string, relative: string): string | null {
  const parts = directory.split('/').filter((part) => part !== '');
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.pop() === undefined) return null;
      continue;
    }
    parts.push(part);
  }
  return parts.join('/');
}

function cleanTarget(value: string): string {
  return value.split(/[?#]/, 1)[0] ?? '';
}

function imagePath(src: string, repository: string, commit: string, directory: string): string | null {
  let url: URL;
  try {
    url = new URL(src, `https://raw.githubusercontent.com/${repository}/${commit}/${directory}/`);
  } catch {
    return null;
  }
  const parts = url.pathname.split('/').filter((part) => part !== '');
  if (url.hostname === 'raw.githubusercontent.com') {
    const [owner, repo, ref, ...rest] = parts;
    if (`${owner ?? ''}/${repo ?? ''}` !== repository || ref !== commit || rest.length === 0) return null;
    return rest.join('/');
  }
  if (url.hostname === 'github.com' || url.hostname === 'www.github.com') {
    const [owner, repo, kind, ref, ...rest] = parts;
    if (`${owner ?? ''}/${repo ?? ''}` !== repository || (kind !== 'blob' && kind !== 'raw') || ref !== commit || rest.length === 0) return null;
    return rest.join('/');
  }
  if (url.hostname === '') return resolveRelative(directory, cleanTarget(url.pathname));
  return null;
}

function linkTarget(href: string | undefined, repository: string, commit: string, directory: string): string | undefined {
  if (href === undefined) return undefined;
  const trimmed = href.trim();
  if (trimmed === '') return undefined;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('#')) return `https://github.com/${repository}/blob/${commit}/${directory}${trimmed}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return undefined;
  const path = resolveRelative(directory, cleanTarget(trimmed));
  if (path === null) return undefined;
  const suffix = trimmed.includes('#') ? `#${trimmed.split('#').slice(1).join('#')}` : '';
  return `https://github.com/${repository}/blob/${commit}/${path}${suffix}`;
}

function picture(src: string | undefined, alt: string | undefined, repository: string, commit: string, directory: string): ReactNode {
  if (src === undefined) return alt === undefined ? null : alt;
  const path = imagePath(src, repository, commit, directory);
  if (path === null) return alt === undefined || alt === '' ? null : <span className="plugin-readme-alt">{alt}</span>;
  const query = new URLSearchParams({ repo: repository, commit, path });
  return <img src={`/api/plugin-catalog/asset?${query.toString()}`} alt={alt ?? ''} loading="lazy" decoding="async" referrerPolicy="no-referrer" />;
}

export function PluginReadme({ readme, repository, commit, path }: PluginReadmeProps) {
  const t = useT();
  const truncated = readme.length > README_UI_LIMIT;
  const text = truncated ? readme.slice(0, README_UI_LIMIT) : readme;
  const directory = path === '.' ? '' : path;
  const components = useMemo<Components>(() => ({
    a: ({ href, children }) => {
      const target = linkTarget(href, repository, commit, directory);
      if (target === undefined) return <span>{children}</span>;
      return <ExternalLink href={target}>{children}</ExternalLink>;
    },
    img: ({ src, alt }) => picture(src, alt, repository, commit, directory),
  }), [commit, directory, repository]);
  if (text.trim() === '') return <p className="plugin-readme-empty">{t('plugin.noReadme')}</p>;
  return (
    <div className="plugin-readme">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, schema]]}
        components={components}
      >
        {withoutLeadingTitle(text)}
      </ReactMarkdown>
      {truncated && (
        <p className="plugin-readme-more">
          {t('plugin.readmeLong')} <ExternalLink href={`https://github.com/${repository}/blob/${commit}/${encodePath(path === '.' ? '' : path)}/README.md`}>{t('plugin.openOnGithub')}</ExternalLink>.
        </p>
      )}
    </div>
  );
}
