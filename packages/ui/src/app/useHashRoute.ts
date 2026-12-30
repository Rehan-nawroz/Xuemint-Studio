import { useEffect, useState } from 'react';

export type SettingsSection = 'privacy' | 'terms';

export type Route =
  | { name: 'home' }
  | { name: 'settings'; section?: SettingsSection }
  | { name: 'plugins' }
  | { name: 'project'; dir: string };

const SETTINGS_ORIGIN_KEY = 'xuemint.studio.settings-origin';

/** `#/p/<dir>` opens a film; unknown hashes open the project home. */
export function parseHash(hash: string): Route {
  if (hash === '#/settings' || hash === '#/settings/') return { name: 'settings' };
  const settingsMatch = /^#\/settings\/(privacy|terms)\/?$/.exec(hash);
  if (settingsMatch !== null) return { name: 'settings', section: settingsMatch[1] as SettingsSection };
  if (hash === '#/plugins' || hash === '#/plugins/') return { name: 'plugins' };
  const match = /^#\/p\/([^/?#]+)\/?$/.exec(hash);
  if (match === null) return { name: 'home' };
  try {
    return { name: 'project', dir: decodeURIComponent(match[1]!) };
  } catch {
    return { name: 'home' };
  }
}

/** The hash for a known route, so navigation and memory share one spelling. */
export function hashForRoute(route: Route): string {
  if (route.name === 'project') return `#/p/${encodeURIComponent(route.dir)}`;
  if (route.name === 'plugins') return '#/plugins';
  if (route.name === 'settings') return route.section === undefined ? '#/settings' : `#/settings/${route.section}`;
  return '#/';
}

/** The screen Settings closes back to; a fresh visit falls back to the library. */
export function settingsReturnRoute(): Route {
  try {
    const hash = window.sessionStorage.getItem(SETTINGS_ORIGIN_KEY);
    if (hash !== null) {
      const route = parseHash(hash);
      if (route.name !== 'settings') return route;
    }
  } catch {
    // A blocked session store only costs the remembered screen.
  }
  return { name: 'home' };
}

function rememberSettingsOrigin(hash: string): void {
  try {
    window.sessionStorage.setItem(SETTINGS_ORIGIN_KEY, hash);
  } catch {
    // A blocked session store only costs the remembered screen.
  }
}

export function useHashRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    let current = window.location.hash;
    const onChange = (): void => {
      const previous = current;
      current = window.location.hash;
      if (parseHash(current).name === 'settings' && parseHash(previous).name !== 'settings') {
        rememberSettingsOrigin(hashForRoute(parseHash(previous)));
      }
      setHash(current);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return parseHash(hash);
}
