import { useEffect, useState } from 'react';

export type Route = { name: 'home' } | { name: 'settings' } | { name: 'plugins' } | { name: 'project'; dir: string };

/** `#/p/<dir>` opens a film; unknown hashes open the project home. */
export function parseHash(hash: string): Route {
  if (hash === '#/settings' || hash === '#/settings/') return { name: 'settings' };
  if (hash === '#/plugins' || hash === '#/plugins/') return { name: 'plugins' };
  const match = /^#\/p\/([^/?#]+)\/?$/.exec(hash);
  if (match === null) return { name: 'home' };
  try {
    return { name: 'project', dir: decodeURIComponent(match[1]!) };
  } catch {
    return { name: 'home' };
  }
}

export function useHashRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = (): void => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return parseHash(hash);
}
